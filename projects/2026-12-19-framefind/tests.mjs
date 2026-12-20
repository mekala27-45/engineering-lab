import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {reports,render} from './demo/fixtures.mjs'
import {pool} from './demo/encoder.mjs'
import {rankTrace} from './demo/review.mjs'
import {run,rank,cosine} from './demo/search.mjs'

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
