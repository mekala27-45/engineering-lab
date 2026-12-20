import assert from 'node:assert/strict'
import test from 'node:test'
import {createTimeline} from './demo/history.mjs'
import {openPool} from './demo/pool.mjs'
import {serve} from './demo/engine.mjs'
import {prepare} from './demo/market.mjs'
import {scan} from './demo/tree.mjs'

function ticket(id, deployment, strength = 1) {
  const v = new Float64Array(17)
  v[0] = strength
  return {id, v, deployment}
}
const q = {v: ticket(1).v, weight: 0, offset: 1, active: [0]}
const current = 'mobile north build120'

test('exclude same and future builds, other clients and regions before ranking', () => {
  const earlier = createTimeline([
    ticket(1, current), ticket(2, 'mobile north build121'),
    ticket(3, 'web north build119'), ticket(4, 'mobile west build119'),
    ticket(5, 'mobile north build119', 0.3), ticket(6, 'mobile north build105', 0.2)
  ])
  const answer = earlier(current, q)
  assert.deepEqual(answer.releases.map(r => r.version), [105, 119])
  assert.deepEqual(answer.top.map(h => h.id), [5, 6])
  assert.equal(answer.eligible, 2)
  assert.deepEqual(earlier('mobile north build100', q).top, [])
  assert.deepEqual(earlier('tablet central build120', q).releases, [])
})

test('ties across releases, sparse IDs and uneven build sizes preserve rank', () => {
  const rows = [901, 10, 42, 889, 8, 98, 7].map((id, i) =>
    ticket(id, i < 5 ? 'web east build101' : 'web east build102'))
  const earlier = createTimeline(rows)
  for (const k of [1, 2, 5, 100]) {
    assert.deepEqual(earlier('web east build103', q, k).top, scan(rows, q, k))
  }
})

test('missing, duplicate and malformed metadata cannot silently broaden a search', () => {
  const row = ticket(1, current)
  assert.throws(() => createTimeline([row, row]), /ID/)
  const earlier = createTimeline([row])
  for (const value of [undefined, '', 120, 'mobile * build119', current + ' note',
    'mobile north build099', 'mobile north build140', 'mobile north build120.5']) {
    assert.throws(() => createTimeline([ticket(1, value)]), /deployment/)
    assert.throws(() => earlier(value, q), /deployment/)
  }
  for (const k of [0, -1, 101, NaN, 0.5]) assert.throws(() => earlier(current, q, k))
})

test('history uses the retained snapshot after edits and one worker loss', async t => {
  let lost = false
  const pool = openPool((reply, fail, shard) => {
    const receive = serve(reply)
    return {
      postMessage(m) {
        queueMicrotask(() => {
          if (m.type === 'search' && shard === 0 && !lost) { lost = true; fail() }
          else receive(m)
        })
      },
      terminate() {}
    }
  }, 2)
  t.after(() => pool.close())
  assert.throws(() => pool.earlier(current, q), /unavailable/)
  const rows = [ticket(1, 'mobile north build119'), ticket(2, current)]
  await assert.rejects(pool.load([...rows, ticket(3)]), /deployment/)
  await pool.load(rows)
  rows[0].deployment = current
  rows[0].v.fill(0)
  const pending = pool.search(q)
  assert.throws(() => pool.earlier(current, q), /unavailable/)
  const result = await pending
  assert.equal(result.recovery.shard, 0)
  const answer = pool.earlier(current, q)
  assert.deepEqual(answer.top, [{id: 1, score: 1}])
  answer.top[0].id = 5
  assert.equal(pool.earlier(current, q).top[0].id, 1)
  pool.close()
  assert.throws(() => pool.earlier(current, q), /unavailable/)
})

test('all earlier results agree with a flat scan on the small archive across image weights', () => {
  const {rows, cases, features} = prepare(3000)
  const vectors = rows.map(features.ticket)
  const earlier = createTimeline(vectors)
  for (const report of cases) {
    const env = report.deployment.split(' build')
    const subset = vectors.filter(r => {
      const [key, build] = r.deployment.split(' build')
      return key === env[0] && Number(build) < Number(env[1])
    })
    for (const weight of [0, 0.4, 1]) {
      const vector = features.query(report, weight)
      const answer = earlier(report.deployment, vector)
      assert.deepEqual(answer.top, subset.length ? scan(subset, vector, 5) : [])
    }
  }
})
