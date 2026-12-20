import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {reports} from './demo/fixtures.mjs'
import {run,rank} from './demo/search.mjs'

import {scoreOnly,suggest,summarize,tune,omissionPlan,pairedTrials,trialIndex,audit} from './demo/decisions.mjs'
import {index} from './demo/search.mjs'

const {model,report}=run()
const archive=reports('archive'), validation=reports('validation'), held=reports('test')
const auditRun=audit(model.encode,report.hybrid.weight)
const trial=(top,second,outcome)=>({top,second,outcome})

test('the score and gap boundaries are inclusive, but a tie is never evidence',()=>{
  const limits={score:0.3,gap:0.2}
  assert.equal(suggest(0.3,0.1,limits),true)
  assert.equal(suggest(0.3,0.100001,limits),false)
  assert.equal(suggest(0.29999,0,limits),false)
  for (const bad of [0,-1,NaN,Infinity,1.5,'1']) assert.equal(suggest(bad,0,limits),false)
  assert.equal(suggest(0.8,0.8,{score:0,gap:0}),false)
  assert.equal(suggest(0.4,0.6,limits),false)
  assert.equal(suggest(1,0,{score:0,gap:-1}),false)
})

test('wrong IDs count against precision but not the absent-case budget',()=>{
  const yes=label=>trial(.8,.2,label), no=label=>trial(.3,.25,label)
  const rows=[yes('hit'),yes('hit'),yes('wrong'),no('hit'),yes('absent'),
    ...Array.from({length:5},()=>no('absent'))]
  assert.deepEqual(summarize(rows,{score:.7,gap:.1}),{
    hit:2,wrong:1,absent:1,presentTotal:4,absentTotal:6,suggested:4,deferred:6,precision:.5})
  const [strict,relaxed]=tune(rows,[16,17])
  assert.equal(strict.policy.defer,true)
  assert.equal(strict.counts.precision,null)
  assert.deepEqual(relaxed.policy,{score:.8,gap:.5})
  assert.equal(relaxed.counts.hit,2)
})

test('unusable calibration data cannot produce a misleading rule',()=>{
  const both=[trial(.8,.4,'hit'),trial(.7,.6,'absent')]
  for (const rows of [[],both.slice(0,1),both.slice(1),[...both,trial(.4,.7,'wrong')],
    [...both,trial(.7,.2,'unknown')],[...both,trial(NaN,.2,'hit')]])
    assert.throws(()=>tune(rows,[10]),RangeError)
  for (const b of [[],[101],[-1],[NaN],[0.1]]) assert.throws(()=>tune(both,b),RangeError)
})

test('exclusions are balanced for each target and independent of input order',()=>{
  const catalog=archive.map(t=>({...t,id:t.id*31}))
  for (const split of [validation,held]) {
    const plan=omissionPlan(catalog,split)
    assert.deepEqual(plan,omissionPlan(catalog.toReversed(),split.toReversed()))
    for (const ticket of catalog) {
      const rows=[...plan.values()]
      assert.equal(rows.filter(r=>r.decoy===ticket.id).length,6)
      const omitted=rows.filter(r=>r.target===ticket.id).map(r=>r.decoy)
      assert.equal(omitted.length,6)
      assert.equal(new Set(omitted).size,6)
      assert.ok(!omitted.includes(ticket.id))
    }
  }
  assert.throws(()=>omissionPlan(catalog,held.slice(1)),/six queries/)
  assert.throws(()=>omissionPlan(catalog,[...held,held[0]]),/duplicate query/)
  assert.throws(()=>omissionPlan(catalog.slice(1),held),/unique tickets/)
  assert.equal(new Set([...validation,...held].map(q=>q.text)).size,
    new Set(validation.map(q=>q.text)).size+new Set(held.map(q=>q.text)).size)
})

