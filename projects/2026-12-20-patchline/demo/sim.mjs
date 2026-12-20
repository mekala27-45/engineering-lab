import {queue} from './policy.mjs'
import {at} from './fixture.mjs'

// Replay 40 separate release windows. Q numbers encode arrival order.
// Labels and release ages are fixed before each run and shared by all policies.
export function workload(seed) {
  let value=seed
  const random=n=>{
    value=(Math.imul(1664525,value)+1013904223)>>>0
    return Math.floor(value*n/4294967296)
  }
  const names=Array.from({length:24},(_,i)=>'lib-'+i)
  const arrival=names.slice()
  for (let i=23;i>0;i--) {
    const j=random(i+1)
    ;[arrival[i],arrival[j]]=[arrival[j],arrival[i]]
  }
  const graph=names.map(name=>({name,version:'1.0.0',deps:[]}))
  graph.push({name:'web',version:'1.0.0',deps:names})
  const fixes=names.slice(0,4).map(name=>({name,from:'1.0.0',to:'1.0.1'}))
  const batches=arrival.map((name,i)=>{
    const k=names.indexOf(name)
    const age=k<4?1+random(12):k<6?30+random(40):72+random(80)
    const change={name,to:'1.0.1',released:at(-age),proof:k>=22?'revoked':'verified'}
    return {id:'Q'+String(i).padStart(2,'0'),author:'builder',changes:[change]}
  })
  return {services:['web'],graph,fixes,batches}
}

export function simulate(policy,minutes=15) {
  if (!['cooldown','fifo','priority'].includes(policy)||![10,15,20].includes(minutes))
    throw new Error('unknown simulation setting')
  const urgent=[],routine=[]
  let denied=0
  for(let seed=1;seed<=40;seed++) {
    const data=workload(seed)
    const rows=queue(data,at(0))
    const jobs=rows.filter(t=>t.lane==='Urgent'||t.lane==='Routine')
    denied+=rows.length-jobs.length
    if (policy!=='priority') jobs.sort((a,b)=>a.id<b.id?-1:1)
    const work=jobs.map(t=>({
      urgent:t.lane==='Urgent',
      ready:t.lane==='Urgent'&&policy==='cooldown'?(72-t.items[0].age)*60:0
    }))
    // One shared review slot. An urgent item consumes two successive slots.
    // Skip ineligible jobs instead of stalling the whole queue.
    let clock=0
    while (work.length) {
      const i=work.findIndex(j=>j.ready<=clock)
      if (i<0) {
        clock=Math.min(...work.map(j=>j.ready))
        continue
      }
      const [job]=work.splice(i,1)
      clock+=minutes*(job.urgent?2:1)
      ;(job.urgent?urgent:routine).push(clock)
    }
  }
  const p95=list=>list.toSorted((a,b)=>a-b)[Math.ceil(list.length*.95)-1]
  return {policy,minutes,urgent:urgent.length,by120:urgent.filter(x=>x<=120).length,
    urgentP95:p95(urgent),routine:routine.length,routineP95:p95(routine),
    routineBy120:routine.filter(x=>x<=120).length,heldAtIntake:denied}
}
