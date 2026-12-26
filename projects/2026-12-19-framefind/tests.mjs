import {buildOffline} from './offline.mjs'
import {assignmentStudy,distribution} from './assignment.mjs'
import {assignmentChart} from './assignment-chart.mjs'
import {scopeStudy,scoped,screenField} from './demo/scope.mjs'
import {stressStudy,captureStudy} from './stress.mjs'
import {capture,stressRows,timeline,scenarios} from './demo/capture-cases.mjs'
import {review,screenAt} from './demo/capture.mjs'
import {fitCutoff,pairBuilder,screening,suggest} from './demo/screening.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {reports,render} from './demo/fixtures.mjs'
import {pool} from './demo/encoder.mjs'
import {rankTrace} from './demo/review.mjs'
import {run,rank,cosine,index} from './demo/search.mjs'

const {model,search,cases,report}=run()
test('each test query has exactly one relevant ticket and 29 negatives',()=>{
  assert.equal(cases.length,180)
  for (const c of cases) {
    assert.equal(c.scores.length,30)
    assert.equal(c.scores.filter(s=>s.text===c.key).length,1)
  }
})
test('pooled inputs have no duplicates across splits',()=>{
  const features=model.data.map(d=>d.x)
  for (const split of ['archive','validation','test']) {
    for (const q of reports(split)) if (q.image) features.push(pool(q.image))
  }
  assert.equal(new Set(features.map(f=>f.join())).size,features.length)
})
test('pooling respects row and column boundaries',()=>{
  const pixels=new Uint8Array(3072).fill(255)
  for (const i of [0,3,4,255,256,3071]) pixels[i]=0
  const x=pool(pixels)
  assert.equal(x[0],2/16)
  for (const i of [1,15,16,191]) assert.equal(x[i],1/16)
  assert.equal(x.reduce((a,b)=>a+b),6/16)
})
test('training learns visual distinctions',()=>{
  assert.ok(model.losses.at(-1)<model.losses[0]/4)
  const embed=k=>model.encode(pool(render(k,10)))
  assert.ok(cosine(embed(2),embed(0))<0.95)
  assert.equal(cosine([0,0],[1,0]),0)
  assert.equal(cosine([1,2],[2,4]),1)
})
test('the answer, description and attachment flag cannot influence ranking',()=>{
  const c=cases[3]
  assert.deepEqual(search({text:c.text,image:c.image}),search({...c,key:'wrong',attachment:'stale',description:'different'}))
  assert.equal(rank(c.scores,report.hybrid.weight)[0].text,c.key)
  assert.notEqual(rank(c.scores,0)[0].text,c.key)
})
test('missing image preserves all text scores and ties resolve by ticket number',()=>{
  for (const c of cases.filter(c=>!c.image)) assert.deepEqual(rank(c.scores,1),rank(c.scores,0))
  assert.deepEqual(rank([5,3].map(id=>({id,lexical:1,visual:0})),0.5).map(r=>r.id),[3,5])
})
test('bad inputs fail closed and unknown terms without an image return no results',()=>{
  for (const w of [-0.1,1.1,NaN,Infinity,'0.5']) assert.throws(()=>rank([],w),RangeError)
  assert.throws(()=>search({text:'x'.repeat(251)}),TypeError)
  assert.throws(()=>pool(new Uint8Array(3071)),TypeError)
  assert.throws(()=>render(6,0),RangeError)
  assert.throws(()=>reports('other'),RangeError)
  assert.throws(()=>cosine([], [1]),RangeError)
  assert.deepEqual(search({text:'unknownword'}),[])
  assert.equal(search({text:'',image:cases[3].image}).length,30)
})
test('weight selected by validation MRR, with a fixed holdout regression check',()=>{
  const expected=JSON.parse(readFileSync(new URL('./results.json',import.meta.url)))
  assert.deepEqual(report,expected)
  assert.equal(report.grid.toSorted((a,b)=>b.mrr-a.mrr)[0].weight,report.hybrid.weight)
  assert.ok(report.hybrid.first>report.text.first && report.hybrid.first>report.raw.first)
  assert.ok(report.hybrid.three>=150)
  assert.ok(report.groups.stale.hybrid<report.groups.stale.text)
})
test('paired rankings distinguish new first matches from broken text ties',()=>{
  const groups={}
  for (const {scores,key,attachment} of cases) {
    const text=rank(scores,0)
    const before=text[0].text===key
    const after=rank(scores,report.hybrid.weight)[0].text===key
    const group=groups[attachment]??={both:0,gained:0,lost:0,neither:0,tieGains:0}
    if (before && after) group.both++
    else if (before) group.lost++
    else if (after) {
      group.gained++
      if (text.find(ticket=>ticket.text===key).score===text[0].score) group.tieGains++
    } else group.neither++
  }
  console.table(groups)
  assert.deepEqual(groups,{
    correct:{both:61,gained:52,lost:1,neither:20,tieGains:24},
    stale:{both:4,gained:0,lost:1,neither:19,tieGains:0},
    missing:{both:13,gained:0,lost:0,neither:9,tieGains:0}
  })
})
console.log(JSON.stringify({n:report.n,text:report.text,raw:report.raw,hybrid:report.hybrid,groups:report.groups}))

