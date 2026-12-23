import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {audit,period,roundCents} from './demo/engine.mjs'
import {sample,scenarios} from './demo/samples.mjs'
import {service} from './server.mjs'

test('split source rows and offsetting errors',()=>{
  const x=audit(sample())
  assert.deepEqual(x.totals,{expected:6835,billed:6835,over:120,under:120,exceptions:2,net:0})
  assert.deepEqual([x.duplicates,x.superseded,x.voids],[1,2,1])
  assert.equal(x.rows.find(r=>r.key==='Atlas/swift/0/input').lines.length,2)
  assert.deepEqual(x.rows.filter(r=>r.delta).map(r=>[r.volume,r.pricing]),[[0,120],[-120,0]])
})
test('missing, extra, mixed and exact',()=>{
  assert.equal(audit(sample('clean')).totals.exceptions,0)
  assert.equal(audit(sample('gap')).totals.under,240)
  assert.deepEqual(audit(sample('mixed')).rows.filter(r=>r.delta).map(r=>r.reason),['Quantity + price','Unbacked line'])
})
test('inclusive first day and exclusive next rate',()=>{
  assert.equal(period('2026-12-15'),0);assert.equal(period('2026-12-16'),1)
  for(const d of ['2026-12-00','2026-12-32','2027-01-01'])assert.throws(()=>period(d))
})
test('aggregate before half-up rounding',()=>{
  assert.equal(roundCents(499999n),0);assert.equal(roundCents(500000n),1)
  const d=sample();d.lines=[];d.usage=['A','B'].map(id=>({...d.usage[0],id,input:1250,cached:0,output:0}))
  assert.equal(audit(d).totals.expected,1)
})
test('replays and order preserve totals',()=>{
  const d=sample();d.lines.push({...d.lines[0]});d.usage.reverse();d.lines.reverse()
  assert.deepEqual(audit(d).totals,audit(sample()).totals)
})
test('conflicts in old versions also fail closed',()=>{
  const d=sample();d.usage.push({...d.usage[1],cached:1});assert.throws(()=>audit(d),/Conflicting/)
  const q=sample();q.lines.push({...q.lines[0],tokens:0});assert.throws(()=>audit(q),/Conflicting/)
})
test('invalid imports fail before producing totals',()=>{
  for(const change of [{cached:9e6},{input:-1},{output:0.5},{model:'missing'},{rev:0},{void:1},{team:'a/b'}]){
    const d=sample();Object.assign(d.usage[0],change);assert.throws(()=>audit(d))
  }
  assert.throws(()=>audit({...sample(),currency:'EUR'}))
})
test('quantity change under a cent remains visible',()=>{
  const d=sample('clean');d.lines[0].tokens++;assert.equal(audit(d).totals.exceptions,1)
})
test('review transactions, competing writes, restart and origin boundaries',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'counterfoil-'))
  let server,url
  async function open(){
    server=service(join(dir,'review.db'));server.listen(0,'127.0.0.1');await once(server,'listening')
    url='http://127.0.0.1:'+server.address().port
  }
  const close=()=>new Promise(resolve=>server.close(resolve))
  await open()
  try{
    const item='Atlas/swift/1/input'
    const write=(action,version=0,origin=url,key=item)=>fetch(url+'/review/offset',{method:'POST',
      headers:{'content-type':'application/json',origin},body:JSON.stringify({item:key,version,action})})
    assert.equal((await write('query',0,'https://example.org')).status,403)
    assert.equal((await write('accept',0,url,'Atlas/swift/0/input')).status,400)
    assert.equal((await write('unknown')).status,400)
    const replies=await Promise.all(Array.from({length:12},()=>write('query')))
    assert.equal(replies.filter(x=>x.status===200).length,1)
    assert.equal(replies.filter(x=>x.status===409).length,11)
    await close();await open()
    const log=await (await fetch(url+'/review/offset')).json()
    assert.deepEqual(log,[{item,version:1,action:'query'}])
    assert.equal((await write('open',1)).status,200)
    assert.deepEqual(await (await fetch(url+'/review/gap')).json(),[])
    assert.equal((await fetch(url+'/server.mjs')).status,404)
    assert.equal((await fetch(url+'/')).status,200)
  }finally{await close();rmSync(dir,{recursive:true,force:true})}
})

import {append,replay} from './demo/reviews.mjs'

