import test from 'node:test'
import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {openPool} from './demo/pool.mjs'
import {serve} from './demo/engine.mjs'
import {scan} from './demo/tree.mjs'
import {prepare} from './demo/market.mjs'

function vector(i) {
  const v = new Float64Array(17)
  v[0] = (i % 13) / 13
  v[1] = (i % 5) / 5
  return v
}
const small = () => Array.from({length: 48}, (_, i) => ({id: i + 1, v: vector(i)}))
const query = () => ({v: vector(12), active: [0], offset: 1, weight: 0.4})

// A deterministic transport exposes messages that normally race with exit.
function harness(action, timeout = 2000) {
  const loads = [], sends = [], retired = []
  const pool = openPool((reply, fail, shard) => {
    const receive = serve(reply)
    const generation = loads.filter(s => s === shard).length
    loads.push(shard)
    return {
      postMessage(m) {
        if (m.type === 'search') sends.push(shard)
        queueMicrotask(() => {
          if (!action({shard, generation, reply, fail, m, receive})) receive(m)
        })
      },
      terminate() { retired.push(shard) }
    }
  }, 4, timeout)
  return {pool, loads, sends, retired}
}

test('one replacement keeps three replies and ignores retired messages and errors', async t => {
  const {pool, loads, sends} = harness(({shard, generation, m, fail, reply}) => {
    if (shard === 1 && generation === 0 && m.type === 'search') {
      fail()
      reply({shard, request: m.request})
      fail()
      return true
    }
  })
  t.after(() => pool.close())
  const rows = small(), q = query()
  const expected = scan(rows, q, 5)
  await pool.load(rows)
  rows.forEach(r => r.v.fill(0))
  const pending = pool.search(q)
  q.v.fill(0)
  const answer = await pending
  assert.deepEqual(answer.top, expected)
  assert.deepEqual(answer.recovery, {shard: 1, reason: 'failure', reloaded: 12})
  assert.deepEqual(loads, [0, 1, 2, 3, 1])
  assert.deepEqual(sends, [0, 1, 2, 3, 1])
  const clean = await pool.search(query())
  assert.equal(clean.recovery, null)
  assert.deepEqual(clean.top, expected)
})

test('a single silent worker gets the unused half of the deadline', async t => {
  const {pool} = harness(({shard, generation, m}) =>
    shard === 2 && !generation && m.type === 'search', 200)
  t.after(() => pool.close())
  await pool.load(small())
  const answer = await pool.search(query())
  assert.equal(answer.recovery.reason, 'silence')
  assert.deepEqual(answer.top, scan(small(), query(), 5))
})

test('two silent workers cannot cause a retry storm or incomplete answer', async () => {
  const {pool, loads} = harness(({shard, m}) => shard < 2 && m.type === 'search', 120)
  await pool.load(small())
  await assert.rejects(pool.search(query()), /timed out/)
  assert.equal(loads.length, 4)
})

test('a replacement cannot reset the deadline or trigger a third generation', async () => {
  const {pool, loads} = harness(({shard, m}) => shard === 0 && m.type === 'search', 160)
  await pool.load(small())
  await assert.rejects(pool.search(query()), /timed out/)
  assert.equal(loads.length, 5)
})

test('a failed replacement aborts the whole request', async () => {
  const {pool, loads, retired} = harness(({shard, m, fail}) => {
    if (shard === 1 && m.type === 'search') { fail(); return true }
  })
  await pool.load(small())
  await assert.rejects(pool.search(query()), /budget exhausted/)
  await assert.rejects(pool.search(query()), /unavailable/)
  assert.equal(loads.length, 5)
  assert.equal(retired.length, 5)
})

test('an invalid replacement acknowledgement never releases a replay', async () => {
  const {pool, sends} = harness(({shard, generation, m, fail, reply}) => {
    if (shard === 2 && m.type === 'search') { fail(); return true }
    if (generation > 0) { reply({type: 'ready', shard, size: 1}); return true }
  })
  await pool.load(small())
  await assert.rejects(pool.search(query()), /unexpected worker initialization/)
  assert.equal(sends.length, 4)
})

test('cancelling a rebuild releases workers and discards its late acknowledgement', async () => {
  const {pool, retired} = harness(({shard, generation, m, fail}) => {
    if (shard === 3 && m.type === 'search') { fail(); return true }
    if (generation > 0) pool.close()
  })
  await pool.load(small())
  await assert.rejects(pool.search(query()), /cancelled/)
  assert.equal(retired.length, 5)
})

test('invalid budgets and partitions are rejected before workers start', async () => {
  assert.throws(() => openPool(null, 4, 0))
  assert.throws(() => openPool(null, 4, 2000, 2))
  const {pool, loads} = harness(() => false)
  await assert.rejects(pool.load(small().filter(r => r.id % 4)), /empty partition/)
  assert.equal(loads.length, 0)
  pool.close()
})

test('30,000 tickets, four real worker terminations per policy, no partial rankings', {timeout: 90000}, async () => {
  const {rows, cases, features} = prepare(30000)
  const data = rows.map(features.ticket)
  const matrix = []
  for (const retryLimit of [0, 1]) {
    for (let target = 0; target < 4; target++) {
      let killed = false
      const loads = [], sends = []
      const pool = openPool((reply, fail, shard) => {
        const worker = new Worker(new URL('./node-worker.mjs', import.meta.url))
        let stopping = false
        loads.push(shard)
        worker.on('error', fail)
        worker.on('exit', fail)
        worker.on('message', m => { if (!stopping) reply(m) })
        return {
          postMessage(m) {
            worker.postMessage(m)
            if (m.type !== 'search') return
            sends.push(shard)
            if (shard === target && !killed) {
              killed = stopping = true
              // Terminate after dispatch, dropping even a reply already in transit.
              worker.terminate()
            }
          },
          terminate() { worker.terminate() }
        }
      }, 4, 20000, retryLimit)
      try {
        await pool.load(data)
        const q = features.query(cases[target], 0.4)
        const expected = scan(data, q, 5)
        const pending = pool.search(q)
        if (!retryLimit) {
          await assert.rejects(pending, /worker unavailable/)
          assert.equal(loads.length, 4)
        } else {
          const answer = await pending
          assert.equal(answer.exact, true)
          assert.deepEqual(answer.top, expected)
          assert.equal(answer.recovery.reloaded, 7500)
          assert.deepEqual(loads, [0, 1, 2, 3, target])
          assert.deepEqual(sends, [0, 1, 2, 3, target])
          const next = await pool.search(q)
          assert.deepEqual(next.top, expected)
          assert.equal(next.recovery, null)
        }
        assert.ok(killed)
        matrix.push({retryLimit, target, workersStarted: loads.length,
          outcome: retryLimit ? 'exact' : 'rejected'})
      } finally { pool.close() }
    }
  }
  console.log('FRAMEFIND_RECOVERY', JSON.stringify(matrix))
})
