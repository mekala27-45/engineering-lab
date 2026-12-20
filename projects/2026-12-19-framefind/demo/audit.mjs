// Check a proposed top k without using worker responses, the search tree,
// or the worker scorer. The pool owns this validated, immutable vector map.
export function auditRanking(vectors, q, hits, k) {
  if (!vectors.size || !Number.isInteger(k) || k < 1 || k > 100 ||
      !Array.isArray(hits) || hits.length !== Math.min(k, vectors.size)) {
    throw new Error('incomplete ranking')
  }
  const dim = vectors.values().next().value.length
  if (q.offset !== dim - 16 || q.v.length !== dim || !Number.isFinite(q.weight) ||
      q.weight < 0 || q.weight > 1 || !Array.isArray(q.active) ||
      q.active.some(i => !Number.isInteger(i) || i < 0 || i >= q.offset) ||
      q.v.some(x => !Number.isFinite(x) || x < 0)) throw new Error('invalid audit query')

  const ids = new Set()
  const compare = (a, b) => b.score - a.score || a.id - b.id
  const best = []
  let pruned = 0
  function evaluate(id, v, floor) {
    let dot = 0
    for (const i of q.active) dot += q.v[i] * v[i]
    const base = (1 - q.weight) * Math.min(1, dot)
    // The image contributes at most its weight. Equality may win by ID.
    if (base + q.weight < floor) {
      pruned++
      return null
    }
    let visual = 0
    if (q.weight) {
      for (let j = q.offset; j < dim; j++) visual += q.v[j] * v[j]
    }
    return {id, score: base + q.weight * Math.min(1, visual)}
  }

  // Never trust a supplied cutoff. Establish it from k real, distinct rows.
  for (const hit of hits) {
    if (!vectors.has(hit.id) || ids.has(hit.id)) throw new Error('invalid audit ticket')
    const actual = evaluate(hit.id, vectors.get(hit.id), -Infinity)
    if (actual.score !== hit.score || (best.length && compare(best.at(-1), actual) > 0)) {
      throw new Error('incorrect score or order')
    }
    ids.add(hit.id)
    best.push(actual)
  }

  for (const [id, v] of vectors) {
    if (ids.has(id)) continue
    const last = best.at(-1)
    const candidate = evaluate(id, v, last.score)
    if (candidate && compare(candidate, last) < 0) {
      best.pop()
      best.push(candidate)
      best.sort(compare)
    }
  }
  const missing = best.flatMap((hit, i) => ids.has(hit.id) ? [] : [{...hit, rank: i + 1}])
  return {exact: missing.length === 0, top: best, missing, checked: vectors.size, pruned}
}
