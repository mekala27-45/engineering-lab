import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,assign} from './demo/plan.mjs'
import {workload} from './demo/sim.mjs'
import {queue} from './demo/policy.mjs'
import {initial,transition} from './demo/review.mjs'
import {at} from './demo/fixture.mjs'

// Independent oracle: enumerate disjoint slot pairs (maintainer before security).
// Every unused maintainer slot can take one routine request. No DP or shared
// scheduler transition code here.
function oracle(calendar, urgent, routine) {
  const best=new Map()
  function match(free, pairs, first) {
    const normal=Math.min(routine,free.filter(i=>'BM'.includes(calendar[i])).length)
    best.set(pairs,Math.max(best.get(pairs)??-1,normal))
    if (pairs===urgent) return
    for(const i of free) {
      if (i<first || !'BM'.includes(calendar[i])) continue
      for(const j of free) {
        if (j>i && 'BS'.includes(calendar[j]))
          match(free.filter(k=>k!==i && k!==j),pairs+1,i+1)
      }
    }
  }
  match(Array.from(calendar,(_,i)=>i),0,0)
  return [...best.entries()].reverse().filter(([u,r])=>
    ![...best].some(([other,n])=>other>u && n>=r))
}

test('all 4096 six-slot calendars agree with disjoint pair enumeration',()=>{
  let moreUrgent=0, moreRoutine=0
  for (let n=0;n<4096;n++) {
    const calendar=n.toString(4).padStart(6,'0').replace(/./g,c=>'BMSX'[Number(c)])
    const {frontier,greedy,best}=plan(calendar,4,16)
    assert.deepEqual(frontier.map(s=>[s.done,s.normal]),oracle(calendar,4,16),calendar)
    assert.ok(best.done>=greedy.done)
    if(best.done>greedy.done) moreUrgent++
    else if(best.normal>greedy.normal) moreRoutine++
  }
  assert.deepEqual([moreUrgent,moreRoutine],[220,2636])
  console.log('4096 calendars checked. More urgent:',moreUrgent,'More routine at equal urgent:',moreRoutine)
})

test('role order, routine floor and infeasible targets are explicit',()=>{
  assert.equal(plan('SM',1,1).best.done,0)
  assert.equal(plan('MS',1,1).best.done,1)
  const full=plan('BBBBBBBB',4,16,2)
  assert.deepEqual(full.frontier.map(s=>[s.done,s.normal]),[[4,0],[3,2],[2,4],[1,6],[0,8]])
  assert.equal(full.best.path,'UVUVUVRR')
  assert.equal(plan('MMBSSSMM',4,16,6).best,null)
  assert.equal(plan('XXXX',0,0).best.path,'----')
  assert.equal(plan('BBBBBBBBBBBB',1,1).best.path,'UVR---------')
  for(const bad of ['',null,'B'.repeat(13),'BM?',42]) assert.throws(()=>plan(bad,4,16))
  for(const bad of [NaN,-1,0.5,2001,'2']) assert.throws(()=>plan('MB',4,16,bad))
  assert.throws(()=>assign([], 'V'))
})

test('every proposed vote replays under the real policy on forty queues',()=>{
  for(let seed=1;seed<=40;seed++) {
    const rows=queue(workload(seed),at(0))
    for(const calendar of ['MMBSSSMM','BBBBBBBB','BBBBMMMM','XXXMMMSS','BBBBBB','BBBBBBBBBBBB']) {
      const {frontier,greedy}=plan(calendar,4,16)
      for(const state of [...frontier,greedy]) {
        const votes=new Map()
        for(const event of assign(rows,state.path)) {
          if (!event) continue
          const {slot,id,actor}=event
          assert.ok((actor==='maint'?'BM':'BS').includes(calendar[slot-1]))
          const ticket=rows.find(t=>t.id===id)
          const current=votes.get(id)??initial()
          const now=at(slot*2/calendar.length)
          votes.set(id,transition(ticket,current,{actor,op:'approve',revision:current.revision,now}))
        }
        const count=(lane,status)=>rows.filter(t=>t.lane===lane && votes.get(t.id)?.status===status).length
        assert.equal(count('Urgent','Approved'),state.done)
        assert.equal(count('Routine','Approved'),state.normal)
        assert.equal(count('Urgent','Pending'),state.open)
      }
    }
  }
})
