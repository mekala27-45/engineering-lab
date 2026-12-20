import {rank} from './search.mjs'

// Index 0 is text alone. Each step adds five percentage points of visual weight.
// No answer key or screenshot quality label enters this calculation.
export function rankTrace(scores,id) {
  if (!scores.some(ticket=>ticket.id===id)) throw new RangeError('unknown ticket')
  const attached=scores.find(ticket=>ticket.id===id).visual!==null
  return Array.from({length:attached ? 21 : 1},(_,step)=>{
    const weight=step/20
    const ordered=rank(scores,weight)
    const index=ordered.findIndex(ticket=>ticket.id===id)
    return {weight,position:ordered[0].score===0?null:index+1,score:ordered[index].score}
  })
}
