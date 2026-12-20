import assert from 'node:assert/strict'
import {prepare} from './demo/market.mjs'
import {createTimeline} from './demo/history.mjs'
import {scan} from './demo/tree.mjs'

const {rows, cases, features} = prepare(30000)
const data = rows.map(features.ticket)
const earlier = createTimeline(data)
function evaluate(includeBuild) {
  const metrics = {includeBuild, reports: cases.length, empty: 0, eligible: 0, available: 0,
    retained5: 0, retained100: 0, emptyAfter5: 0, exact: 0}

  for (const report of cases) {
    // Keep the scope and fitted archive fixed. Only the query token changes.
    const text = includeBuild ? report.text : report.text.replace(/ build1[0-3][0-9] \/ /, ' / ')
    if (!includeBuild) assert.notEqual(text, report.text)
    const q = features.query({text, image: report.image}, 0.4)
    const result = earlier(report.deployment, q)
    // Independent metadata source for the oracle. Decode the original fixture
    // prefix, then restrict the unpartitioned archive before one exact scan.
    const [client, region, build] = report.text.split(' / ')[0].split(' ')
    const allowed = row => {
      const [a, b, c] = rows[row.id - 1].text.split(' / ')[0].split(' ')
      return a === client && b === region && Number(c.slice(5)) < Number(build.slice(5))
    }
    const eligible = data.filter(allowed)
    const expected = eligible.length ? scan(eligible, q, 5) : []
    assert.deepEqual(result.top, expected)
    assert.equal(result.eligible, eligible.length)
    const global = scan(data, q, 100)
    const after5 = global.slice(0, 5).filter(allowed)
    const after100 = global.filter(allowed).slice(0, 5)
    assert.deepEqual(after5, expected.slice(0, after5.length))
    assert.deepEqual(after100, expected.slice(0, after100.length))
    metrics.exact++
    metrics.eligible += eligible.length
    metrics.available += expected.length
    metrics.retained5 += after5.length
    metrics.retained100 += after100.length
    metrics.empty += Number(!eligible.length)
    metrics.emptyAfter5 += Number(eligible.length > 0 && !after5.length)
    if (report.id === 101) console.log('FRAMEFIND_HISTORY_EXAMPLE', JSON.stringify({
      includeBuild, deployment: report.deployment, eligible: result.eligible, top: result.top.map(t => t.id),
      after5: after5.length, after100: after100.length
    }))
  }
  assert.equal(metrics.exact, 180)
  assert.equal(metrics.empty, 2)
  assert.equal(metrics.available, 890)
  assert.ok(metrics.retained5 <= metrics.retained100 && metrics.retained100 <= metrics.available)
  console.log('FRAMEFIND_HISTORY', JSON.stringify(metrics))
  return metrics
}

const original = evaluate(true)
const withoutBuild = evaluate(false)
assert.equal(original.eligible, withoutBuild.eligible)
assert.equal(original.available, withoutBuild.available)
assert.equal(original.retained5, 0)
assert.equal(original.retained100, 10)