test('ticket history agrees with the search at every slider position',()=>{
  const sample=cases[142]
  const target=sample.scores.find(row=>row.text===sample.key)
  const trace=rankTrace(sample.scores,target.id)
  assert.equal(trace.length,21)
  assert.equal(trace[0].position,7)
  assert.equal(trace[8].position,17)
  assert.equal(trace[20].weight,1)
  for (const [i,point] of trace.entries()) {
    const expected=rank(sample.scores,i/20)
    assert.equal(point.weight,i/20)
    assert.equal(expected[point.position-1].id,target.id)
    assert.equal(point.score,expected[point.position-1].score)
  }
})
test('inspection refuses missing tickets and gives no rank without evidence',()=>{
  const missing=cases.find(item=>!item.image)
  assert.equal(rankTrace(missing.scores,missing.scores[0].id).length,1)
  assert.throws(()=>rankTrace(missing.scores,500),RangeError)
  const imageOnly=search({text:'',image:cases[3].image})
  const trace=rankTrace(imageOnly,imageOnly[0].id)
  assert.equal(trace[0].position,null)
  assert.ok(trace[1].position>0)
})

const study=screening(model.encode,report.hybrid.weight)
test('cutoff handles ties and refuses empty or invalid inputs',()=>{
  const a=score=>[{id:7,score}]
  assert.equal(fitCutoff([a(.1),a(.8),a(.9),a(.8)],1),.8)
  assert.equal(fitCutoff([a(.1),a(.8)],0),.8)
  assert.equal(suggest(a(.8000001),.8),null)
  assert.equal(suggest(a(.800001),.8),7)
  assert.equal(suggest([...a(.9),{id:8,score:.9}],.8),null)
  assert.equal(suggest([],.8),null)
  assert.equal(suggest(a(NaN),.8),null)
  for (const invalid of [NaN,1.1,-.1]) assert.throws(()=>suggest([],invalid),RangeError)
  for (const n of [-1,0.1,1]) assert.throws(()=>fitCutoff([a(.7)],n),RangeError)
  assert.throws(()=>fitCutoff([],0),RangeError)
})
test('all 180 ablations remove exactly the right ticket and preserve the original replay',()=>{
  for (const [i,pair] of study.test.entries()) {
    const original=rank(cases[i].scores,report.hybrid.weight)
    assert.deepEqual(pair.present.map(d=>d.score),original.map(d=>d.score))
    assert.equal(pair.present.find(d=>d.id===pair.id).text,cases[i].key)
    assert.equal(pair.absent.length,29)
    assert.deepEqual(new Set(pair.absent.map(d=>d.id)),
      new Set(original.filter(d=>d.id!==pair.id).map(d=>d.id)))
  }
})
test('removal refits text weights rather than filtering the original scores',()=>{
  const archive=reports('archive')
  const sample=cases[1], w=report.hybrid.weight
  const refit=index(archive.filter(r=>r.text!==sample.key),model.encode)
  const {absent,present}=study.test[1]
  assert.deepEqual(absent,rank(refit(sample),w))
  assert.notEqual(absent[0].lexical,present.find(d=>d.id===absent[0].id).lexical)
  assert.throws(()=>pairBuilder(archive,model.encode,w)({...sample,key:'missing'}),/exactly one/)
  assert.throws(()=>pairBuilder(archive.concat(archive),model.encode,w)(sample),/exactly one/)
})
test('paired replay reports lost coverage as well as false alerts',()=>{
  const expected=JSON.parse(readFileSync(new URL('./screening.json',import.meta.url)))
  assert.deepEqual(study.summary,expected)
  const {validation,budget,screened,always,cutoff}=study.summary
  assert.ok(validation.falseAlerts<=budget)
  assert.equal(always.right,report.hybrid.first)
  assert.equal(screened.right+screened.wrong+screened.deferred,cases.length)
  assert.ok(screened.right>0 && screened.right<always.right)
  assert.ok(screened.falseAlerts>0 && screened.falseAlerts<always.falseAlerts)
  assert.equal(suggest(study.test[76].absent,cutoff),125)
  assert.equal(suggest(study.test[3].present,cutoff),null)
})
console.log(JSON.stringify(study.summary))

