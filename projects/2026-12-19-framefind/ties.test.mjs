import test from 'node:test'
import assert from 'node:assert/strict'
import {run} from './demo/search.mjs'
import {trials,distribution,replayOrder} from './demo/ties.mjs'

// Independent oracle. Enumerate global orders and choose the earliest
// eligible candidate by walking each permutation from left to right.
function brute(ids,rows) {
  const counts=new Map()
  function visit(prefix,left) {
    if (left.length) {
      for (const id of left) visit([...prefix,id],left.filter(i=>i!==id))
      return
    }
    let gap=0
    for (const r of rows) {
      if (prefix.find(x=>r.hybrid.includes(x))===r.target) gap++
      if (prefix.find(x=>r.text.includes(x))===r.target) gap--
    }
    counts.set(gap,(counts.get(gap)??0n)+1n)
  }
  visit([],ids)
  return [...counts].sort((a,b)=>a[0]-b[0])
}

function verify(ids,rows) {
  const {total,bins,mean}=distribution(ids,rows)
  assert.equal(bins.reduce((s,b)=>s+b.count,0n),total)
  for (const b of bins) {
    assert.deepEqual([...b.order].sort((a,b)=>a-b),[...ids].sort((a,b)=>a-b))
    assert.equal(replayOrder(rows,b.order).gap,b.gap)
  }
  // The marginal chance of winning a tie is one over the number of leaders.
  const credit=(ids,id)=>ids.includes(id)?1/ids.length:0
  const expected=rows.reduce((s,r)=>s+credit(r.hybrid,r.target)-credit(r.text,r.target),0)
  assert.ok(Math.abs(mean-expected)<1e-10)
  return bins.map(b=>[b.gap,b.count])
}

test('overlap, a bridge across groups, disjoint ties and unused tickets match all 5040 orders',()=>{
  const ids=[1,2,3,4,5,6,7]
  const rows=[
    {target:1,text:[1,2],hybrid:[1]},
    {target:3,text:[2],hybrid:[3,4]},
    {target:2,text:[1,2,3],hybrid:[2,4]},
    {target:6,text:[5,6],hybrid:[5]},
    {target:4,text:[5,1],hybrid:[4]}
  ]
  assert.deepEqual(verify(ids,rows),brute(ids,rows))
  assert.deepEqual(verify(ids,rows.slice().reverse()),brute(ids,rows))
})

test('two complementary ties share one order, even when the queries differ',()=>{
  const rows=[1,2].map(target=>({target,text:[1,2],hybrid:[target]}))
  assert.deepEqual(verify([1,2],rows),[[1,2n]])
  assert.deepEqual(verify([1],[{target:1,text:[1],hybrid:[1]}]),[[0,1n]])
})

test('reject missing labels, bad priorities, invalid ties and oversized components',()=>{
  const row={target:1,text:[1],hybrid:[1,2]}
  assert.throws(()=>distribution([1,1],[row]),/invalid study/)
  assert.throws(()=>distribution([1,2],[]),/invalid study/)
  assert.throws(()=>distribution([1,2],[{...row,target:3}]),/unknown match/)
  for(const text of [[],[1,1],[3]]) assert.throws(()=>distribution([1,2],[{...row,text}]),/leaders/)
  assert.throws(()=>replayOrder([row],[1]),/missing priority/)
  assert.throws(()=>replayOrder([row],[1,2,1]),/duplicate priority/)
  const ids=Array.from({length:11},(_,i)=>i+1)
  assert.throws(()=>distribution(ids,[{...row,text:ids}]),/exceeds 10/)
  assert.throws(()=>trials([{scores:[],key:'absent'}],.4,'native'),/known match/)
  assert.throws(()=>trials([],0,'unsupported'),/precision/)
})

test('round only final scores, without mutating the ranking inputs',()=>{
  const scores=[{id:3,text:'yes',lexical:.701,visual:.71},{id:2,text:'no',lexical:.703,visual:.5}]
  const input=[{key:'yes',scores}]
  assert.deepEqual(trials(input,.4,'native')[0].text,[2])
  assert.deepEqual(trials(input,.4,'rounded')[0].text,[2,3])
  assert.deepEqual(trials(input,.4,'rounded')[0].hybrid,[3])
  assert.equal(scores[0].lexical,.701)
  assert.ok(!('score' in scores[0]))
})

test('reproduce all eight study settings and replay every example order',()=>{
  const {cases,report}=run()
  const ids=cases[0].scores.map(t=>t.id)
  const expected=[
    ['all',180,[80,130,49,52,49.75],[80,131,47,52,49.75]],
    ['correct',134,[62,113,49,54,51],[62,113,47,54,50.5]],
    ['stale',24,[5,4,-4,0,-1.25],[5,5,-3,1,-.75]],
    ['missing',22,[13,13,0,0,0],[13,13,0,0,0]]
  ]
  for (const [group,n,base,rounded] of expected) {
    const sample=cases.filter(q=>group==='all'||q.attachment===group)
    assert.equal(sample.length,n)
    for (const [mode,goal] of [['native',base],['rounded',rounded]]) {
      const rows=trials(sample,report.hybrid.weight,mode)
      const {actual,mean,total,bins}=distribution(ids,rows)
      assert.equal(total,265252859812191058636308480000000n)
      verify(ids,rows)
      const result=[actual.text,actual.hybrid,bins[0].gap,bins.at(-1).gap,mean]
      assert.deepEqual(result,goal)
      if (group==='all' && mode==='native') {
        assert.deepEqual(bins.map(b=>b.count*64n),[27n,27n,9n,1n].map(n=>n*total))
      }
      console.log('TIE_AUDIT',group,mode,n,...result)
    }
  }
})