test('each side rebuilds IDF after exclusion and only looks at text and pixels',()=>{
  const cache=trialIndex(archive,model.encode)
  let calls=0
  const pairs=pairedTrials(archive,held,(omit,input,w)=>{
    assert.deepEqual(Object.keys(input).sort(),['image','text'])
    const ranked=cache(omit,input,w)
    assert.equal(ranked.length,29)
    assert.ok(!ranked.some(r=>r.id===omit))
    if (calls++<6) {
      const fresh=index(archive.filter(t=>t.id!==omit),model.encode)
      assert.deepEqual(ranked,rank(fresh(input),w))
      assert.deepEqual(ranked,cache(omit,{...input,key:'different',attachment:'missing'},w))
    }
    return ranked
  },report.hybrid.weight)
  assert.equal(calls,360)
  assert.deepEqual(pairs,auditRun.pairs)
  for (const p of pairs) {
    assert.equal(p.absent.omit,p.target)
    assert.notEqual(p.present.omit,p.target)
    assert.notEqual(p.absent.id,p.target)
    assert.equal(p.present.outcome==='hit',p.present.id===p.target)
  }
})

test('validation selection is stable and the held-out budget can be exceeded',()=>{
  const expected=JSON.parse(readFileSync(new URL('./policy-results.json',import.meta.url)))
  assert.deepEqual(auditRun.report,expected)
  const dev=pairedTrials(archive,validation,trialIndex(archive,model.encode),expected.weight)
    .flatMap(p=>[p.present,p.absent])
  const budgets=expected.settings.map(s=>s.percent)
  const chosen=tune(dev.toReversed(),budgets)
  for (const [i,s] of expected.settings.entries()) {
    assert.deepEqual(chosen[i],{percent:s.percent,policy:s.withGap.policy,counts:s.withGap.validation})
    assert.deepEqual(scoreOnly(dev,s.percent),s.scoreOnly.policy)
    for (const method of [s.scoreOnly,s.withGap]) {
      assert.ok(method.validation.absent*100<=s.percent*method.validation.absentTotal)
      const {hit,wrong,absent,suggested,deferred}=method.test
      assert.equal(hit+wrong+absent,suggested)
      assert.equal(suggested+deferred,360)
      assert.equal(method.test.absentTotal,180)
      assert.equal(method.test.presentTotal,180)
    }
  }
  const ten=expected.settings.find(s=>s.percent===10).withGap
  assert.equal(ten.validation.absent,18)
  assert.equal(ten.test.absent,19)
  assert.equal(ten.test.hit,88)
})

test('score cutoff is strict and a six-decimal tie always defers',()=>{
  const rows=[trial(.8,.2,'hit'),trial(.7,.4,'absent'),trial(.75,.3,'absent')]
  const cutoff=scoreOnly(rows,50)
  assert.deepEqual(cutoff,{score:.7,strict:true})
  assert.equal(suggest(.7,.2,cutoff),false)
  assert.equal(suggest(.700001,.2,cutoff),true)
  for (const p of [cutoff,{score:.1,gap:0}]) assert.equal(suggest(.8000002,.8,p),false)
  assert.throws(()=>scoreOnly(rows,100),RangeError)
})

test('compare both methods against fresh per-query indexes and integer decisions',()=>{
  const {pairs,report:out}=auditRun
  const five=out.settings.find(s=>s.percent===5)
  assert.equal(five.scoreOnly.policy.score,.897433)
  assert.equal(five.scoreOnly.test.hit,56)
  assert.equal(five.withGap.test.wrong,11)
  // Do not reuse the exclusion cache, precomputed outcomes, or decision helper.
  const expected=[]
  for (const [i,q] of held.entries()) {
    const target=archive.find(t=>t.text===q.key).id
    assert.equal(pairs[i].queryId,q.id)
    for (const omit of [target,pairs[i].present.omit]) {
      const search=index(archive.filter(t=>t.id!==omit),model.encode)
      const order=rank(search({text:q.text,image:q.image}),out.weight)
      const [top,second]=order.slice(0,2).map(t=>Math.round(t.score*1e6))
      expected.push({top,second,kind:omit===target?'absent':order[0].id===target?'hit':'wrong'})
    }
  }
  for (const s of out.settings) {
    for (const {policy:p,test:actual} of [s.scoreOnly,s.withGap]) {
      const selected=expected.filter(({top,second})=>{
        if (top===second || p.defer) return false
        const cutoff=Math.round(p.score*1e6)
        return p.strict ? top>cutoff : top>=cutoff && top-second>=Math.round(p.gap*1e6)
      })
      for (const kind of ['hit','wrong','absent'])
        assert.equal(selected.filter(row=>row.kind===kind).length,actual[kind])
    }
  }
})
