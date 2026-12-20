// The decision boundary only sees two scores. Labels are for offline scoring.
import {index,rank} from './search.mjs'
import {reports} from './fixtures.mjs'

const valid = x => Number.isFinite(x) && x>=0 && x<=1
const micros = x => Math.round(x*1e6)
const defer = Object.freeze({defer:true})

export function suggest(top,second,policy) {
  if (!policy || policy.defer || !valid(top) || !valid(second)) return false
  const first=micros(top), next=micros(second)
  if (!valid(policy.score) || first<=next) return false
  if (policy.strict) return first>micros(policy.score)
  return valid(policy.gap) && first>=micros(policy.score) && first-next>=micros(policy.gap)
}

function tally(rows,policy) {
  let hit=0, wrong=0, absent=0, absentTotal=0
  for (const row of rows) {
    if (row.outcome==='absent') absentTotal++
    if (policy && !suggest(row.top,row.second,policy)) continue
    if (row.outcome==='hit') hit++
    else if (row.outcome==='wrong') wrong++
    else absent++
  }
  const suggested=hit+wrong+absent
  return {hit,wrong,absent,presentTotal:rows.length-absentTotal,absentTotal,
    suggested,deferred:rows.length-suggested,
    precision:suggested ? Number((hit/suggested).toFixed(5)) : null}
}

function validate(rows) {
  for (const row of rows) {
    if (!valid(row?.top) || !valid(row.second) || row.top<row.second ||
        !['hit','wrong','absent'].includes(row.outcome)) throw new RangeError('invalid trial')
  }
  if (!rows.some(r=>r.outcome==='absent') || !rows.some(r=>r.outcome!=='absent'))
    throw new RangeError('expected both present and absent trials')
}

export function summarize(rows,policy) {
  validate(rows)
  return tally(rows,policy)
}

// Evaluate each grid point once, even when comparing several validation budgets.
// Descending gap and score settle ties after hits, absent suggestions and wrong IDs.
export function tune(validation,budgets) {
  validate(validation)
  if (!budgets.length || !budgets.every(n=>Number.isInteger(n) && n>=0 && n<=100))
    throw new RangeError('expected percentages from 0 to 100')
  const best=budgets.map(percent=>({percent,policy:defer,counts:tally(validation,defer)}))
  for (let g=50;g>=0;g--) {
    for (let s=20;s>=0;s--) {
      const policy={score:s/20,gap:g/100}
      const c=tally(validation,policy)
      if (!c.hit) continue
      for (const entry of best) {
        if (100*c.absent>entry.percent*c.absentTotal) continue
        const b=entry.counts
        if (c.hit>b.hit || (c.hit===b.hit && (c.absent<b.absent ||
            (c.absent===b.absent && c.wrong<b.wrong)))) {
          entry.policy=policy
          entry.counts=c
        }
      }
    }
  }
  return best
}

// A rotation for each repeat balances the number of times each ID is removed.
// Both trials have the same query and exactly 29 candidates.
export function omissionPlan(archive,queries) {
  const tickets=archive.toSorted((a,b)=>a.id-b.id)
  const groups=new Map(tickets.map(t=>[t.text,[]]))
  if (tickets.length!==30 || groups.size!==30 || new Set(tickets.map(t=>t.id)).size!==30)
    throw new Error('expected 30 unique tickets')
  if (new Set(queries.map(q=>q.id)).size!==queries.length) throw new Error('duplicate query')
  for (const q of queries) {
    if (!groups.has(q.key)) throw new Error('unknown target')
    groups.get(q.key).push(q.id)
  }
  const plan=new Map()
  tickets.forEach((target,i)=>{
    const ids=groups.get(target.text).sort((a,b)=>a-b)
    if (ids.length!==6) throw new Error('expected six queries for each target')
    ids.forEach((id,j)=>plan.set(id,{target:target.id,decoy:tickets[(i+j+1)%tickets.length].id}))
  })
  return plan
}

export function trialIndex(archive,encode) {
  const cache=new Map()
  return (omit,{text,image},weight)=>{
    if (!cache.has(omit)) {
      const kept=archive.filter(t=>t.id!==omit)
      if (kept.length!==archive.length-1) throw new Error('expected one excluded ticket')
      cache.set(omit,index(kept,encode))
    }
    return rank(cache.get(omit)({text,image}),weight)
  }
}

export function pairedTrials(archive,queries,search,weight) {
  const plan=omissionPlan(archive,queries)
  return queries.map(query=>{
    const {target,decoy}=plan.get(query.id)
    const trial=omit=>{
      const matches=search(omit,{text:query.text,image:query.image},weight)
      const [first,runner]=matches
      if (matches.length!==29 || matches.some(m=>m.id===omit)) throw new Error('bad archive')
      const outcome=omit===target ? 'absent' : first.id===target ? 'hit' : 'wrong'
      return {omit,id:first.id,title:first.text,top:first.score,second:runner.score,outcome}
    }
    return {queryId:query.id,text:query.text,target,present:trial(decoy),absent:trial(target)}
  })
}

const flatten = pairs => pairs.flatMap(p=>[p.present,p.absent])

// The first score above the allowed count is a strict boundary.
// Requiring a unique first result can only reduce the number of suggestions.
export function scoreOnly(validation,percent) {
  validate(validation)
  if (!Number.isInteger(percent) || percent<0 || percent>=100) throw new RangeError('invalid budget')
  const values=validation.filter(r=>r.outcome==='absent').map(r=>micros(r.top)).sort((a,b)=>b-a)
  const score=values[Math.floor(values.length*percent/100)]/1e6
  return {score,strict:true}
}

export function audit(encode,weight) {
  const archive=reports('archive')
  const search=trialIndex(archive,encode)
  const validation=flatten(pairedTrials(archive,reports('validation'),search,weight))
  const selected=tune(validation,[0,5,10,20]).map(entry=>{
    const policy=scoreOnly(validation,entry.percent)
    return {...entry,baseline:{policy,validation:summarize(validation,policy)}}
  })
  const pairs=pairedTrials(archive,reports('test'),search,weight)
  const test=flatten(pairs)
  const settings=selected.map(({percent,policy,counts,baseline})=>({
    percent,
    scoreOnly:{...baseline,test:summarize(test,baseline.policy)},
    withGap:{policy,validation:counts,test:summarize(test,policy)}
  }))
  return {pairs,report:{weight,always:summarize(test,null),settings}}
}
