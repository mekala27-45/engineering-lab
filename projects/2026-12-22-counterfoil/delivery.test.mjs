import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {inspectDelivery} from './demo/delivery.mjs'
import {audit} from './demo/engine.mjs'
import {sample} from './demo/samples.mjs'

const fixture = ()=>JSON.parse(readFileSync('demo/delivery.json','utf8'))
const expected = audit(sample('clean'))

test('losing one workspace hides $31.20 from the group check',async()=>{
  const batch = fixture()
  const lost = batch.parts.splice(2)
  const [usage,lines] = batch.parts.map(p=>JSON.parse(p.body))
  const partial = audit({invoice:'SIM-clean',currency:'USD',usage,lines})
  assert.equal(partial.totals.exceptions,0)
  assert.equal(expected.totals.billed-partial.totals.billed,3120)
  assert.equal((await inspectDelivery(batch)).report,null)
  batch.parts.push(lost[1])
  assert.equal((await inspectDelivery(batch)).report,null)
  batch.parts.push(lost[0])
  assert.deepEqual((await inspectDelivery(batch)).report,expected)
})

test('identical file retries are separate from repeated usage events',async()=>{
  const batch = fixture()
  batch.parts.reverse()
  batch.parts.push(...batch.parts)
  const receipt = await inspectDelivery(batch)
  assert.equal(receipt.retries,4)
  assert.equal(receipt.report.duplicates,1)
  assert.deepEqual(receipt.report,expected)
})

test('one bad copy vetoes the batch even with an intact retry',async()=>{
  for (const before of [true,false]) {
    const batch = fixture()
    const damaged = {...batch.parts[0],body:batch.parts[0].body.replace('3500000','3500001')}
    batch.parts[before?'unshift':'push'](damaged)
    const receipt = await inspectDelivery(batch)
    assert.equal(receipt.report,null)
    assert.equal(receipt.slots[0].status,'Changed bytes')
  }
})

test('receipt captures all files before asynchronous hashing',async()=>{
  const batch = fixture()
  batch.parts.at(-1).run='stale'
  const pending = inspectDelivery(batch)
  batch.parts.at(-1).run=batch.manifest.run
  const held = await pending
  assert.equal(held.slots.at(-1).status,'Wrong run')
  assert.equal(held.report,null)
  assert.deepEqual((await inspectDelivery(batch)).report,expected)
})

test('manifest must define two bounded, uniquely named sources',async()=>{
  for (const mutate of [
    x=>x.manifest.files.push(x.manifest.files[0]),
    x=>x.manifest.files=x.manifest.files.filter(f=>f.source==='usage'),
    x=>x.manifest.files[0].source='other',
    x=>x.manifest.files[0].count=100000,
    x=>x.manifest.files[0].count=0,
    x=>x.manifest.files[0].sha256='',
    x=>x.parts[0].id='unknown',
    x=>x.parts[0].url='unused',
    x=>x.parts=Array(1025).fill(x.parts[0]),
    x=>x.manifest.files=Array(257).fill(x.manifest.files[0]),
    x=>x.manifest.currency='EUR'
  ]) {
    const batch=fixture()
    mutate(batch)
    await assert.rejects(inspectDelivery(batch))
  }
})

test('a valid digest does not certify row counts, duplicate fields or values',async()=>{
  const batch = fixture()
  batch.manifest.files[0].count++
  const held = await inspectDelivery(batch)
  assert.equal(held.report,null)
  assert.equal(held.slots[0].status,'Wrong row count')
  batch.manifest.files[0].count--
  const original = batch.parts[0].body
  for(const replacement of ['3500000.00000000001','3500000,"input":3500000','-2']){
    const body = original.replace('3500000',replacement)
    batch.parts[0].body=body
    batch.manifest.files[0].sha256=createHash('sha256').update(body).digest('hex')
    await assert.rejects(inspectDelivery(batch),/exact safe integer|Duplicate JSON|Invalid count/)
  }
})

test('CLI writes no partial invoice to stdout on failure',()=>{
  const dir = mkdtempSync(join(tmpdir(),'counterfoil-'))
  try {
    const path=join(dir,'bundle.json')
    const batch=fixture()
    const run=()=>spawnSync(process.execPath,['cli.mjs','--delivery',path],{encoding:'utf8'})
    writeFileSync(path,JSON.stringify(batch))
    assert.deepEqual(JSON.parse(run().stdout).report,expected)
    batch.parts.pop()
    writeFileSync(path,JSON.stringify(batch))
    const held=run()
    assert.equal(held.status,1)
    assert.equal(held.stdout,'')
    assert.match(held.stderr,/Orbit-lines Missing/)
  } finally {rmSync(dir,{recursive:true,force:true})}
})
