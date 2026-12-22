// Synthetic contract. Each rate is USD cents per million tokens.
export const meters = ['input','cache','output']
export const sheets = [
  {from:'2026-12-01', until:'2026-12-16', swift:[200,50,800], deep:[400,100,1600]},
  {from:'2026-12-16', until:'2027-01-01', swift:[160,40,640], deep:[320,80,1280]}
]
const fail = message => { throw new Error(message) }
function shape(obj,fields) {
  if(!obj || typeof obj!=='object' || Array.isArray(obj) ||
     Object.keys(obj).sort().join('|')!==fields.split(' ').sort().join('|'))
    fail('Unexpected or missing field')
}
function code(value) {
  if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(value)) fail('Invalid identifier')
}
function count(n) {
  if(!Number.isSafeInteger(n)||n<0||n>1e9) fail('Invalid count')
}
export function period(day) {
  if(typeof day!=='string'||!/^2026-12-(0[1-9]|[12][0-9]|3[01])$/.test(day))
    fail('Date outside December 2026')
  return day<sheets[1].from ? 0 : 1
}
export function roundCents(value) {
  return Number((value+500000n)/1000000n)
}
function unique(rows,kind) {
  const seen=new Map()
  if(!Array.isArray(rows)||rows.length>100000) fail('Invalid or oversized source')
  for(const r of rows) {
    const usage=kind==='usage'
    shape(r,usage?'id rev day team model input cached output void':'id period team model meter tokens cents')
    code(r.id); code(r.team)
    if(!['swift','deep'].includes(r.model)) fail('Unknown model')
    if(usage) {
      period(r.day)
      for(const n of [r.input,r.cached,r.output,r.rev]) count(n)
      if(r.rev<1||r.cached>r.input||typeof r.void!=='boolean') fail('Invalid usage version')
    } else {
      count(r.tokens); count(r.cents)
      if(!meters.includes(r.meter)||![0,1].includes(r.period)) fail('Invalid invoice dimension')
    }
    const key=usage?r.id+':'+r.rev:r.id
    const prior=seen.get(key)
    if(prior&&Object.keys(r).some(k=>r[k]!==prior[k])) fail('Conflicting '+kind+' identity '+key)
    seen.set(key,r)
  }
  return [...seen.values()]
}
export function audit(doc) {
  shape(doc,'invoice currency usage lines')
  code(doc.invoice)
  if(doc.currency!=='USD') fail('Expected USD')
  const versions=unique(doc.usage,'usage'), lines=unique(doc.lines,'line')
  const latest=new Map(), groups=new Map()
  for(const r of versions) if((latest.get(r.id)?.rev??0)<r.rev) latest.set(r.id,r)
  function group(r,p,meter) {
    const key=[r.team,r.model,p,meter].join('/')
    if(!groups.has(key)) groups.set(key,{key,team:r.team,model:r.model,period:p,meter,
      rate:sheets[p][r.model][meters.indexOf(meter)],expectedTokens:0,billedTokens:0,
      billed:0,events:[],lines:[]})
    return groups.get(key)
  }
  for(const r of latest.values()) {
    if(r.void) continue
    const values=[r.input-r.cached,r.cached,r.output]
    values.forEach((n,i)=>{
      if(!n) return
      const row=group(r,period(r.day),meters[i])
      row.expectedTokens+=n
      row.events.push({id:r.id,rev:r.rev,day:r.day,tokens:n})
    })
  }
  for(const line of lines) {
    const row=group(line,line.period,line.meter)
    row.billedTokens+=line.tokens
    row.billed+=line.cents
    row.lines.push(line)
  }
  const rows=[...groups.values()].sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0)
  const totals={expected:0,billed:0,over:0,under:0,exceptions:0}
  for(const row of rows) {
    const price=n=>roundCents(BigInt(n)*BigInt(row.rate))
    row.expected=price(row.expectedTokens)
    row.delta=row.billed-row.expected
    row.volume=price(row.billedTokens)-row.expected
    row.pricing=row.delta-row.volume
    row.reason=!row.lines.length?'Missing line':!row.events.length?'Unbacked line':
      row.expectedTokens!==row.billedTokens?(row.pricing?'Quantity + price':'Quantity'):
      row.delta?'Price':'Matched'
    totals.expected+=row.expected; totals.billed+=row.billed
    totals.over+=Math.max(row.delta,0); totals.under+=Math.max(-row.delta,0)
    totals.exceptions+=Number(row.reason!=='Matched')
  }
  totals.net=totals.billed-totals.expected
  return {invoice:doc.invoice,rows,totals,duplicates:doc.usage.length-versions.length+doc.lines.length-lines.length,
    superseded:versions.length-latest.size,voids:[...latest.values()].filter(r=>r.void).length}
}
