import {rank} from './search.mjs'

// One known match per report. Keep the two methods coupled by ticket ID.
export function trials(cases,weight,precision) {
  if (!['native','rounded'].includes(precision)) throw new RangeError('unknown precision')
  function leaders(scores,w) {
    const list=rank(scores,w)
    const key=x=>precision==='native' ? x : Number(x.toFixed(2))
    if (!list.length || list.some(t=>!Number.isFinite(t.score))) throw new Error('invalid scores')
    return list.filter(t=>key(t.score)===key(list[0].score)).map(t=>t.id)
  }
  return cases.map(({id,key,scores})=>{
    const match=scores.filter(t=>t.text===key)
    if (match.length!==1) throw new Error('expected one known match')
    return {id,target:match[0].id,text:leaders(scores,0),hybrid:leaders(scores,weight)}
  })
}

export function replayOrder(rows,order) {
  const priority=new Map(order.map((id,i)=>[id,i]))
  if (priority.size!==order.length) throw new Error('duplicate priority')
  function first(ids) {
    if (!ids.length || ids.some(id=>!priority.has(id))) throw new Error('missing priority')
    return ids.reduce((a,b)=>priority.get(a)<priority.get(b)?a:b)
  }
  let text=0, hybrid=0
  const choices=rows.map(row=>{
    const left=first(row.text),right=first(row.hybrid)
    text+=Number(left===row.target)
    hybrid+=Number(right===row.target)
    return {id:row.id,target:row.target,text:left,hybrid:right}
  })
  return {text,hybrid,gap:hybrid-text,choices}
}

function add(map,gap,count,order) {
  const prior=map.get(gap)
  if (prior) prior.count+=count
  else map.set(gap,{gap,count,order})
}

// A tie contributes once, when its first member enters the prefix.
// Later decisions only need the subset still available, not the prefix order.
function localCounts({ids,terms}) {
  const members=[...ids]
  if (members.length>10) throw new RangeError('tie component exceeds 10 tickets')
  const bit=id=>1<<members.indexOf(id)
  const rules=terms.map(t=>({...t,mask:t.ids.reduce((m,id)=>m|bit(id),0)}))
  const memo=new Map([[0,new Map([[0,{gap:0,count:1n,order:[]}]])]])
  function solve(left) {
    if (memo.has(left)) return memo.get(left)
    const result=new Map()
    for (const id of members) {
      if (!(left&bit(id))) continue
      let delta=0
      for (const r of rules) {
        if (id===r.target && (left&r.mask)===r.mask) delta+=r.sign
      }
      for (const suffix of solve(left^bit(id)).values()) {
        add(result,delta+suffix.gap,suffix.count,[id,...suffix.order])
      }
    }
    memo.set(left,result)
    return result
  }
  return solve((1<<members.length)-1)
}

function factorial(n) {
  let result=1n
  for (let k=2;k<=n;k++) result*=BigInt(k)
  return result
}

export function distribution(archive,rows) {
  const ids=[...archive].sort((a,b)=>a-b)
  const known=new Set(ids)
  if (!rows.length || ids.length>30 || known.size!==ids.length ||
      ids.some(id=>!Number.isSafeInteger(id))) throw new Error('invalid study')
  let fixed=0, groups=[]
  for (const row of rows) {
    if (!known.has(row.target)) throw new Error('unknown match')
    for (const [side,sign] of [['text',-1],['hybrid',1]]) {
      const top=row[side]
      if (!top.length || new Set(top).size!==top.length ||
          top.some(id=>!known.has(id))) throw new Error('invalid leaders')
      if (!top.includes(row.target)) continue
      if (top.length===1) {fixed+=sign; continue}
      const next={ids:new Set(top),terms:[{ids:top,target:row.target,sign}]}
      groups=groups.filter(group=>{
        if (!top.some(id=>group.ids.has(id))) return true
        for (const id of group.ids) next.ids.add(id)
        next.terms.push(...group.terms)
        return false
      })
      groups.push(next)
    }
  }

  // Relative orders of disjoint components are independent under a uniform
  // permutation. Every combination has the same number of interleavings.
  let counts=new Map([[fixed,{gap:fixed,count:1n,order:[]}]])
  const total=factorial(ids.length)
  let multiplicity=total
  for (const group of groups) {
    const local=localCounts(group),next=new Map()
    multiplicity/=factorial(group.ids.size)
    for (const a of counts.values()) for (const b of local.values()) {
      add(next,a.gap+b.gap,a.count*b.count,[...a.order,...b.order])
    }
    counts=next
  }
  const bins=[...counts.values()].sort((a,b)=>a.gap-b.gap)
  for (const bin of bins) {
    bin.count*=multiplicity
    bin.order.push(...ids.filter(id=>!bin.order.includes(id)))
  }
  const actual=replayOrder(rows,ids)
  const mean=Number(bins.reduce((s,b)=>s+BigInt(b.gap)*b.count,0n))/Number(total)
  return {actual,mean,total,bins}
}
