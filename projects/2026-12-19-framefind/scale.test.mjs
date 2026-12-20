import test from 'node:test'
import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {random} from './demo/fixtures.mjs'
import {prepare, makeArchive} from './demo/market.mjs'
import {build, lookup, scan, partition, combine} from './demo/tree.mjs'
import {openPool} from './demo/pool.mjs'

const rng = random(6193)
const sample = () => Float64Array.from({length: 24}, () => Math.floor(rng() * 7) / 10)
const input = weight => ({v: sample(), active: [0, 1, 4, 6], offset: 8, weight})
const rows = Array.from({length: 307}, (_, i) => ({id: i + 1, v: sample()}))

// Separate implementation uses a full sort, including ties across subtrees.
function oracle(data, q, k) {
  return data.map(({id, v}) => {
    let t = 0, h = 0
    v.forEach((x, i) => {
      if (i >= q.offset) h += q.v[i] * x
      else if (q.active.includes(i)) t += q.v[i] * x
    })
    const score = (1 - q.weight) * Math.min(1, t) + q.weight * Math.min(1, h)
    return {id, score}
  }).sort((a, b) => b.score - a.score || a.id - b.id).slice(0, k)
}

test('randomized exact score, order and coverage against independent full sort', () => {
  for (const leaf of [1, 7, 24, 1000]) {
    const root = build(rows, leaf)
    for (let i = 0; i < 80; i++) {
      const q = input([0, 0.01, 0.4, 0.99, 1][i % 5])
      const k = [1, 5, 40, 100][i % 4]
      const result = lookup(root, q, k)
      assert.deepEqual(result.top, oracle(rows, q, k))
      assert.equal(result.visited + result.skipped, rows.length)
    }
  }
})

test('a cutoff tie must still visit the subtree with smaller IDs', () => {
  const q = input(0)
  q.v.fill(0)
  const result = lookup(build(rows.slice().reverse(), 3), q, 5)
  assert.deepEqual(result.top.map(r => r.id), [1, 2, 3, 4, 5])
  assert.equal(result.skipped, 0)
  assert.equal(lookup(build([rows[0]]), q, 100).top.length, 1)
})

test('invalid feature bounds, duplicate ids, bad k and dimensions fail closed', () => {
  for (const invalid of [NaN, -0.01, Infinity, 2]) {
    const v = sample()
    v[0] = invalid
    assert.throws(() => build([{id: 1, v}]))
    assert.throws(() => lookup(build(rows), {...input(1), v}, 5))
  }
  assert.throws(() => build([]))
  assert.throws(() => build([rows[0], rows[0]]))
  assert.throws(() => build(rows, 0))
  assert.throws(() => lookup(build(rows), input(0.5), 0))
  assert.throws(() => lookup(build(rows), {...input(1), offset: 9}, 1))
  assert.throws(() => makeArchive(30030))
})

test('global scores survive unequal shards, reordering and k larger than a shard', () => {
  const groups = [rows.slice(0, 2), rows.slice(2, 7), rows.slice(7)]
  const q = input(0.4)
  const parts = groups.map((group, i) => partition(i, group)({q, k: 5, depth: 20, request: 7}))
  const merge = p => combine(p, 7, groups.map(g => g.length), 5, 20)
  assert.deepEqual(merge(parts.slice().reverse()).top, oracle(rows, q, 5))
  assert.throws(() => merge(parts.slice(1)))
  assert.throws(() => merge([parts[1], parts[1], parts[2]]))
  assert.throws(() => merge([{...parts[0], request: 6}, ...parts.slice(1)]))
  assert.throws(() => merge([{...parts[0], visited: 0}, ...parts.slice(1)]))
})

test('a missing worker times out and the pool cannot serve partial results', async () => {
  let stopped = 0
  const pool = openPool(() => ({postMessage() {}, terminate() { stopped++ }}), 2, 15)
  await assert.rejects(pool.load(rows), /timed out/)
  await assert.rejects(pool.search(input(1)), /unavailable/)
  assert.equal(stopped, 2)
})

test('late replies and duplicate completion cannot satisfy a new request', async () => {
  const pool = openPool(reply => ({
    postMessage(m) {
      const answer = {type: 'ready', shard: m.shard, size: m.rows?.length}
      if (m.type === 'load') queueMicrotask(() => reply(answer))
      else queueMicrotask(() => reply({shard: 0, request: 0}))
    },
    terminate() {}
  }), 1)
  await pool.load(rows)
  await assert.rejects(pool.search(input(0.4)), /unexpected worker/)
})

test('actual Node workers reproduce monolithic results for missing, stale and clean images', async t => {
  const pool = openPool((reply, fail) => {
    const worker = new Worker(new URL('./node-worker.mjs', import.meta.url))
    worker.on('message', reply).on('error', fail)
    return worker
  })
  t.after(() => pool.close())
  const fixture = prepare(300)
  const vectors = fixture.rows.map(fixture.features.ticket)
  assert.deepEqual(await pool.load(vectors), [75, 75, 75, 75])
  await assert.rejects(pool.search(input(1), 10, 5))
  for (const group of ['missing', 'stale', 'correct']) {
    const c = fixture.cases.find(x => x.attachment === group)
    const q = fixture.features.query(c, 0.4)
    assert.equal(q.weight, group === 'missing' ? 0 : 0.4)
    const promise = pool.search(q)
    await assert.rejects(pool.search(q), /busy/)
    const result = await promise
    assert.deepEqual(result.top, scan(vectors, q, 5))
    assert.equal(result.exact, true)
  }
  assert.throws(() => fixture.features.query({text: 'unknown', image: null}, 0.4))
  assert.throws(() => fixture.features.query(fixture.cases[0], 1.1))
})
