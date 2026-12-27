import {test} from 'node:test'
import assert from 'node:assert/strict'
import {audit,align,parse,flagged} from './demo/align.mjs'
import {readFileSync} from 'node:fs'
const track=s=>'WEBVTT\n\n00:00.000 --> 00:02.000\n'+s
test('exact sample in the interface',()=>{
  const [,a,b]=readFileSync(new URL('./demo/ui.js',import.meta.url),'utf8').split('`').filter((_,i)=>i===0||i===1||i===3)
  const result=audit(a,b)
  assert.deepEqual(result.counts,{match:14,missing:1,extra:1,changed:1})
  assert.equal(result.median,150)
  assert.equal(result.wer,3/16)
  assert.equal(flagged(result.rows,500).length,8)
  assert.equal(flagged(result.rows,800).length,3)
})
test('line breaks, apostrophes and accents',()=>{
  const a=track("YOU’RE\nhere, CAFÉ!")
  const b=track("you're here cafe\u0301")
  assert.equal(audit(a.replaceAll('\n','\r\n'),b).wer,0)
})
test('splits change timing but not WER',()=>{
  const a=track('go home')
  const b=track('go')+'\n\n02\n00:02.000 --> 00:03.000\nhome'
  assert.equal(audit(a,b).wer,0)
  assert.equal(audit(b,a).median,-1000)
})
test('no matches have no timing estimate and WER can exceed one',()=>{
  const r=audit(track('one'),track('two three'))
  assert.equal(r.median,null)
  assert.equal(r.wer,2)
})
test('character references cannot become extra spoken words',()=>{
  const plain=track('A & B')
  assert.equal(audit(plain,track('A B')).wer,0)
  for(const entity of ['&#x26;','&#X26;','&#x1F4a1;','&#38;','&amp;']){
    assert.throws(()=>audit(plain,track('A '+entity+' B')),/without tags or entities/,entity)
  }
})
test('invalid or oversized input',()=>{
  for(const x of ['WEBVTT',track('...'),track('a '.repeat(1601)),track('<i>bad</i>'),track('hi').replace('02.000','00.000'),track('hi').replace('02.000','62.000')])
    assert.throws(()=>parse(x))
})
test('all 3969 pairs of binary strings through length five',()=>{
  const strings=Array.from({length:63},(_,i)=>(i+1).toString(2).slice(1))
  const tokens=s=>[...s].map(word=>({word,start:0}))
  // Independent recursive distance, including empty prefixes.
  function distance(a,b){
    if(!a.length||!b.length)return a.length+b.length
    if(a[0]===b[0])return distance(a.slice(1),b.slice(1))
    return 1+Math.min(distance(a.slice(1),b),distance(a,b.slice(1)),distance(a.slice(1),b.slice(1)))
  }
  for(const a of strings)for(const b of strings){
    const rows=align(tokens(a),tokens(b))
    assert.equal(rows.filter(r=>r.op!=='match').length,distance(a,b))
    assert.equal(rows.map(r=>r.ref?.word).join(''),a)
    assert.equal(rows.map(r=>r.hyp?.word).join(''),b)
  }
})

test('repeated words have ambiguous offsets but one edit in either mode',()=>{
  const once=track('Wait')
  const twice=once+'\n\n00:08.000 --> 00:09.000\nWait'
  for(const [a,b,offset] of [[twice,once,-8000],[once,twice,8000]]) {
    assert.equal(audit(a,b).median,offset)
    assert.equal(audit(a,b,true).median,0)
    assert.equal(audit(a,b,true).wer,audit(a,b).wer)
  }
})
test('compare the complete objective with exhaustive paths',()=>{
  function cost(rows){
    return [
      rows.filter(r=>r.op!=='match').length,
      -rows.filter(r=>r.op==='match').length,
      rows.reduce((sum,r)=>sum+Math.abs(r.lag),0)
    ]
  }
  function oracle(a,b){
    if(!a.length||!b.length)return [a.length+b.length,-0,0]
    const [x,...xs]=a,[y,...ys]=b
    const same=x.word===y.word
    const [d,h,t]=oracle(xs,ys)
    const choices=[[d+Number(!same),h-Number(same),t+(same?Math.abs(x.start-y.start):0)]]
    for(const [edits,matches,time] of [oracle(xs,b),oracle(a,ys)])
      choices.push([edits+1,matches,time])
    return choices.sort((x,y)=>x[0]-y[0]||x[1]-y[1]||x[2]-y[2])[0]
  }
  const strings=Array.from({length:31},(_,i)=>(i+1).toString(2).slice(1))
  const tokens=(s,k)=>[...s].map((word,i)=>({word,start:i*k}))
  for(const x of strings)for(const y of strings){
    const a=tokens(x,500), b=tokens(y,1100)
    assert.deepEqual(cost(align(a,b,true)),oracle(a,b))
  }
})

test('a lost minus sign can hide behind perfect WER',()=>{
  for (const nearest of [true,false]) {
    const r=audit(track('change −5%'),track('change 5%'),nearest)
    assert.equal(r.wer,0)
    assert.deepEqual(r.numbers,{position:1,reference:{value:'-5%',id:0,start:0},candidate:{value:'5%',id:0,start:0}})
  }
})
test('number review preserves literal precision and explicit symbols',()=>{
  for(const [a,b] of [['$1,200','€1,200'],['5%','5'],['+4','4'],['3.50','3,50'],['9007199254740992','9007199254740993']])
    assert.ok(audit(track(a),track(b)).numbers)
  assert.equal(audit(track('−5 %'),track('-5%')).numbers,null)
  assert.equal(audit(track('no digits'),track('two')).numbers,null)
})
test('number review locates a missing or added cue after a shared prefix',()=>{
  const a=track('gate 6')
  const b=a+'\n\n00:03.000 --> 00:04.000\nplatform 9'
  assert.deepEqual(audit(a,b).numbers,{position:2,reference:null,candidate:{value:'9',id:1,start:3000}})
  assert.equal(audit(b,a).numbers.candidate,null)
  assert.equal(audit(b,track('gate 6 platform 9')).numbers,null)
})
