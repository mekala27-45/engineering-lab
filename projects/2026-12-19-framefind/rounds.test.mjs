import test from 'node:test'
import assert from 'node:assert/strict'
import {run} from './demo/search.mjs'
import {makeRounds,advance,readRound,finish} from './demo/rounds.mjs'
import {openRounds,temporaryRounds} from './demo/round-store.mjs'

const {cases,model,report}=run()
const rounds=makeRounds(cases,model.encode,report.hybrid.weight)
const round=rounds[0]
const choose=(revision,choice,report=round[0].prompt.id)=>({type:'choose',revision,report,choice})

test('disjoint rounds have the same archive size and never send the answer to the prompt',()=>{
  assert.equal(rounds.length,15)
  assert.deepEqual(rounds.flat().map(q=>q.prompt.id).sort((a,b)=>a-b),cases.map(q=>q.id))
  for (const batch of rounds) {
    assert.equal(batch.length,12)
    assert.equal(batch.filter(x=>x.answer==='new').length,6)
    for (const {prompt,answer,omitted,key} of batch) {
      assert.deepEqual(Object.keys(prompt).sort(),['candidates','description','id','image','text'])
      assert.equal(new Set(prompt.candidates.map(t=>t.id)).size,29)
      assert.equal(prompt.candidates.length,29)
      assert.ok(!prompt.candidates.some(t=>t.id===omitted))
      assert.equal(prompt.candidates.find(t=>t.text===key)?.id??'new',answer)
      assert.ok(prompt.candidates.every((t,i)=>!i||t.score<=prompt.candidates[i-1].score))
    }
  }
})

test('baseline links, missed duplicates and abstentions use the same denominator',()=>{
  let hit=0,wrong=0
  for (const batch of rounds) {
    const score=picks=>finish(batch,{revision:12,picks})
    const perfect=score(batch.map(r=>r.answer))
    assert.equal(perfect.reviewer.right,12)
    const baseline=score(batch.map(r=>r.prompt.candidates[0].id))
    assert.deepEqual(baseline.reviewer,baseline.first)
    hit+=baseline.first.right
    wrong+=baseline.first.wrongLink
    assert.deepEqual(score(Array(12).fill('new')).reviewer,{right:6,missed:6,held:0,wrongLink:0})
    assert.equal(score(Array(12).fill('hold')).reviewer.held,12)
  }
  assert.deepEqual([hit,wrong],[68,112])
  console.log('Review baseline: 180 reports, 90 missing matches, 68 correct links, 112 wrong links')
})

test('retries, stale writes and resets cannot skip a report or revive an old revision',()=>{
  const command=choose(0,'hold')
  const initial=readRound(round)
  const one=advance(round,initial,command).state
  assert.deepEqual(initial,{revision:0,picks:[]})
  assert.deepEqual(advance(round,one,command),{conflict:true,state:one})
  const zero=advance(round,one,{type:'undo',revision:1}).state
  assert.deepEqual(zero,{revision:2,picks:[]})
  assert.equal(advance(round,zero,command).conflict,true)
  const next=advance(round,zero,choose(2,'new')).state
  const cleared=advance(round,next,{type:'clear',revision:3}).state
  assert.deepEqual(cleared,{revision:4,picks:[]})
  assert.equal(advance(round,cleared,choose(2,'hold')).conflict,true)
})

test('reject corrupt storage, invalid links, premature scoring and edits after reveal',()=>{
  const invalid=[null,{}, {revision:-1,picks:[]},{revision:0,picks:['new']},
    {revision:1,picks:[round[0].omitted]},{revision:13,picks:Array(13).fill('new')},
    {revision:1,picks:Array(1)},{revision:1,picks:['120']}]
  for (const state of invalid) assert.throws(()=>readRound(round,state),/invalid/)
  for (const command of [choose(0,round[0].omitted),choose(0,'hold',999),choose(0,NaN),
    {revision:0,type:'undo'},{revision:0,type:'unexpected'}]) {
    assert.throws(()=>advance(round,undefined,command))
  }
  assert.throws(()=>finish(round,{revision:11,picks:Array(11).fill('new')}),/incomplete/)
  const done={revision:12,picks:Array(12).fill('hold')}
  assert.throws(()=>advance(round,done,choose(12,'new')),/invalid choice/)
  assert.throws(()=>advance(round,done,{revision:12,type:'undo'}),/nothing to undo/)
  assert.throws(()=>advance(round,{revision:Number.MAX_SAFE_INTEGER,picks:[]},
    {revision:Number.MAX_SAFE_INTEGER,type:'clear'}),/exhausted/)
})

test('blocked storage fallback is scoped to one tab, isolated per batch and returns copies',async()=>{
  await assert.rejects(openRounds(undefined))
  const save=temporaryRounds(),another=temporaryRounds()
  const first=await save(0,round,choose(0,'new'))
  first.state.picks[0]='hold'
  assert.deepEqual((await save(0,round)).state.picks,['new'])
  assert.equal((await save(0,round,choose(0,'hold'))).conflict,true)
  assert.equal((await save(1,rounds[1])).state.picks.length,0)
  assert.equal((await another(0,round)).state.picks.length,0)
})
