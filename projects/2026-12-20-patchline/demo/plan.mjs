// A single shared review slot can be used by one reviewer at a time.
// B = either role, M = maintainer only, S = security only, X = closed.
// U starts an urgent request, V completes it, R completes a routine one.
const choices = {B:'VUR-', M:'UR-', S:'V-', X:'-'}

function valid(calendar, urgent, routine, floor) {
  if (typeof calendar !== 'string' || !/^[BMSX]{1,12}$/.test(calendar))
    throw new Error('expected one to twelve availability slots')
  if (![urgent,routine,floor].every(n=>Number.isInteger(n) && n>=0 && n<=2000))
    throw new Error('invalid request count')
}

function advance(state, action, urgent, routine) {
  const {open, done, normal, path} = state
  if (action==='V' && !open) return
  if (action==='U' && open+done>=urgent) return
  if (action==='R' && normal>=routine) return
  return {
    open: open + Number(action==='U') - Number(action==='V'),
    done: done + Number(action==='V'),
    normal: normal + Number(action==='R'),
    path: path + action
  }
}

const startState = () => ({open:0, done:0, normal:0, path:''})

function search(calendar, urgent, routine, start) {
  let reachable = [start]
  let greedy = start
  for (const slot of calendar) {
    // Keep one witness per equivalent state. All tickets in a lane have
    // identical costs and deadlines, so their identities cannot affect feasibility.
    const next = new Map()
    for (const state of reachable) {
      for (const action of choices[slot]) {
        const candidate = advance(state,action,urgent,routine)
        if (!candidate) continue
        const key = [candidate.open,candidate.done,candidate.normal].join(',')
        if (!next.has(key)) next.set(key,candidate)
      }
    }
    reachable = [...next.values()]
    for (const action of choices[slot]) {
      const candidate = advance(greedy,action,urgent,routine)
      if (candidate) {
        greedy = candidate
        break
      }
    }
  }
  return {reachable,greedy}
}

export function plan(calendar, urgent, routine, floor=0) {
  valid(calendar,urgent,routine,floor)
  const {reachable,greedy}=search(calendar,urgent,routine,startState())
  const complete = reachable.filter(s=>!s.open)
    .sort((a,b)=>b.done-a.done || b.normal-a.normal)
  // Sorted by descending urgent completions. Retain only nondominated pairs.
  const frontier = []
  for (const state of complete)
    if (!frontier.length || state.normal>frontier.at(-1).normal) frontier.push(state)
  return {greedy,frontier,best:frontier.find(s=>s.normal>=floor) ?? null}
}

export function assign(rows, path) {
  const urgent = rows.filter(r=>r.lane==='Urgent')
  const routine = rows.filter(r=>r.lane==='Routine')
  const waiting = []
  return [...path].map((action,index)=>{
    if (action==='-') return null
    let ticket
    if (action==='U') {
      ticket=urgent.shift()
      waiting.push(ticket)
    } else if (action==='V') ticket=waiting.shift()
    else if (action==='R') ticket=routine.shift()
    if (!ticket) throw new Error('impossible review sequence')
    return {slot:index+1,id:ticket.id,actor:action==='V'?'security':'maint',action}
  })
}


// Lose one scheduled vote at the start of its slot. All earlier votes stand.
// A missed first vote also cancels its matching second vote in the fixed plan.
// If a second vote fails, the first vote remains on record.
export function recover(calendar, urgent, routine, floor, lost) {
  const {best}=plan(calendar,urgent,routine,floor)
  if (!best) throw new Error('no feasible initial shift')
  if (!Number.isInteger(lost) || lost<0 || lost>=calendar.length || best.path[lost]==='-')
    throw new Error('expected a scheduled vote')
  const missed=best.path[lost]
  const fixed={
    done:best.done-Number(missed!=='R'),
    normal:best.normal-Number(missed==='R'),
    open:Number(missed==='V')
  }
  let frozen=startState()
  for (const action of best.path.slice(0,lost))
    frozen=advance(frozen,action,urgent,routine)
  frozen=advance(frozen,'-',urgent,routine)
  const {reachable}=search(calendar.slice(lost+1),urgent,routine,frozen)
  // First minimize stranded votes. Then protect the routine target before
  // maximizing completed fixes. Never hide an impossible target.
  const deficit=s=>Math.max(0,floor-s.normal)
  reachable.sort((a,b)=>a.open-b.open || deficit(a)-deficit(b) ||
    b.done-a.done || b.normal-a.normal)
  const revised=reachable[0]
  return {fixed,revised,shortfall:deficit(revised)}
}
