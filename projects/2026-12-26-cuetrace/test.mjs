import {test} from 'node:test'
import assert from 'node:assert/strict'
import {audit,align,parse,flagged} from './demo/align.mjs'
import {readFileSync} from 'node:fs'
const track=s=>'WEBVTT\n\n00:00.000 --> 00:02.000\n'+s
test('exact sample in the interface',()=>{
  const [,a,b]=readFileSync('demo/ui.js','utf8').split('`').filter((_,i)=>i===0||i===1||i===3)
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
