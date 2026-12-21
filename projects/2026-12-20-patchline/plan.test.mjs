import test from 'node:test'
import assert from 'node:assert/strict'
import {plan,assign,recover} from './demo/plan.mjs'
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

// Brute-force the remaining votes independently, including paths with stranded
// requests. No planner state or ranking helpers are used by this oracle.
function enumerateSuffix(calendar, prefix, urgent, routine, minimum) {
  const count=c=>prefix.split(c).length-1
  const ranks=[]
  function visit(i,starts,ends,normal) {
    if (i===calendar.length) {
      ranks.push([starts-ends,Math.max(0,minimum-normal),urgent-ends,routine-normal])
      return
    }
    const slot=calendar[i]
    visit(i+1,starts,ends,normal)
    if (slot==='M'||slot==='B') {
      if(starts<urgent) visit(i+1,starts+1,ends,normal)
      if(normal<routine) visit(i+1,starts,ends,normal+1)
    }
    if ((slot==='S'||slot==='B') && ends<starts) visit(i+1,starts,ends+1,normal)
  }
  visit(prefix.length,count('U'),count('V'),count('R'))
  return ranks.sort((a,b)=>a[0]-b[0] || a[1]-b[1] || a[2]-b[2] || a[3]-b[3])[0]
}

test('a missed vote cannot change a previous decision or erase an open review',()=>{
  const spare=recover('MMSSSMMM',4,16,2,2)
  assert.deepEqual(spare.fixed,{open:1,done:1,normal:3})
  assert.deepEqual(spare.revised,{open:0,done:2,normal:3,path:'UU-VVRRR'})
  const last=recover('MS',1,0,0,1)
  assert.equal(last.revised.open,1)
  assert.equal(last.revised.path,'U-')
  assert.equal(recover('MS',1,0,0,0).revised.path,'--')
  assert.equal(recover('M',0,1,1,0).shortfall,1)
  assert.throws(()=>recover('MS',1,1,2,0),/no feasible/)
  for(const lost of [-1,2,3,'1',1.5]) assert.throws(()=>recover('MSS',1,1,0,lost),/scheduled/)
})

test('recovery matches independent suffix enumeration for every missed vote on six-slot shifts',()=>{
  const rows=queue(workload(1),at(0))
  const totals={trials:0,restored:0,stranded:0,missedMinimum:0}
  for (let n=0;n<4096;n++) {
    const calendar=n.toString(4).padStart(6,'0').replace(/./g,c=>'BMSX'[Number(c)])
    const initialPlan=plan(calendar,4,16,2).best
    if (!initialPlan) continue
    for(const [i,action] of [...initialPlan.path].entries()) {
      if(action==='-') continue
      const {revised,fixed,shortfall}=recover(calendar,4,16,2,i)
      const prefix=initialPlan.path.slice(0,i)+'-'
      assert.ok(revised.path.startsWith(prefix))
      const before=assign(rows,initialPlan.path)
      const after=assign(rows,revised.path)
      assert.deepEqual(after.slice(0,i),before.slice(0,i))
      assert.equal(after[i],null)
      const open=new Set()
      let done=0, normal=0
      for (const vote of after) {
        if (!vote) continue
        assert.ok((vote.actor==='maint'?'BM':'BS').includes(calendar[vote.slot-1]))
        if(vote.action==='U') open.add(vote.id)
        if(vote.action==='R') normal++
        if(vote.action==='V') {
          assert.ok(open.delete(vote.id))
          done++
        }
      }
      assert.deepEqual([open.size,done,normal],[revised.open,revised.done,revised.normal])
      const rank=[revised.open,shortfall,4-revised.done,16-revised.normal]
      assert.deepEqual(rank,enumerateSuffix(calendar,prefix,4,16,2),calendar+' slot '+i)
      totals.trials++
      if(revised.done>fixed.done) totals.restored++
      if(revised.open) totals.stranded++
      if(shortfall) totals.missedMinimum++
    }
  }
  assert.deepEqual(totals,{trials:13760,restored:2018,stranded:1014,missedMinimum:5742})
  console.log('Single missed vote, routine minimum two',totals)
})
