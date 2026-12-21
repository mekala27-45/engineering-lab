import test from 'node:test'
import './plan.test.mjs'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {sample,start,at} from './demo/fixture.mjs'
import {queue,time,compile} from './demo/policy.mjs'
import {transition,initial} from './demo/review.mjs'
import {simulate,workload} from './demo/sim.mjs'
import {journal} from './journal.mjs'

const row=(id,fixture=sample(),now=start)=>queue(fixture,now).find(r=>r.id===id)
const cmd=(actor='maint',revision=0,request='one',id='P05',op='approve')=>
  ({actor,revision,request,id,op,now:start})
const fresh=t=>{
  const dir=mkdtempSync(join(tmpdir(),'patchline-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return join(dir,'queue.db')
}

test('separate an exact runtime fix from development, unknown and mixed updates',()=>{
  assert.deepEqual(queue(sample(),start).map(t=>t.lane),
    ['Urgent','Urgent','Routine','Routine','Routine','Cooling','Cooling','Split','Blocked','Blocked'])
  assert.equal(row('P07').lane,'Cooling')
  assert.equal(row('P06',sample(),at(96)).lane,'Split')
  assert.equal(row('P05').impact,3)
  const data=sample()
  data.batches[4].changes[0].to='1.0.2'
  assert.equal(row('P05',data).lane,'Cooling')
})

test('cycles terminate and a shared library only counts once per service',()=>{
  const data=sample(),map=compile(data).paths
  assert.deepEqual(map.get('decimal'),[['checkout','receipt','decimal'],['invoices','ledger','decimal']])
  assert.deepEqual(map.get('stamp')[1],['notices','courier','stamp'])
  data.graph.reverse()
  assert.deepEqual(compile(data).paths.get('parcel'),map.get('parcel'))
})

test('age boundary is exact in UTC and evidence blocks take precedence',()=>{
  assert.equal(row('P02',sample(),'2026-12-21T05:59:59Z').lane,'Cooling')
  assert.equal(row('P02',sample(),at(20)).lane,'Routine')
  for (const invalid of ['2026-02-30T10:00:00Z','2026-01-01','tomorrow',0]) assert.throws(()=>time(invalid))
  for (const released of [null,at(1)]) {
    const data=sample()
    data.batches[4].changes[0].released=released
    assert.equal(row('P05',data).lane,'Blocked')
  }
  const data=sample()
  data.batches[5].changes[0].proof='revoked'
  assert.equal(row('P06',data).lane,'Blocked')
})

test('malformed or ambiguous snapshots fail closed',()=>{
  for (const edit of [
    d=>d.services.push('unknown'),d=>d.graph.push(d.graph[0]),d=>d.graph[0].deps.push('unknown'),
    d=>d.graph[0].deps.push('receipt'),d=>d.batches.push(d.batches[0]),
    d=>d.batches[0].changes.push(d.batches[0].changes[0]),d=>d.fixes[0].from='9.1.1',
    d=>d.batches[0].changes[0].to='1.x',d=>d.batches[0].changes[0].proof='yes',
    d=>d.batches[0].changes=[],d=>d.graph[0].name='<html>',d=>d.graph=Array(501).fill(d.graph[0])
  ]) {
    const data=sample()
    edit(data)
    assert.throws(()=>queue(data,start))
  }
})

test('independent actors, distinct roles, no approval on hold, no time reversal',()=>{
  const ticket=row('P05'),state=initial()
  for(const actor of ['builder','observer','unknown']) assert.throws(()=>transition(ticket,state,cmd(actor)),/authorized/)
  for(const id of ['P02','P03','P06','P08']) assert.throws(()=>transition(row(id),state,cmd()),/hold/)
  const vote=transition(ticket,state,cmd())
  for(const actor of ['maint','backup']) assert.throws(()=>transition(ticket,vote,cmd(actor,1)),/already/)
  assert.throws(()=>transition(ticket,vote,{...cmd('security',1),now:at(-1)}),/backwards/)
  assert.throws(()=>transition(row('P01'),state,cmd('security')),/maintainer/)
  assert.equal(transition(row('P01'),state,cmd()).status,'Approved')
  assert.throws(()=>transition(ticket,state,{...cmd(),op:'withdraw'}),/security only/)
  assert.throws(()=>transition(ticket,state,{...cmd(),op:'deploy'}),/invalid/)
})

test('retry after withdrawal returns current state without resurrecting votes',t=>{
  const file=fresh(t),j=journal(file,sample())
  j.submit(cmd())
  assert.throws(()=>j.submit(cmd('security',1)),/reused/)
  assert.throws(()=>j.submit(cmd('security',0,'two')),/stale/)
  assert.equal(j.submit(cmd('security',1,'two')).current.status,'Approved')
  j.submit(cmd('security',2,'three','P05','withdraw'))
  assert.throws(()=>j.submit(cmd('maint',3,'four')),/withdrawn/)
  j.close()
  const reopened=journal(file,sample())
  const receipt=reopened.submit(cmd())
  assert.equal(receipt.duplicate,true)
  assert.equal(receipt.current.status,'Withdrawn')
  assert.deepEqual(receipt.current.votes,[])
  assert.equal(reopened.history('P05').length,3)
  reopened.close()
  const other=sample()
  other.fixes.pop()
  assert.throws(()=>journal(file,other),/snapshot mismatch/)
})

test('a process exit after the insert leaves no partial vote or consumed request',t=>{
  const file=fresh(t)
  const code=`import {journal} from './journal.mjs'
  import {sample} from './demo/fixture.mjs'
  journal(process.argv[1],sample()).submit(${JSON.stringify(cmd())},()=>process.exit(73))`
  const killed=spawnSync(process.execPath,['--input-type=module','-e',code,file])
  assert.equal(killed.status,73,killed.stderr.toString())
  const j=journal(file,sample())
  assert.equal(j.history('P05').length,0)
  assert.equal(j.submit(cmd()).duplicate,false)
  assert.equal(j.replay('P05').revision,1)
  j.close()
})

test('two processes with one revision cannot both commit',async t=>{
  const file=fresh(t)
  journal(file,sample()).close()
  const exits=await Promise.all(['maint','security'].map(async actor=>{
    const child=spawn(process.execPath,['cli.mjs','record',file,'P05',actor,'approve','0',actor])
    let err=''
    child.stderr.on('data',b=>{err+=b})
    const [exit]=await once(child,'close')
    if (exit!==0) assert.match(err,/stale revision/)
    return exit
  }))
  assert.deepEqual(exits.sort(),[0,1])
  const j=journal(file,sample())
  assert.equal(j.history('P05').length,1)
  j.close()
})

test('1000 requests replayed in reverse order after reopening give exactly 1000 events',t=>{
  const data=workload(1)
  data.batches=Array.from({length:1000},(_,i)=>({...data.batches.find(b=>b.changes[0].name==='lib-10'),id:'S'+i}))
  const file=fresh(t)
  let j=journal(file,data)
  const commands=data.batches.map(b=>cmd('maint',0,b.id,b.id))
  for(const c of commands) assert.equal(j.submit(c).current.status,'Approved')
  j.close()
  j=journal(file,data)
  for(const c of commands.reverse()) {
    assert.equal(j.submit(c).duplicate,true)
    assert.equal(j.history(c.id).length,1)
  }
  j.close()
})

test('reproduce all nine capacity runs, including the routine cost and overload',()=>{
  const saved=JSON.parse(readFileSync('results.json','utf8'))
  const results=[10,15,20].flatMap(n=>['cooldown','fifo','priority'].map(p=>simulate(p,n)))
  assert.deepEqual(results,saved)
  for(const r of results) assert.deepEqual([r.urgent,r.routine,r.heldAtIntake],[160,640,160])
  assert.deepEqual(results.slice(3,6).map(r=>[r.by120,r.routineBy120]),[[0,320],[45,224],[160,0]])
  assert.equal(results[8].by120,120)
  assert.throws(()=>simulate('priority',0))
})
