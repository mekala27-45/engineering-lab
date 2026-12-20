// All features and query weights are nonnegative. The componentwise maximum
// of a subtree bounds every dot product in that subtree, even with rounding.
// Both dot products are clipped at one in the scorer and in the bound.
const order = (a, b) => b.score - a.score || a.id - b.id

function offer(best, item, limit) {
  if (best.length === limit && order(item, best[limit - 1]) >= 0) return
  let i = best.length
  while (i && order(item, best[i - 1]) < 0) i--
  best.splice(i, 0, item)
  if (best.length > limit) best.pop()
}

function lexical(v, q) {
  let total = 0
  for (const i of q.active) total += v[i] * q.v[i]
  return Math.min(1, total)
}

function blend(v, q, text) {
  if (!q.weight) return text
  let image = 0
  for (let i = q.offset; i < v.length; i++) image += v[i] * q.v[i]
  return (1 - q.weight) * text + q.weight * Math.min(1, image)
}

const score = (v, q) => blend(v, q, lexical(v, q))

// Routing alone cannot distinguish a real ticket from a missing ID in the
// same shard. Recompute only the returned hits against the retained vectors.
export function verifyReply(answer, message, vectors, size) {
  const {q, k, depth, mode} = message
  function verify(hits, limit, textOnly = false) {
    if (!Array.isArray(hits) || hits.length > limit) throw new Error('invalid result list')
    for (const hit of hits) {
      const v = vectors.get(hit.id)
      if (!v || hit.id % size !== answer.shard) throw new Error('ticket outside shard snapshot')
      const text = lexical(v, q)
      const hybrid = blend(v, q, text)
      if (hit.score !== (textOnly ? text : hybrid) || (textOnly && hit.hybrid !== hybrid)) {
        throw new Error('ticket score differs from snapshot')
      }
    }
  }
  verify(answer.top, k)
  if (mode === 'compare') {
    verify(answer.full, k)
    verify(answer.lex, depth, true)
  }
}

// Split the widest coordinate at its midrange. A median fallback keeps
// outliers from producing a tree with nearly linear depth.
export function build(rows, leaf = 24) {
  if (!rows.length || !Number.isInteger(leaf) || leaf < 1) throw new RangeError('bad leaf or empty shard')
  const dim = rows[0].v.length
  const ids = new Set()
  for (const {v, id} of rows) {
    if (!Number.isSafeInteger(id) || id < 1 || ids.has(id) || dim < 16 || v.length !== dim ||
        v.some(x => !Number.isFinite(x) || x < 0 || x > 1.00000001)) throw new TypeError('bad row')
    ids.add(id)
  }
  function split(items) {
    const hi = new Float64Array(dim), lo = new Float64Array(dim).fill(Infinity)
    for (const {v} of items) {
      for (let i = 0; i < dim; i++) {
        if (v[i] > hi[i]) hi[i] = v[i]
        if (v[i] < lo[i]) lo[i] = v[i]
      }
    }
    const node = {hi, size: items.length}
    if (items.length <= leaf) return {...node, items}
    let axis = 0
    for (let i = 1; i < dim; i++) {
      if (hi[i] - lo[i] > hi[axis] - lo[axis]) axis = i
    }
    if (hi[axis] === lo[axis]) return {...node, items}
    const cut = (hi[axis] + lo[axis]) / 2
    let left = [], right = []
    for (const row of items) (row.v[axis] < cut ? left : right).push(row)
    if (Math.min(left.length, right.length) * 10 < items.length) {
      const sorted = items.slice().sort((a, b) => a.v[axis] - b.v[axis] || a.id - b.id)
      const mid = Math.floor(sorted.length / 2)
      left = sorted.slice(0, mid)
      right = sorted.slice(mid)
    }
    return {...node, left: split(left), right: split(right)}
  }
  return split(rows)
}

function valid(dim, q, k) {
  if (!Number.isInteger(k) || k < 1 || k > 100 || q.offset !== dim - 16 ||
      q.v.length !== dim || !Number.isFinite(q.weight) || q.weight < 0 || q.weight > 1 ||
      q.v.some(x => !Number.isFinite(x) || x < 0 || x > 1.00000001) ||
      q.active.some(i => !Number.isInteger(i) || i < 0 || i >= q.offset)) {
    throw new TypeError('invalid request')
  }
}

