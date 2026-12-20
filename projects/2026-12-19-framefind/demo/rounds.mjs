import {random,reports} from './fixtures.mjs'
import {omissionPlan,trialIndex} from './decisions.mjs'

function shuffle(items,rng) {
  for (let i=items.length-1;i>0;i--) {
    const j=Math.floor(rng()*(i+1))
    ;[items[i],items[j]]=[items[j],items[i]]
  }
  return items
}

// Freeze both assignments before ranking. One absent target or one unrelated
// ticket is removed from every archive. The list length never gives it away.
export function makeRounds(cases,encode,weight) {
  const archive=reports('archive')
  const plan=omissionPlan(archive,cases)
  const search=trialIndex(archive,encode)
  const rng=random(619)
  const pool=shuffle(cases.slice(),rng)
  return Array.from({length:15},(_,batch)=>{
    const present=shuffle(Array.from({length:12},(_,i)=>i<6),rng)
    return pool.slice(12*batch,12*batch+12).map((q,i)=>{
      const {target,decoy}=plan.get(q.id)
      const omit=present[i]?decoy:target
      const matches=search(omit,{text:q.text,image:q.image},weight)
      const candidates=matches.map(({id,text,image,score})=>({id,text,image,score}))
      const prompt={id:q.id,text:q.text,image:q.image,description:q.description,candidates}
      return {prompt,answer:present[i]?target:'new',key:q.key,omitted:omit}
    })
  })
}

function validChoice(item,choice) {
  return choice==='hold'||choice==='new'||item.prompt.candidates.some(t=>t.id===choice)
}

export function readRound(round,record) {
  if (record===undefined) return {revision:0,picks:[]}
  if (!Number.isSafeInteger(record?.revision)||record.revision<0||
      !Array.isArray(record.picks)||record.picks.length>round.length||
      record.picks.length>record.revision) throw new Error('invalid round')
  const picks=Array.from(record.picks)
  for (const [i,pick] of picks.entries()) {
    if (!validChoice(round[i],pick)) throw new Error('invalid saved choice')
  }
  return {revision:record.revision,picks}
}

export function advance(round,record,command) {
  const current=readRound(round,record)
  if (command.revision!==current.revision) return {conflict:true,state:current}
  if (current.revision===Number.MAX_SAFE_INTEGER) throw new Error('revision exhausted')
  const picks=current.picks.slice()
  const item=round[picks.length]
  switch(command.type) {
    case 'choose':
      if (!item||item.prompt.id!==command.report||!validChoice(item,command.choice))
        throw new Error('invalid choice for report')
      picks.push(command.choice)
      break
    case 'undo':
      if (!picks.length||!item) throw new Error('nothing to undo in an open round')
      picks.pop()
      break
    case 'clear':
      picks.length=0
      break
    default: throw new Error('unknown command')
  }
  return {conflict:false,state:{revision:current.revision+1,picks}}
}

// No outcome is returned until every report has a decision.
export function finish(round,record) {
  const {picks}=readRound(round,record)
  if (picks.length!==round.length) throw new Error('incomplete round')
  const counts=()=>({right:0,wrongLink:0,missed:0,held:0})
  const reviewer=counts(), first=counts()
  function score(stats,choice,answer) {
    if (choice==='hold') stats.held++
    else if (choice===answer) stats.right++
    else if (choice==='new') stats.missed++
    else stats.wrongLink++
  }
  const details=round.map(({prompt,answer,key},i)=>{
    const choice=picks[i],top=prompt.candidates[0].id
    score(reviewer,choice,answer)
    score(first,top,answer)
    return {id:prompt.id,choice,answer,key,top}
  })
  return {reviewer,first,details}
}
