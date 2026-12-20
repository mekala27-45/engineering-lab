import {hour} from './fixture.mjs'

const hours = 72
const namePattern = /^[a-z][a-z0-9-]{0,39}$/
const version = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
export function check(ok,why) {
  if (!ok) throw new Error(why)
}
export function time(s) {
  check(typeof s==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString()===s.slice(0,-1)+'.000Z','invalid UTC instant')
  return Date.parse(s)
}
function unique(list,limit,key=x=>x,min=1) {
  check(Array.isArray(list)&&list.length>=min&&list.length<=limit,'invalid list size')
  check(new Set(list.map(key)).size===list.length,'duplicate key')
}
const edge = (name,from,to)=>JSON.stringify([name,from,to])

// A breadth-first walk per service keeps one shortest witness per root.
// Cycles and multiple paths from a service must not inflate exposure.
export function compile({graph,services,fixes}) {
  unique(graph,500,x=>x.name)
  unique(services,32)
  unique(fixes,1000,f=>edge(f.name,f.from,f.to),0)
  const nodes=new Map(graph.map(n=>[n.name,n]))
  const paths=new Map(graph.map(n=>[n.name,[]]))
  for (const n of graph) {
    check(typeof n.name==='string'&&namePattern.test(n.name)&&typeof n.version==='string'&&version.test(n.version),'invalid component')
    unique(n.deps,64,x=>x,0)
    check(n.deps.every(d=>nodes.has(d)),'dangling dependency')
  }
  for (const root of [...services].sort()) {
    check(nodes.has(root),'unknown service')
    const queue=[[root]], seen=new Set([root])
    for (const path of queue) {
      const last=path.at(-1)
      paths.get(last).push(path)
      for (const child of [...nodes.get(last).deps].sort()) {
        if (!seen.has(child)) {
          seen.add(child)
          queue.push([...path,child])
        }
      }
    }
  }
  const approved=new Set()
  for (const f of fixes) {
    check(nodes.has(f.name)&&nodes.get(f.name).version===f.from&&typeof f.to==='string'&&
      version.test(f.to)&&f.from!==f.to,'invalid fix evidence')
    approved.add(edge(f.name,f.from,f.to))
  }
  return {nodes,paths,approved}
}

export function classify(context,batch,now) {
  const clock=time(now)
  check(typeof batch.id==='string'&&/^[A-Z][A-Z0-9-]{1,20}$/.test(batch.id)&&
    typeof batch.author==='string'&&namePattern.test(batch.author),'invalid batch')
  unique(batch.changes,20,c=>c.name)
  const items=batch.changes.map(c=>{
    const from=context.nodes.get(c.name)?.version
    check(from&&typeof c.to==='string'&&version.test(c.to)&&c.to!==from,'invalid update')
    check(['verified','missing','revoked'].includes(c.proof),'invalid proof')
    const paths=context.paths.get(c.name)
    const fix=context.approved.has(edge(c.name,from,c.to))
    const age=c.released===null?null:(clock-time(c.released))/hour
    const blocks=[]
    if (c.proof!=='verified') blocks.push('Source evidence '+c.proof)
    if (age===null) blocks.push('Missing registry time')
    else if (age<0) blocks.push('Future registry time')
    return {...c,from,paths,fix,age,blocks,urgent:fix&&paths.length>0}
  })
  const impact=new Set(items.flatMap(i=>i.paths.map(p=>p[0]))).size
  const issues=items.flatMap(i=>i.blocks.map(b=>i.name+' · '+b))
  const mixed=items.some(i=>i.urgent)&&items.some(i=>!i.urgent)
  const wait=Math.max(0,...items.map(i=>hours-(i.age??0)))
  let lane,reason
  if (issues.length) { lane='Blocked'; reason=issues.join(', ') }
  else if (mixed) { lane='Split'; reason='Separate the runtime fix from unrelated changes.' }
  else if (items.every(i=>i.urgent)) {
    lane='Urgent'
    reason='Every change is an exact fix on a runtime path. Two independent reviews required.'
  } else if (wait>0) {
    lane='Cooling'
    reason='The youngest release needs '+Number(wait.toFixed(3))+' more hours.'
  } else { lane='Routine'; reason='All releases have reached 72 hours. One maintainer required.' }
  return {id:batch.id,author:batch.author,items,impact,lane,reason}
}
export function queue(input,now) {
  const context=compile(input)
  unique(input.batches,2000,b=>b.id)
  const lane=['Urgent','Routine','Cooling','Split','Blocked']
  return input.batches.map(b=>classify(context,b,now)).sort((a,b)=>
    lane.indexOf(a.lane)-lane.indexOf(b.lane)||b.impact-a.impact||
    (a.id<b.id?-1:1))
}
