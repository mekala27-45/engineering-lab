import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {service} from './server.mjs'

const atlas='Atlas/swift/1/input', orbit='Orbit/deep/1/cache'
const query={item:atlas,version:0,action:'query'}
async function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'cf-log-'))
  const path=join(root,'review.sqlite')
  const server=service(path).listen(0,'127.0.0.1')
  const db=new DatabaseSync(path)
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve))
    db.close()
    rmSync(root,{recursive:true,force:true})
  })
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port+'/review/'
  const get=(mode='offset')=>fetch(base+mode)
  const post=(data,mode='offset')=>fetch(base+mode,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify(data)})
  const rows=()=>db.prepare("SELECT * FROM decisions WHERE scenario='offset' ORDER BY seq").all()
  const insert=db.prepare("INSERT INTO decisions(scenario,item,version,action) VALUES ('offset',?,?,?)")
  return {db,get,post,rows,seed:(item,version,action)=>insert.run(item,version,action)}
}

// The highest version on Atlas remains valid in every case. The broken
// transition can be hidden earlier in the sequence or on a different item.
const invalid=[
  ['missing revision',[[orbit,2,'accept']]],
  ['repeated decision',[[orbit,1,'query'],[orbit,2,'query'],[orbit,3,'accept']]],
  ['out of order',[[orbit,2,'accept'],[orbit,1,'query']]],
  ['matched item',[['Atlas/swift/0/input',1,'accept']]],
  ['fractional revision',[[orbit,1.5,'query']]],
  ['null action',[[orbit,1,null]]],
  ['impossible reopen',[[atlas,1,'open'],[atlas,2,'accept']]]
]
for(const [name,records] of invalid) {
  test('SQLite holds reads and writes on '+name,async t=>{
    const {get,post,rows,seed}=await fixture(t)
    for(const record of records) seed(...record)
    const before=rows()
    const read=await get()
    const write=await post({...query,version:records[0][0]===atlas?2:0})
    assert.deepEqual([read.status,write.status,rows().length-before.length],[503,503,0])
    assert.deepEqual(rows(),before)
    for(const response of [read,write]) {
      assert.deepEqual(await response.json(),{error:'invalid review history'})
    }
    // A corrupt offset invoice cannot lock out a valid, independent review.
    assert.equal((await post({item:orbit,version:0,action:'query'},'gap')).status,200)
  })
}

test('a failed write rolls back and the same revision remains available',async t=>{
  const {db,post,get,rows}=await fixture(t)
  db.exec("CREATE TRIGGER interrupt AFTER INSERT ON decisions BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END")
  const failed=await post(query)
  assert.equal(failed.status,503)
  assert.deepEqual(await failed.json(),{error:'store unavailable'})
  assert.equal(rows().length,0)
  db.exec('DROP TRIGGER interrupt')
  const retry=await post(query)
  assert.equal(retry.status,200)
  const saved=[{...query,version:1}]
  assert.deepEqual(await retry.json(),saved)
  assert.equal((await post(query)).status,409)
  assert.deepEqual(await (await get()).json(),saved)
})

test('replay checks old transitions even behind a valid latest revision',async t=>{
  const {db,get,post,rows,seed}=await fixture(t)
  db.exec('BEGIN')
  for(let i=1;i<=10000;i++) seed(orbit,i,i%2?'query':'accept')
  db.exec('COMMIT')
  const ok=await post(query)
  assert.equal(ok.status,200)
  assert.equal((await ok.json()).length,10001)
  db.exec("UPDATE decisions SET action='accept' WHERE version=3")
  assert.equal((await get()).status,503)
  assert.equal((await post({item:atlas,action:'open',version:1})).status,503)
  assert.equal(rows().length,10001)
})
