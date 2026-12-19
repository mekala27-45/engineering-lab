import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {createSearch} from './search.mjs'

// One outstanding query at a time. Include feature extraction, clone, dispatch,
// coordinator checks and merge. Keep training, build and presentation separate.
const start = performance.now()
const session = await createSearch()
const setupMs = Math.round(performance.now() - start)
const times = {index: [], scan: []}
let visited = 0, matches = 0, recoveries = 0, first = 0
try {
  for (let i = -10; i < session.cases.length; i++) {
    const sample = session.cases[Math.abs(i)]
    const modes = i % 2 ? ['scan', 'index'] : ['index', 'scan']
    const answers = {}
    for (const mode of modes) {
      const before = performance.now()
      const response = await session.run(sample, mode)
      const elapsed = performance.now() - before
      if (i >= 0) times[mode].push(elapsed)
      assert.ok(response.parts.every(p => p.mode === mode && !('lex' in p) && !('full' in p)))
      answers[mode] = response
      if (response.recovery) recoveries++
    }
    assert.equal(answers.scan.visited, session.rows.length)
    assert.deepEqual(answers.index.top, answers.scan.top)
    if (i < 0) continue
    matches++
    first += Number(session.rows[answers.index.top[0].id - 1].text === sample.key)
    visited += answers.index.visited
  }
} finally {
  session.close()
}
assert.equal(matches, 180)
assert.equal(first, 147)
assert.equal(visited, 1460983)
assert.equal(recoveries, 0)
const ms = {}
for (const [mode, list] of Object.entries(times)) {
  list.sort((a, b) => a - b)
  const at = p => Number(list[Math.ceil(p * list.length) - 1].toFixed(3))
  ms[mode] = {p50: at(0.5), p95: at(0.95), p99: at(0.99)}
}
console.log('FRAMEFIND_WORKER_ROUNDTRIP', JSON.stringify({setupMs, matches, first, visited, recoveries, ms}))
