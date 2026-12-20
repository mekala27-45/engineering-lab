import {performance} from 'node:perf_hooks'
import assert from 'node:assert/strict'
import {auditRanking} from './demo/audit.mjs'
import {prepare} from './demo/market.mjs'
import {build, lookup, scan, shortlist, combine} from './demo/tree.mjs'

const start = performance.now()
const {rows, features, cases} = prepare(30000)
const bins = [[], [], [], []]
for (const row of rows) bins[row.id % bins.length].push(features.ticket(row))
const built = performance.now()
const trees = bins.map(bin => build(bin))
const indexed = performance.now()
const sizes = bins.map(bin => bin.length)
assert.equal(new Set(rows.map(r => r.text)).size, rows.length)

const vectors = new Map(bins.flat().map(r => [r.id, r.v]))

function evaluate(weight, depth) {
  const elapsed = {scan: [], index: [], shortlist: []}
  const result = {weight, depth, queries: cases.length, exact: 0, affected: 0, missing: 0, pruned: 0, retained: 0, sameFirst: 0,
    fullCorrect: 0, limitedCorrect: 0, visited: 0, bounds: 0, total: rows.length * cases.length}
  for (let i = -10; i < cases.length; i++) {
    const c = cases[Math.abs(i)]
    const q = features.query(c, weight)
    const parts = bins.map((_, shard) => ({shard, request: i}))
    // Rotate the order of the three paths. These times exclude the shared
    // feature extraction, worker transport, global merge and browser paint.
    const methods = [
      ['scan', j => { parts[j].full = scan(bins[j], q, 5) }],
      ['index', j => Object.assign(parts[j], lookup(trees[j], q, 5))],
      ['shortlist', j => { parts[j].lex = shortlist(bins[j], q, depth) }]
    ]
    for (let step = 0; step < methods.length; step++) {
      const [name, run] = methods[(i + 12 + step) % methods.length]
      const before = performance.now()
      for (let j = 0; j < bins.length; j++) run(j)
      if (i >= 0) elapsed[name].push(performance.now() - before)
    }
    if (i < 0) continue
    const r = combine(parts, i, sizes, 5, depth)
    assert.deepEqual(r.top, r.full)
    // Outside the method timers. Audit the lossy path without access to r.full.
    const checked = auditRanking(vectors, q, r.limited, 5)
    assert.deepEqual(checked.top, r.full)
    assert.equal(checked.missing.length, 5 - r.retained)
    result.affected += Number(!checked.exact)
    result.missing += checked.missing.length
    result.pruned += checked.pruned
    assert.equal(r.visited + r.skipped, rows.length)
    result.exact += Number(r.exact)
    result.retained += r.retained
    result.sameFirst += Number(r.full[0].id === r.limited[0].id)
    result.fullCorrect += Number(rows[r.full[0].id - 1].text === c.key)
    result.limitedCorrect += Number(rows[r.limited[0].id - 1].text === c.key)
    result.visited += r.visited
    result.bounds += r.bounds
  }
  const ms = {}
  for (const [method, times] of Object.entries(elapsed)) {
    times.sort((a, b) => a - b)
    const at = p => +times[Math.ceil(p * times.length) - 1].toFixed(3)
    ms[method] = {p50: at(0.5), p95: at(0.95)}
  }
  console.log('FRAMEFIND_RESULT', JSON.stringify(result))
  console.log('FRAMEFIND_TIMING_MS', JSON.stringify(ms))
  return result
}
console.log('FRAMEFIND_BUILD_MS', JSON.stringify({prepare: Math.round(built - start), index: Math.round(indexed - built)}))
const normal = evaluate(0.4, 20)
assert.equal(normal.exact, 180)
assert.equal(normal.retained, 635)
assert.equal(normal.fullCorrect, 147)
assert.equal(normal.sameFirst, 180)
assert.ok(normal.visited <= normal.total / 2)
const stress = evaluate(0.8, 5)
assert.ok(stress.sameFirst < 180)