export function lookup(root, q, k) {
  valid(root.hi.length, q, k)
  const top = []
  let visited = 0, skipped = 0, bounds = 0
  function walk(node, upper) {
    // Scores equal to the cutoff may win by ticket number.
    if (top.length === k && upper < top[k - 1].score) {
      skipped += node.size
      return
    }
    if (node.items) {
      visited += node.size
      for (const {id, v} of node.items) offer(top, {id, score: score(v, q)}, k)
      return
    }
    const a = score(node.left.hi, q), b = score(node.right.hi, q)
    bounds += 2
    if (a > b) { walk(node.left, a); walk(node.right, b) }
    else { walk(node.right, b); walk(node.left, a) }
  }
  walk(root, Infinity)
  return {top, visited, skipped, bounds}
}

export function scan(rows, q, k) {
  valid(rows[0].v.length, q, k)
  const top = []
  for (const {id, v} of rows) offer(top, {id, score: score(v, q)}, k)
  return top
}

export function shortlist(rows, q, depth) {
  valid(rows[0].v.length, q, depth)
  const list = []
  for (const {id, v} of rows) {
    const text = lexical(v, q)
    offer(list, {id, score: text, v}, depth)
  }
  return list.map(({id, score: text, v}) => ({id, score: text, hybrid: blend(v, q, text)}))
}

// Local top k suffices because every shard uses the same total order.
// Require every partition from this request before making a completeness claim.
function checkHits(hits, count) {
  if (!Array.isArray(hits) || hits.length !== count) throw new Error('inconsistent shard')
  const ids = new Set()
  for (const [i, hit] of hits.entries()) {
    if (!Number.isSafeInteger(hit.id) || hit.id < 1 || ids.has(hit.id) ||
        !Number.isFinite(hit.score) || hit.score < 0 || hit.score > 1 ||
        (i && order(hits[i - 1], hit) > 0)) throw new Error('invalid ranked hits')
    ids.add(hit.id)
  }
}

export function combine(parts, request, sizes, k, depth, mode = 'compare') {
  if (!['compare', 'index', 'scan'].includes(mode)) throw new Error('invalid mode')
  if (!sizes.length || parts.length !== sizes.length || depth < k) throw new Error('incomplete search')
  const seen = new Set()
  let visited = 0, skipped = 0, bounds = 0
  for (const p of parts) {
    if (p.request !== request || seen.has(p.shard) || !Number.isInteger(p.shard) ||
        p.shard < 0 || p.shard >= sizes.length || p.visited + p.skipped !== sizes[p.shard] ||
        (p.mode ?? 'compare') !== mode ||
        ![p.visited, p.skipped, p.bounds].every(n => Number.isSafeInteger(n) && n >= 0) ||
        (mode === 'scan' && (p.skipped || p.bounds))) throw new Error('inconsistent shard')
    const count = Math.min(k, sizes[p.shard])
    checkHits(p.top, count)
    if (mode === 'compare') {
      checkHits(p.full, count)
      checkHits(p.lex, Math.min(depth, sizes[p.shard]))
      if (p.lex.some(h => !Number.isFinite(h.hybrid))) throw new Error('invalid hybrid score')
    } else if (p.full || p.lex) throw new Error('unexpected comparison data')
    seen.add(p.shard)
    visited += p.visited
    skipped += p.skipped
    bounds += p.bounds
  }
  const merge = field => parts.flatMap(p => p[field]).sort(order)
  const top = merge('top').slice(0, k)
  checkHits(top, Math.min(k, sizes.reduce((a, b) => a + b, 0)))
  if (mode !== 'compare') return {mode, top, visited, skipped, bounds}
  const full = merge('full').slice(0, k)
  const limited = merge('lex').slice(0, depth).map(x => ({id: x.id, score: x.hybrid})).sort(order).slice(0, k)
  const overlap = list => list.filter(x => full.some(y => x.id === y.id)).length
  return {full, top, limited, visited, skipped, bounds, retained: overlap(limited),
    exact: full.every((x, i) => x.id === top[i].id && x.score === top[i].score)}
}

export function partition(shard, rows) {
  const root = build(rows)
  return ({request, q, k, depth, mode = 'compare'}) => {
    const header = {shard, request, mode}
    if (mode === 'scan') {
      return {...header, top: scan(rows, q, k), visited: rows.length, skipped: 0, bounds: 0}
    }
    if (mode === 'index') return {...header, ...lookup(root, q, k)}
    if (mode !== 'compare') throw new Error('invalid mode')
    return {...header, ...lookup(root, q, k), full: scan(rows, q, k), lex: shortlist(rows, q, depth)}
  }
}
