import {reports,random} from './demo/fixtures.mjs'
import {pairBuilder} from './demo/screening.mjs'
import {comparePolicies,scoped} from './demo/scope.mjs'
import {capture,timeline,stressRows,scenarios} from './demo/capture-cases.mjs'
import {review} from './demo/capture.mjs'

export function stressStudy(encode,weight,{cutoff,adjusted}) {
  const build=pairBuilder(reports('archive'),encode,weight)
  const rows=stressRows(), result={}
  for (const field of Object.keys(rows[0].variants)) {
    const pairs=rows.map(({key,image,variants})=>build({key,image,text:variants[field]}))
    result[field]=comparePolicies(pairs,cutoff,adjusted)
  }
  return result
}

export const eventMix=Object.freeze([...Array(6).fill('observed'),'missing','expired','conflict','misreported'])

// Reuse the same 120 reports per condition. The mixed profile assigns
// 60% normal events and 10% each of four faults, independent of ranking.
export function captureStudy(encode,weight,cutoff) {
  const build=pairBuilder(reports('archive'),encode,weight)
  const rows=stressRows()
  const schedule=Array.from({length:rows.length},(_,i)=>eventMix[i%eventMix.length])
  const rngSeed=14397
  const rng=random(rngSeed)
  for (let i=schedule.length-1;i>0;i--) {
    const j=Math.floor(rng()*(i+1))
    ;[schedule[i],schedule[j]]=[schedule[j],schedule[i]]
  }
  function count(pairs,profile,mode) {
    let right=0,wrong=0,falseAlerts=0
    for (const [i,{id,present,absent,text}] of pairs.entries()) {
      const events=timeline(rows[i],profile==='mixed' ? schedule[i] : profile)
      const decision=list=>mode==='baseline' ? scoped(list,text,cutoff) :
        review(list,text,cutoff,events,capture,mode).id
      const choice=decision(present)
      if (choice===id) right++
      else if (choice!==null) wrong++
      if (decision(absent)!==null) falseAlerts++
    }
    return {right,wrong,deferred:pairs.length-right-wrong,falseAlerts}
  }
  const result={pairs:rows.length,cutoff,seed:rngSeed}
  for (const field of ['clean','incorrect']) {
    const pairs=rows.map(({key,image,variants})=>build({key,image,text:variants[field]}))
    const metrics={baseline:count(pairs,'observed','baseline')}
    for (const profile of [...scenarios,'mixed']) {
      metrics[profile]={require:count(pairs,profile,'require'),optional:count(pairs,profile,'optional')}
    }
    result[field]=metrics
  }
  return result
}