const report=audit(sample())
const [atlas,orbit]=report.rows.filter(r=>r.reason!=='Matched').map(r=>r.key)
const flag={item:atlas,action:'query',version:1}
test('replay rejects malformed and impossible decisions, including old revisions',()=>{
  for(const bad of [null,{},[null],[{...flag,item:'Atlas/swift/0/input'}],
    [{...flag,version:0}],[{...flag,version:2}],[{...flag,action:'open'}],
    [{...flag,action:'other'}],[{...flag,unexpected:true}],[flag,flag],
    [flag,{...flag,version:2}],[flag,{...flag,item:orbit,version:2}]])
    assert.throws(()=>replay(report,bad),/history/)
  assert.equal(replay(report,[flag,{...flag,version:2,action:'open'}]).get(atlas).version,2)
})
test('stale decisions return the winning log unchanged while independent changes append',()=>{
  const original=Object.freeze([flag])
  for(const [action,version] of [['accept',0],['query',1],['open',2]]){
    const result=append(report,original,{item:atlas,action,version})
    assert.equal(result.conflict,true)
    assert.equal(result.history,original)
  }
  const saved=append(report,original,{item:orbit,action:'accept',version:0})
  assert.deepEqual(saved,{history:[flag,{item:orbit,action:'accept',version:1}],conflict:false})
  assert.throws(()=>append(report,original,{item:'missing',version:0,action:'query'}))
})
test('all 24 orderings of four stale clients retain exactly one decision per charge',()=>{
  function permute(rows,history){
    if(!rows.length){
      const heads=replay(report,history)
      assert.equal(history.length,2)
      assert.equal(heads.get(atlas).version,1)
      assert.equal(heads.get(orbit).version,1)
      return 1
    }
    return rows.reduce((n,r)=>n+permute(rows.filter(x=>x!==r),append(report,history,r).history),0)
  }
  const clients=[atlas,orbit].flatMap(item=>['query','accept'].map(action=>({item,version:0,action})))
  assert.equal(permute(clients,[]),24)
})

