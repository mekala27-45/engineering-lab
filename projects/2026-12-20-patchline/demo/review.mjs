import {check,time} from './policy.mjs'

// Fixed simulation identities. No client gets to choose its own role.
const roles=new Map([['builder','maintainer'],['maint','maintainer'],
  ['backup','maintainer'],['security','security'],['observer','read-only']])
export const initial=()=>({revision:0,votes:[],status:'Pending',last:null})

export function transition(ticket,state,{actor,op,revision,now}) {
  check(Number.isSafeInteger(revision)&&revision===state.revision,'stale revision')
  check(!state.last||time(now)>=time(state.last),'clock moved backwards')
  time(now)
  const role=roles.get(actor)
  check(role&&role!=='read-only'&&actor!==ticket.author,'not authorized')
  check(state.status!=='Withdrawn','withdrawn')
  const next={...state,revision:revision+1,last:now}
  if (op==='withdraw') {
    check(role==='security','security only')
    return {...next,status:'Withdrawn',votes:[]}
  }
  check(op==='approve','invalid operation')
  check(state.status!=='Approved','already approved')
  check(['Urgent','Routine'].includes(ticket.lane),'review on hold')
  check(ticket.lane==='Urgent'||role==='maintainer','maintainer required')
  check(!state.votes.some(v=>v.actor===actor||v.role===role),'role already recorded')
  const votes=[...state.votes,{actor,role}]
  const complete=ticket.lane==='Routine'||votes.length===2
  return {...next,votes,status:complete?'Approved':'Pending'}
}