const policy=scopeStudy(study)
const expectedScope=JSON.parse(readFileSync(new URL('./scope-results.json',import.meta.url)))
test('screen names must come from a single recognized field',()=>{
  assert.equal(screenField('  oRders • opened from Billing','•'),'Orders')
  for (const text of [null,'','Orders',' • Orders','Orders •  ','Orders and Billing • rows',
    'Orders2 • rows','Other • Orders','Orders • rows • Billing','Reorders • rows']) {
    assert.equal(screenField(text,'•'),null)
  }
})
test('screen check never promotes a runner-up or overrides a tie',()=>{
  const orders={text:'Orders / dialog',id:1,score:.95}
  const billing={text:'Billing / dialog',id:2,score:.92}
  assert.equal(scoped([orders,billing],'Billing • dialog',.9),null)
  assert.equal(scoped([orders,billing],'Orders • dialog',.9),1)
  assert.equal(scoped([orders,{...billing,score:.95}],'Orders • dialog',.9),null)
  assert.equal(scoped([],'Orders • dialog',.9),null)
  assert.equal(scoped([{...orders,text:'Unknown / rows'}],'Unknown • rows',.9),null)
})
test('changing test scores cannot move the validation cutoff',()=>{
  assert.deepEqual(policy,expectedScope.policy)
  assert.deepEqual(policy.replay.scoreOnly,study.summary.screened)
  assert.equal(scopeStudy({...study,test:[]}).adjusted,policy.adjusted)
  assert.ok(policy.validation.refitted.falseAlerts<=policy.budget)
  assert.ok(policy.replay.refitted.falseAlerts>policy.budget)
  assert.equal(policy.replay.sameCutoff.right,policy.replay.scoreOnly.right)
  assert.equal(policy.replay.sameCutoff.falseAlerts,0)
  for (const pair of study.test) {
    for (const list of [pair.present,pair.absent]) {
      const decision=scoped(list,pair.text,policy.cutoff)
      if (decision!==null) assert.equal(decision,suggest(list,policy.cutoff))
    }
  }
})
test('stress images are disjoint from the model and existing benchmarks',()=>{
  const vectors=new Set(model.data.map(d=>d.x.join()))
  for (const split of ['archive','validation','test']) {
    for (const q of reports(split)) if (q.image) vectors.add(pool(q.image).join())
  }
  const rows=stressRows()
  assert.equal(rows.length,120)
  for (const q of rows) {
    const image=pool(q.image).join()
    assert.ok(!vectors.has(image))
    vectors.add(image)
  }
})
test('missing and ambiguous screens defer, mislabeled inputs can still fail',()=>{
  const result=stressStudy(model.encode,report.hybrid.weight,policy)
  assert.deepEqual(result,expectedScope.stress)
  for (const kind of ['missing','multiple']) {
    assert.equal(result[kind].sameCutoff.deferred,120)
    assert.equal(result[kind].sameCutoff.falseAlerts,0)
  }
  assert.ok(result.incorrect.sameCutoff.wrong>0)
  assert.ok(result.clean.sameCutoff.right>0)
  for (const profile of Object.values(result)) {
    for (const row of Object.values(profile)) {
      assert.equal(row.right+row.wrong+row.deferred,row.pairs)
    }
  }
})
console.log(JSON.stringify({policy,incorrectScreen:expectedScope.stress.incorrect.sameCutoff}))