import {verifyReview} from './cli.mjs'
import {spawnSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'

test('all review exports round-trip with and without decisions',()=>{
  for(const mode of scenarios){
    const report=audit(sample(mode))
    const history=report.rows.filter(r=>r.reason!=='Matched')
      .map(r=>({item:r.key,version:1,action:'accept'}))
    assert.equal(verifyReview({report,history:[]}).counts.open,report.totals.exceptions)
    const saved=JSON.parse(JSON.stringify({report,history}))
    assert.equal(verifyReview(saved).counts.accept,report.totals.exceptions)
  }
  const history=[flag,{item:orbit,action:'accept',version:1},{...flag,action:'open',version:2}]
  assert.deepEqual(verifyReview({report,history}),{
    invoice:'SIM-offset',decisions:3,exceptions:2,counts:{open:1,query:0,accept:1}
  })
})
test('export verification rejects edited evidence, unknown fixtures and invalid histories',()=>{
  const original={report,history:[flag]}
  for(const corrupt of [
    x=>x.report.invoice='SIM-unknown',
    x=>x.report.rows[0].events[0].tokens++,
    x=>x.report.rows[0].lines[0].cents++,
    x=>x.report.totals.billed++,
    x=>x.report.rows.reverse(),
    x=>x.history[0].version++,
    x=>x.history[0].item='missing',
    x=>x.history.push(flag),
    x=>x.meta='unexpected',
    x=>delete x.history
  ]){
    const copy=structuredClone(original)
    corrupt(copy)
    assert.throws(()=>verifyReview(copy))
  }
})
test('review CLI returns a summary or exits unsuccessfully without a partial result',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cf-export-'))
  const path=join(dir,'review.json')
  const run=(...args)=>spawnSync(process.execPath,['cli.mjs','--verify-review',...args],{encoding:'utf8'})
  try{
    writeFileSync(path,JSON.stringify({report,history:[flag]}))
    const valid=run(path)
    assert.equal(valid.status,0)
    assert.equal(JSON.parse(valid.stdout).counts.query,1)
    writeFileSync(path,'{"bad":')
    for(const result of [run(path),run(),run(path,path)]){
      assert.equal(result.status,1)
      assert.equal(result.stdout,'')
      assert.ok(result.stderr.trim())
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
})

import {parseDocument} from './demo/json.mjs'

test('exact decimal and exponent forms remain valid through safe integer boundaries',()=>{
  for(const raw of ['0','0.00e-9999','6e2','0.600e+3','600.0000','60000e-2',
    '9007199254740991','-9007199254740991.0','-1.200e1','1'+'0'.repeat(500)+'e-500']){
    assert.equal(parseDocument(raw),Number(raw))
  }
  for(const raw of ['600.00000000000001','-119.99999999999999999','1e-400','-1e-400',
    '0.1','6e-1','1e99999','9007199254740992','-9007199254740992','90071992547409910.1e-1']){
    assert.throws(()=>parseDocument(raw),/exact safe integer/)
  }
})

test('duplicate names are scoped to each object and compared after unescaping',()=>{
  for(const raw of ['{"cents":0,"cents":0}','[{"cents":600,"\\u0063ents":0}]',
    '{"item":{"id":1},"item":2}','{"__proto__":1,"__proto__":2}',
    '{"a\\"b":true,"a\\u0022b" :false}']){
    assert.throws(()=>parseDocument(raw),/Duplicate JSON field/)
  }
  const fixture={id:'literal "cents": 1e-400, braces {} and \\',nested:[{id:1},{id:2}],zero:false}
  assert.deepEqual(parseDocument(JSON.stringify(fixture,null,2)),fixture)
  for(const bad of ['{','1e+','"unfinished','[1,]'])assert.throws(()=>parseDocument(bad),SyntaxError)
})

test('a rounded amount or overwritten field cannot pass either CLI input path',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cf-exact-'))
  const path=join(dir,'raw.json')
  try{
    for(const [source,args] of [[sample(),[]],[{report,history:[flag]},['--verify-review']]]){
      for(const raw of ['600.00000000000001','0,"\\u0063ents":600']){
        const text=JSON.stringify(source).replace('"cents":600','"cents":'+raw)
        assert.notEqual(text,JSON.stringify(source))
        assert.deepEqual(JSON.parse(text),source)
        writeFileSync(path,text)
        const result=spawnSync(process.execPath,['cli.mjs',...args,path],{encoding:'utf8'})
        assert.equal(result.status,1)
        assert.equal(result.stdout,'')
        assert.match(result.stderr,/exact safe integer|Duplicate JSON field/)
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('invalid raw revisions and duplicate actions leave the SQLite history unchanged',async()=>{
  const server=service(':memory:')
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try{
    const url='http://127.0.0.1:'+server.address().port+'/review/offset'
    const write=fields=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
      body:'{"item":"Atlas/swift/1/input","action":"query",'+fields+'}'})
    for(const invalid of ['"version":1e-400','"version":0,"action":"accept"','"version":1,"\\u0076ersion":0']){
      assert.equal((await write(invalid)).status,400)
    }
    assert.deepEqual(await (await fetch(url)).json(),[])
    assert.equal((await write('"version":0.0')).status,200)
    assert.equal((await write('"version":1.00000000000000001')).status,400)
    assert.deepEqual(await (await fetch(url)).json(),[flag])
  }finally{await new Promise(resolve=>server.close(resolve))}
})

test('integer admission agrees with exact rational arithmetic over a decimal grid',()=>{
  let accepted=0, rounded=0, checked=0
  const limit=BigInt(Number.MAX_SAFE_INTEGER)
  for(let i=1;i<=1024;i++){
    const sign=i%2?'-':''
    for(const suffix of ['0','5','00000000000000001','99999999999999999']){
      const digits=BigInt(String(i)+suffix)
      for(const exponent of [-400,-2,0,1,10,18]){
        const token=sign+i+'.'+suffix+'e'+exponent
        const places=suffix.length-exponent
        const scale=10n**BigInt(Math.abs(places))
        const numerator=places<0?digits*scale:digits
        const denominator=places<0?1n:scale
        const expected=numerator%denominator===0n&&numerator<=limit*denominator
        if(expected){
          assert.equal(BigInt(parseDocument(token)),(sign?-1n:1n)*numerator/denominator)
          accepted++
        }else{
          if(Number.isSafeInteger(JSON.parse(token)))rounded++
          assert.throws(()=>parseDocument(token),/exact safe integer/)
        }
        checked++
      }
    }
  }
  assert.deepEqual([checked,accepted,rounded],[24576,5130,10260])
  console.log({checked,accepted,rounded})
})

test('split checks require a declared policy and matching group economics',()=>{
  const doc=sample('split')
  const {allocation,...legacy}=doc
  assert.equal(audit(legacy).totals.exceptions,0)
  assert.throws(()=>audit({...doc,allocation:'other'}))
  const report=audit(doc)
  const row=report.rows.find(r=>r.reason==='Allocation')
  assert.equal(report.totals.net,0)
  assert.equal(row.allocation.moved,1)
  assert.deepEqual(row.allocation.parts.map(x=>x.target),[401,300,299])
  row.allocation.parts[0].target++
  assert.throws(()=>verifyReview({report,history:[]}),/differs/)
  doc.lines[0].tokens++
  assert.equal(audit(doc).rows.find(r=>r.reason==='Quantity').allocation,undefined)
  doc.lines[0].tokens--
  doc.lines[1].cents++
  assert.equal(audit(doc).rows.find(r=>r.reason==='Price').allocation,undefined)
})

test('tied fractions accept either winner across line order and replay',()=>{
  const doc=sample('split')
  doc.lines.pop()
  doc.lines[0].tokens=3002500
  doc.lines[1].tokens=1997500
  for(const first of [600,601]){
    doc.lines[0].cents=first
    doc.lines[1].cents=1000-first
    const copy={...doc,lines:[...doc.lines, {...doc.lines[0]}].reverse()}
    assert.equal(audit(copy).totals.exceptions,0)
  }
})

test('100,000 split lines conserve cents above the safe integer product limit',()=>{
  const n=100000
  const doc=sample('split')
  const event={...doc.usage[0],input:0,cached:0,output:1000000000,model:'deep'}
  const line={...doc.lines[0],model:'deep',meter:'output',tokens:event.output,cents:1600000}
  doc.usage=Array.from({length:n},(_,i)=>({...event,id:'r'+i}))
  doc.lines=Array.from({length:n},(_,i)=>({...line,id:'l'+i}))
  doc.lines[0].cents-=15
  doc.lines.at(-1).cents+=15
  const {rows,totals}=audit(doc)
  assert.equal(totals.expected,160000000000)
  assert.equal(totals.net,0)
  assert.equal(rows[0].allocation.moved,15)
  doc.lines.push(line)
  assert.throws(()=>audit(doc),/oversized/)
})
