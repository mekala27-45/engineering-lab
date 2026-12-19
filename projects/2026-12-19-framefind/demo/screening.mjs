import {reports} from './fixtures.mjs'
import {index,rank} from './search.mjs'

// Scores are compared at six decimal places. Never split a tie by ticket ID.
function scoreOf(list) {
  const best=list[0]?.score
  if (!Number.isFinite(best)) return 0
  return Math.round(best*1e6)/1e6
}
export function suggest(list,cutoff) {
  if (!Number.isFinite(cutoff) || cutoff<0 || cutoff>1) throw new RangeError('invalid cutoff')
  const score=scoreOf(list)
  if (score<=cutoff || score<=scoreOf(list.slice(1))) return null
  return list[0].id
}

export function fitCutoff(absent,budget) {
  if (!Number.isInteger(budget) || budget<0 || budget>=absent.length) {
    throw new RangeError('expected a count smaller than the validation set')
  }
  // Strictly greater than the (budget + 1)th score leaves at most budget matches.
  return absent.map(scoreOf).sort((a,b)=>b-a)[budget]
}

export function pairBuilder(archive,encode,weight) {
  const full=index(archive,encode)
  const without=new Map()
  return ({text,image,key})=>{
    const targets=archive.filter(d=>d.text===key)
    if (targets.length!==1) throw new Error('expected exactly one target')
    const id=targets[0].id
    if (!without.has(id)) {
      // Recompute vocabulary and IDF on the smaller archive before scoring.
      without.set(id,index(archive.filter(d=>d.id!==id),encode))
    }
    const query={text,image}
    return {id,text,present:rank(full(query),weight),absent:rank(without.get(id)(query),weight)}
  }
}
export function measure(pairs,decide) {
  let right=0, wrong=0, falseAlerts=0
  for (const {id,text,present,absent} of pairs) {
    const chosen=decide(present,text)
    if (chosen===id) right++
    else if (chosen!==null) wrong++
    if (decide(absent,text)!==null) falseAlerts++
  }
  return {pairs:pairs.length,right,wrong,deferred:pairs.length-right-wrong,falseAlerts}
}

export function screening(encode,weight) {
  const pair=pairBuilder(reports('archive'),encode,weight)
  const validation=reports('validation').map(pair)
  const budget=Math.floor(validation.length*0.05)
  const cutoff=fitCutoff(validation.map(v=>v.absent),budget)
  const decide=list=>suggest(list,cutoff)
  const test=reports('test').map(pair)
  const summary={weight,budget,cutoff,validation:measure(validation,decide),
    always:measure(test,list=>list[0]?.id ?? null),screened:measure(test,decide)}
  return {summary,test,validation}
}
