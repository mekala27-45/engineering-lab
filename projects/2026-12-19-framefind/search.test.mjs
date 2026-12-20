import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {partition, combine} from './demo/tree.mjs'
import {createSearch} from './search.mjs'

const text = 'mobile north build120 Inventory loading bars never finish'
const records = Array.from({length: 128}, (_, i) => ({
  id: i + 1, v: Float64Array.from({length: 17}, (_, j) => j === 0 ? i / 128 : 0)
}))
const q = {v: records.at(-1).v, active: [0], weight: 0, offset: 1}
const request = {q, request: 1, k: 5, depth: 5}

test('index-only dispatch does not enumerate the full archive or form a text shortlist', () => {
  const data = records.slice()
  const worker = partition(0, data)
  const expected = worker({...request, mode: 'scan'})
  data[Symbol.iterator] = () => { throw new Error('full enumeration') }
  const hit = worker({...request, mode: 'index'})
  assert.deepEqual(hit.top, expected.top)
  assert.ok(hit.skipped > 0)
  assert.equal('full' in hit || 'lex' in hit, false)
  assert.throws(() => worker({...request, mode: 'scan'}), /full enumeration/)
  assert.throws(() => worker({...request, mode: 'other'}), /invalid mode/)
})

test('the coordinator rejects mixed methods, duplicate hits and corrupted scores', () => {
  const answer = partition(0, records)({...request, mode: 'index'})
  const merge = part => combine([part], 1, [128], 5, 5, 'index')
  assert.deepEqual(merge(answer).top, answer.top)
  assert.throws(() => merge({...answer, mode: 'scan'}))
  assert.throws(() => merge({...answer, lex: []}))
  assert.throws(() => merge({...answer, bounds: -1}))
  const top = answer.top
  for (const bad of [top.slice().reverse(), [top[0], ...top.slice(0, 4)],
    [{id: 2, score: NaN}, ...top.slice(1)]]) {
    assert.throws(() => merge({...answer, top: bad}), /invalid ranked hits/)
  }
})

test('the same warm pool serves typed queries, rejects absent evidence and handles optional screenshots', async t => {
  const session = await createSearch(300)
  t.after(() => session.close())
  const unknown = {text: 'xyzzy-zzzw', image: null}
  await assert.rejects(session.run(unknown), /no indexed evidence/)
  await assert.rejects(session.run({text: 'a'.repeat(251)}), /invalid query/)
  const image = session.cases.find(c => c.image).image
  await assert.rejects(session.run({...unknown, image}, 'index', 0), /no indexed evidence/)
  await assert.rejects(session.run({text}, 'surprise'), /invalid mode/)
  for (const report of [{text}, {text, image}, {...unknown, image}]) {
    const candidate = await session.run(report)
    assert.equal(candidate.parts.length, 4)
    assert.ok(candidate.parts.every(p => !('lex' in p) && !('full' in p)))
    const full = await session.run(report, 'scan')
    assert.deepEqual(candidate.top, full.top)
    assert.equal(full.visited, 300)
  }
})

test('CLI resolves the canonical ticket and verifies all five matches', () => {
  const result = spawnSync(process.execPath, ['search.mjs', '--verify', text],
    {encoding: 'utf8', timeout: 30000})
  assert.equal(result.status, 0, result.stderr)
  const output = JSON.parse(result.stdout)
  assert.equal(output.verified, true)
  assert.deepEqual(output.audit, {checked: 30000, missing: []})
  assert.equal(output.hits.length, 5)
  assert.equal(output.hits[0].id, 11121)
  assert.equal(output.visited + output.skipped, 30000)
  console.log('FRAMEFIND_CLI', JSON.stringify({first: output.hits[0], visited: output.visited}))
})

test('CLI rejects empty and oversized input before opening any workers', () => {
  for (const args of [[], ['--verify'], ['  '], ['a'.repeat(251)], ['--bad']]) {
    const result = spawnSync(process.execPath, ['search.mjs', ...args], {encoding: 'utf8', timeout: 10000})
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /Usage:/)
  }
})
