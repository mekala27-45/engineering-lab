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

export function plan(calendar, urgent, routine, floor=0) {
  valid(calendar,urgent,routine,floor)
  let reachable = [startState()]
  let greedy = startState()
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
