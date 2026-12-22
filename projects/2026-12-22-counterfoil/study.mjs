import {spawnSync} from 'node:child_process'
import {audit} from './demo/engine.mjs'
import assert from 'node:assert/strict'

// One independent Java invocation across 120 invoice namespaces.
let seed=22612
function random(n){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0
  return Math.floor(seed/4294967296*n)
}
const docs=Array.from({length:120},(_,i)=>({invoice:'B'+i,currency:'USD',usage:[],lines:[]}))
for(const doc of docs){
  for(let j=0;j<200;j++){
    const r={id:doc.invoice+'-'+j,rev:1,team:doc.invoice+'_'+random(4),
      model:random(2)?'swift':'deep',day:'2026-12-'+String(1+random(31)).padStart(2,'0'),
      input:200000+random(1000000),cached:random(200000),output:20000+random(200000),void:false}
    if(j%5===0)doc.usage.push({...r,rev:2,output:r.output+10137,void:j%15===0})
    doc.usage.push(r)
    if(j%11===0)doc.usage.push({...r})
  }
}
const input=docs.flatMap(d=>d.usage.map(r=>[r.id,r.rev,r.day,r.team,r.model,r.input,r.cached,r.output,r.void].join('\t'))).join('\n')
const proc=spawnSync('java',['Oracle.java'],{input,encoding:'utf8',timeout:45000})
if(proc.status!==0)throw Error(proc.stderr||String(proc.error))
const prices=new Map(proc.stdout.trim().split('\n').map(l=>l.split('\t')))
let comparisons=0,flagged=0,baseline=0,clean=0,falseAlerts=0
for(const [i,doc] of docs.entries()){
  const groups=audit(doc).rows
  for(const [j,r] of groups.entries()){
    const cents=Number(prices.get(r.key))
    assert.equal(cents,r.expected)
    comparisons++
    doc.lines.push({id:'i'+j,team:r.team,model:r.model,period:r.period,meter:r.meter,tokens:r.expectedTokens,cents})
  }
  const [a,b]=doc.lines
  // Independent labels by construction. All changes alter at least one group.
  const kind=i%6
  if(kind===0) clean++
  if(kind===1){a.cents+=7;b.cents-=7}
  if(kind===2){b.cents+=a.cents;doc.lines.shift()}
  if(kind===3)a.tokens+=1
  if(kind===4)a.cents+=19
  if(kind===5)doc.lines.push({...a,id:'unbacked',team:'Unexpected'})
  const {totals:t}=audit(doc)
  baseline+=Number(t.net!==0)
  if(!kind)falseAlerts+=Number(t.exceptions>0)
  else flagged+=Number(t.exceptions>0)
}
assert.equal(prices.size,comparisons)
assert.deepEqual([baseline,flagged,falseAlerts],[40,100,0])
console.log(JSON.stringify({seed:22612,invoices:docs.length,usageRows:docs.reduce((s,d)=>s+d.usage.length,0),
  decimalComparisons:comparisons,clean,altered:docs.length-clean,baseline,flagged,falseAlerts},null,2))
