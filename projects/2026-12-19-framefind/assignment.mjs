import {rank} from './demo/search.mjs'
import {scoped} from './demo/scope.mjs'
import {review} from './demo/capture.mjs'
import {stressRows,timeline,capture,scenarios} from './demo/capture-cases.mjs'
import {eventMix} from './stress.mjs'

function choose(n,k) {
  if (k<0 || k>n) return 0n
  let count=1n
  for (let i=1;i<=Math.min(k,n-k);i++) count=count*BigInt(n-i+1)/BigInt(i)
  return count
}

// Count assignments with exactly k eligible reports in the chosen slots.
// Keep cumulative weights integral, including at a percentile boundary.
export function distribution(n,eligible,slots) {
  if (![n,eligible,slots].every(Number.isSafeInteger) || n<1 || n>500 ||
      eligible<0 || eligible>n || slots<0 || slots>n) throw new RangeError('invalid counts')
  const total=choose(n,slots)
  const first=Math.max(0,slots+eligible-n), last=Math.min(slots,eligible)
  const weights=[]
  for (let k=first;k<=last;k++) weights.push(choose(eligible,k)*choose(n-eligible,slots-k))
  function quantile(percent) {
    let cumulative=0n
    for (const [i,w] of weights.entries()) {
      cumulative+=w
      if (100n*cumulative>=BigInt(percent)*total) return first+i
    }
    throw new Error('incomplete distribution')
  }
  return {total,weights,first,last,mean:eligible*slots/n,low:quantile(5),high:quantile(95)}
}

// Check the assumptions on the actual ranked lists before using the formula.
// Each eligible report must react identically to a given event condition.
export function assignmentStudy(search,weight,cutoff,metrics) {
  const rows=stressRows()
  const signatures=new Map()
  const groups=['clean','incorrect']
  const modes=['require','optional']
  let eligible=0
  for (const row of rows) {
    const decisions=groups.map(group=>{
      const text=row.variants[group]
      const list=rank(search({text,image:row.image}),weight)
      const id=scoped(list,text,cutoff)
      if (id!==null && (list[0].text===row.key)!==(group==='clean')) {
        throw new Error('label conditions no longer separate correct and incorrect winners')
      }
      return {list,text,id}
    })
    const [clean,incorrect]=decisions
    if ((clean.id===null)!==(incorrect.id===null)) throw new Error('unpaired eligibility')
    if (clean.id!==null) eligible++
    for (const name of scenarios) {
      const events=timeline(row,name)
      const flags=decisions.flatMap(({list,text,id})=>modes.map(mode=>{
        const decision=review(list,text,cutoff,events,capture,mode).id
        if (decision!==null && decision!==id) throw new Error('unexpected new candidate')
        return Number(decision!==null)
      }))
      if (clean.id===null) continue
      const [a,b,c,d]=flags
      if (a>b || c>d || b-a!==d-c) throw new Error('fallback effect is no longer paired')
      const prior=signatures.get(name)
      if (prior && prior.join()!==flags.join()) throw new Error('outcome varies within event type')
      signatures.set(name,flags)
    }
  }
  if (!eligible || rows.length%eventMix.length!==0) throw new Error('unsupported event mix')
  const slots=[0,0,0,0]
  for (const name of eventMix) {
    signatures.get(name).forEach((v,i)=>{slots[i]+=v*rows.length/eventMix.length})
  }
  const clean=metrics.clean.mixed, bad=metrics.incorrect.mixed
  const observed=[clean.require.right,clean.optional.right,bad.require.wrong,bad.optional.wrong]
  observed.push(observed[1]-observed[0])
  if (observed[4]!==observed[3]-observed[2]) throw new Error('unpaired replay')
  slots.push(slots[1]-slots[0])
  const labels=['Correct · require','Correct · fallback','Wrong · require','Wrong · fallback','Extra from fallback']
  const results=slots.map((size,i)=>{
    const {mean,low,high,first,last}=distribution(rows.length,eligible,size)
    return {label:labels[i],slots:size,observed:observed[i],mean,low,high,first,last}
  })
  return {n:rows.length,eligible,results}
}
