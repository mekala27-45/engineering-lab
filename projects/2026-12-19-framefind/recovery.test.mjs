import test from 'node:test'
import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {openPool} from './demo/pool.mjs'
import {serve} from './demo/engine.mjs'
import {scan, partition} from './demo/tree.mjs'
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

// Keep the request, shard, list length and order valid. Each bad response
// must fail even if its ticket would be discarded during the global merge.
for (const [mode, list, field] of [
  ['index', 'top', 'id'], ['scan', 'top', 'score'],
  ['compare', 'full', 'id'], ['compare', 'lex', 'score'], ['compare', 'lex', 'hybrid']
]) {
  test(`reject a corrupted ${mode} ${list} ${field} without retry`, async t => {
    const rows = small()
    const local = partition(0, rows.filter(r => r.id % 4 === 0))
    const {pool, loads, retired} = harness(({shard, m, reply}) => {
      if (shard !== 0 || m.type !== 'search') return
      const answer = local(m)
      const hit = answer[list][0]
      if (field === 'id') hit.id = 52 // Correct remainder, absent from this snapshot.
      else hit[field] += 0.001
      reply(answer)
      return true
    })
    t.after(() => pool.close())
    await pool.load(rows)
    await assert.rejects(pool.search(query(), 5, 10, mode), /snapshot/)
    assert.equal(loads.length, 4)
    assert.equal(retired.length, 4)
    await assert.rejects(pool.search(query()), /unavailable/)
  })
}

test('sparse ticket IDs remain valid after a rejected snapshot and caller edits', async t => {
  const {pool} = harness(() => false)
  t.after(() => pool.close())
  await assert.rejects(pool.load(small().filter(r => r.id % 4)), /empty partition/)
  const rows = small().map(row => ({...row, id: row.id * 101}))
  const expected = scan(rows, query(), 5)
  await pool.load(rows)
  rows.forEach(row => { row.id = 0; row.v.fill(0) })
  for (const mode of ['index', 'scan', 'compare']) {
    const result = await pool.search(query(), 5, 10, mode)
    assert.deepEqual(result.top, expected)
  }
})

test('the same omission can survive index and scan agreement but fails an independent audit', async t => {
  const rows = small(), q = query()
  const expected = scan(rows, q, 5)
  assert.equal(expected[0].id, 39)
  const local = partition(3, rows.filter(r => r.id % 4 === 3))
  const {pool} = harness(({shard, m, reply}) => {
    if (shard !== 3 || m.type !== 'search') return
    // Simulate the same dropped winner on both retrieval paths.
    const answer = local({...m, k: 6})
    assert.equal(answer.top.shift().id, 39)
    reply(answer)
    return true
  })
  t.after(() => pool.close())
  await pool.load(rows)
  const index = await pool.search(q, 5, 5, 'index')
  const full = await pool.search(q, 5, 5, 'scan')
  assert.deepEqual(index.top, full.top)
  assert.notDeepEqual(index.top, expected)
  const audit = pool.audit(q, index.top)
  assert.equal(audit.exact, false)
  assert.deepEqual(audit.top, expected)
  assert.deepEqual(audit.missing, [{...expected[0], rank: 1}])
  assert.equal(audit.checked, 48)
})

test('equal scores keep smaller IDs even when all five winners were omitted', async t => {
  const {pool} = harness(() => false)
  t.after(() => pool.close())
  const rows = small().reverse(), q = query()
  q.v.fill(0)
  await pool.load(rows)
  const proposed = [22, 23, 24, 25, 26].map(id => ({id, score: 0}))
  const audit = pool.audit(q, proposed)
  assert.deepEqual(audit.top, scan(rows, q, 5))
  assert.deepEqual(audit.missing.map(h => h.id), [1, 2, 3, 4, 5])
  assert.equal(audit.pruned, 0)
  assert.equal(proposed[0].id, 22)
})

test('audits reject invalid cutoffs and are bound to a loaded snapshot', async () => {
  const {pool} = harness(() => false)
  const rows = small(), q = query(), hits = scan(rows, q, 5)
  assert.throws(() => pool.audit(q, hits), /unavailable/)
  await pool.load(rows)
  try {
    assert.throws(() => pool.audit(q, hits.slice(1)), /incomplete/)
    assert.throws(() => pool.audit(q, [...hits.slice(0, 4), hits[0]]), /ticket/)
    assert.throws(() => pool.audit(q, [...hits].reverse()), /order/)
    assert.throws(() => pool.audit(q, [{...hits[0], score: 1}, ...hits.slice(1)]), /score/)
    assert.throws(() => pool.audit(q, [{...hits[0], id: 99}, ...hits.slice(1)]), /ticket/)
    assert.throws(() => pool.audit({...q, weight: NaN}, hits), /query/)
    assert.equal(pool.audit(q, hits).exact, true)
  } finally { pool.close() }
  assert.throws(() => pool.audit(q, hits), /unavailable/)
})

test('cutoff audit restores full rankings over weights and result depths', async t => {
  const {pool} = harness(() => false)
  t.after(() => pool.close())
  const rows = small()
  await pool.load(rows)
  for (const weight of [0, 0.01, 0.4, 0.99, 1]) {
    const q = {...query(), weight}
    for (const k of [1, 5, 20, 48, 100]) {
      const proposed = scan(rows.slice(-k), q, k)
      const audit = pool.audit(q, proposed, k)
      assert.deepEqual(audit.top, scan(rows, q, k))
      if (weight === 1) assert.equal(audit.pruned, 0)
    }
  }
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