test('last screen lookup respects event time, tab and session',()=>{
  const row=stressRows()[0], events=timeline(row,'observed')
  const expected={state:'fresh',screen:'Billing',age:5000}
  assert.deepEqual(screenAt(events,capture),expected)
  assert.deepEqual(screenAt(events.toReversed(),capture),expected)
  assert.deepEqual(screenAt([...events,...events],capture),expected)
  assert.deepEqual(screenAt(timeline(row,'missing'),capture),{state:'missing'})
  assert.deepEqual(screenAt(timeline(row,'conflict'),capture),{state:'conflict'})
})
test('age is inclusive and later unknown events invalidate older evidence',()=>{
  const event={...capture,at:30000,screen:'Billing'}
  assert.equal(screenAt([event],capture).age,30000)
  assert.equal(screenAt([{...event,at:29999}],capture).state,'stale')
  assert.equal(screenAt([{...event,at:capture.at}],capture,0).age,0)
  const unknown={...capture,screen:'unrecognized payload'}
  assert.deepEqual(screenAt([event,unknown],capture),{state:'unknown'})
  assert.deepEqual(screenAt([unknown,event],capture),{state:'unknown'})
  for (const at of [NaN,Infinity,-1,1.5,'30000',Number.MAX_SAFE_INTEGER+1]) {
    assert.equal(screenAt([{...event,at}],capture).state,'invalid')
    assert.equal(screenAt([event],{...capture,at}).state,'invalid')
  }
  assert.throws(()=>screenAt([],capture,-1),RangeError)
})
test('context can withhold a candidate but never manufacture or replace it',()=>{
  const row=stressRows()[0]
  const list=[{text:'Billing / table',score:.96,id:12}]
  const text='Billing • table'
  for (const scenario of scenarios) {
    const events=timeline(row,scenario)
    for (const mode of ['optional','require']) {
      const choose=(items,query)=>review(items,query,.9,events,capture,mode).id
      assert.equal(choose([],text),null)
      assert.equal(choose(list,'Orders • table'),null)
      assert.equal(choose([{...list[0],score:.8}],text),null)
      const allowed=scenario==='observed' || mode==='optional' && ['missing','expired'].includes(scenario)
      assert.equal(choose(list,text),allowed ? 12 : null)
    }
  }
  for (const screen of ['unknown',null]) {
    assert.equal(review(list,text,.9,[{...capture,screen}],capture,'optional').id,null)
  }
  assert.throws(()=>review(list,text,.9,[],capture,'other'),RangeError)
})
test('paired event stress includes the cost of unreliable and correlated evidence',()=>{
  const metrics=captureStudy(model.encode,report.hybrid.weight,policy.cutoff)
  const expected=JSON.parse(readFileSync(new URL('./capture-results.json',import.meta.url)))
  assert.deepEqual(metrics,expected)
  const {clean,incorrect}=metrics
  assert.equal(clean.observed.require.right,clean.baseline.right)
  assert.equal(incorrect.observed.require.wrong,0)
  assert.equal(incorrect.misreported.require.wrong,incorrect.baseline.wrong)
  assert.ok(incorrect.mixed.require.wrong>0)
  assert.ok(incorrect.mixed.require.wrong<incorrect.mixed.optional.wrong)
  assert.ok(clean.mixed.require.right<clean.mixed.optional.right)
  console.log(JSON.stringify({clean:clean.mixed,incorrect:incorrect.mixed}))
})

test('exact counts agree with enumeration for every subset size up to eight',()=>{
  for (let n=1;n<=8;n++) {
    const bits=x=>x.toString(2).split('1').length-1
    for (let k=0;k<=n;k++) {
      for (let draws=0;draws<=n;draws++) {
        const d=distribution(n,k,draws)
        const histogram=d.weights.map(()=>0n)
        for (let mask=0;mask<2**n;mask++) {
          if (bits(mask)===draws) histogram[bits(mask & (2**k-1))-d.first]++
        }
        assert.deepEqual(d.weights,histogram)
        assert.equal(d.total,histogram.reduce((x,y)=>x+y,0n))
      }
    }
  }
})
test('quantiles include boundary mass and reject impossible counts',()=>{
  assert.equal(distribution(20,19,1).low,0) // P(X = 0) is exactly 5%
  assert.equal(distribution(20,1,1).high,0) // P(X = 0) is exactly 95%
  assert.equal(distribution(120,45,120).low,45)
  for (const args of [[0,0,0],[2,-1,1],[3,4,1],[3,1,4],[3,1,0.5],[501,1,1]]) {
    assert.throws(()=>distribution(...args),RangeError)
  }
})
test('independent sequential draws reproduce the assignment table and chart',()=>{
  const metrics=JSON.parse(readFileSync(new URL('./capture-results.json',import.meta.url)))
  const result=assignmentStudy(search,report.hybrid.weight,policy.cutoff,metrics)
  assert.deepEqual(result,JSON.parse(readFileSync(new URL('./assignment-results.json',import.meta.url))))
  const svg=readFileSync(new URL('./demo/assignment.svg',import.meta.url)).toString()
  assert.equal(assignmentChart(result),svg)
  const {n,eligible}=result
  for (const row of result.results) {
    let probabilities=[1]
    for (let i=0;i<row.slots;i++) {
      const next=Array(i+2).fill(0)
      probabilities.forEach((mass,k)=>{
        if (!mass) return
        const chance=(eligible-k)/(n-i)
        next[k+1]+=mass*chance
        next[k]+=mass*(1-chance)
      })
      probabilities=next
    }
    const d=distribution(n,eligible,row.slots)
    probabilities.forEach((p,k)=>{
      const weight=d.weights[k-d.first] ?? 0n
      assert.ok(Math.abs(p-Number(weight)/Number(d.total))<1e-12)
    })
    const expected=probabilities.reduce((sum,p,i)=>sum+p*i,0)
    assert.ok(Math.abs(row.mean-expected)<1e-10)
  }
  console.log(JSON.stringify(result))
})

const source=path=>readFileSync(new URL(path,import.meta.url),'utf8')
test('offline download matches the current demo and has no remote assets',()=>{
  const html=buildOffline(source)
  assert.equal(html,source('FrameFind.html'))
  assert.ok(html.includes("connect-src 'none'"))
  assert.ok(html.includes('Apache License'))
  assert.equal((html.match(/<script\b/g) ?? []).length,1)
  assert.equal((html.match(/<img\b/g) ?? []).length,1)
  assert.equal((html.match(/<link\b/g) ?? []).length,0)
  for (const [,target] of html.matchAll(/\bhref="([^"]+)"/g)) {
    assert.ok(target.startsWith('#') && html.includes('id="'+target.slice(1)+'"'))
  }
  const data=html.match(/src="data:image\/svg\+xml,([^"]+)"/)
  assert.equal(decodeURIComponent(data[1]),source('demo/assignment.svg'))
})
test('offline builder rejects unexpected assets, dependencies and missing markers',()=>{
  function mutate(file,before,after) {
    return ()=>buildOffline(path=>path===file ? source(path).replace(before,after) : source(path))
  }
  assert.throws(mutate('demo/replay.html','</main>','<img src="./missing.png"></main>'),/external asset/)
  assert.throws(mutate('demo/replay.html','./replay.css','./other.css'),/expected one/)
  assert.throws(mutate('demo/replay.mjs','{run,rank}','{unknown,rank}'),/unknown dependency/)
  assert.throws(mutate('demo/replay.css',':root','@import "extra.css"; :root'),/unsupported embedded/)
})

import './difference.test.mjs'
