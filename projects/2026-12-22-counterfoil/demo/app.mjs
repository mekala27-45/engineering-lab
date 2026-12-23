import {parseDocument} from './json.mjs'
import {browserReview,replay,InvalidHistory} from './reviews.mjs'
import {audit} from './engine.mjs'
import {sample} from './samples.mjs'
const el=id=>document.getElementById(id)
const money=n=>(n<0?'−':'')+'$'+(Math.abs(n)/100).toFixed(2)
const signed=n=>(n>0?'+':'')+money(n)
const num=n=>n.toLocaleString('en-US')
const labels={query:'Flagged',accept:'Accepted',open:'Open'}
const title=r=>r.team+' · '+r.model+' / '+r.meter
const make=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;return n}
const api=location.hostname==='127.0.0.1'&&!!document.querySelector('meta[name=storage][content=sqlite]')
let report,mode,current,log=[],busy=false
const decision=r=>log.findLast(x=>x.item===r.key)??{action:'open',version:0}
const flagged=r=>r.reason!=='Matched'
function lock(value){
  busy=value
  for(const id of ['scenario','all','refresh','export','query','accept','open'])el(id).disabled=value
}
function draw(){
  const t=report.totals
  el('invoice').textContent=report.invoice.toUpperCase()
  for(const k of ['expected','billed','net']) el(k).textContent=money(t[k])
  el('finding').textContent=t.exceptions?t.exceptions+' exceptions · '+money(t.over)+' above and '+money(t.under)+' below expected.':'All groups match usage and contract rates.'
  const split = report.rows.find(r=>r.reason==='Allocation')
  if(split) el('finding').textContent='All group totals balance. Check the rounding split on '+split.team+' / '+split.meter+'.'
  el('counts').textContent=report.rows.length+' groups · '+report.duplicates+' replay ignored · '+report.superseded+' prior revisions · '+report.voids+' void'
  const rows=report.rows.filter(r=>el('all').checked||flagged(r))
  if(!rows.includes(current))current=rows[0]
  el('items').replaceChildren()
  for(const row of rows){
    const btn=make('button','')
    btn.className='line'
    btn.setAttribute('aria-pressed',String(current===row))
    const info=make('span',row.team+' / '+row.meter)
    info.append(make('em',row.model+' · '+(row.period?'16–31':'01–15')+' Dec · '+(flagged(row)?labels[decision(row).action]:'Matched')))
    btn.append(info,make('span',money(row.expected)),make('span',money(row.billed)),make('span',signed(row.delta)))
    btn.onclick=()=>{
      if(busy&&el('scenario').disabled)return
      current=row;draw()
      if(matchMedia('(max-width:860px)').matches)el('selection').focus()
      else el('items').querySelector('[aria-pressed=true]').focus({preventScroll:true})
    }
    el('items').append(btn)
  }
  el('progress').textContent=report.rows.filter(r=>flagged(r)&&decision(r).action!=='open').length+' of '+t.exceptions+' exceptions reviewed'
  el('history').replaceChildren(...log.map(d=>make('li',d.item+' · '+labels[d.action]+' · revision '+d.version)))
  inspect()
}
function inspect(){
  const r=current,s=el('sources')
  s.replaceChildren()
  el('tag').textContent=r.reason.toUpperCase()
  el('selection').textContent=title(r)
  el('period').textContent=(r.period?'16–31':'01–15')+' December · '+money(r.rate)+' per million tokens'
  function pair(name,v){
    const d=make('div','');d.className='pair';d.append(make('span',name),make('b',v));s.append(d)
  }
  s.append(make('h3','Metered usage'))
  for(const e of r.events)pair(e.id+' v'+e.rev+' · Dec '+e.day.slice(-2),num(e.tokens)+' tokens')
  pair(num(r.expectedTokens)+' × '+money(r.rate)+' / 1M',money(r.expected))
  s.append(make('h3','Invoice detail'))
  for(const l of r.lines)pair(l.id+' · '+num(l.tokens)+' tokens',money(l.cents))
  if(!r.lines.length)s.append(make('p','No matching charge.'))
  pair('Token difference',num(r.billedTokens-r.expectedTokens))
  pair('Quantity effect',signed(r.volume))
  pair('Price and rounding effect',signed(r.pricing))
  if(r.allocation){
    const {extraCents,moved,parts}=r.allocation
    s.append(make('h3','Where the rounding cents belong'))
    s.append(make('p','Start with whole cents. Give the '+extraCents+' remaining cents to the lines with the largest fractions. Ties can go either way.'))
    for(const p of parts){
      const fraction=(p.remainder/1e6).toFixed(6).replace(/0+$/,'').replace(/\.$/,'')
      pair(p.id+' · '+fraction+'¢ remainder',money(p.cents)+' → '+money(p.target))
    }
    s.append(make('p',moved ? 'Minimum to move between lines: '+money(moved)+'. The invoice total stays the same.' : 'This split follows the contract.'))
  }
  el('actions').hidden=!flagged(r)
  for(const k of Object.keys(labels)) el(k).disabled=busy||decision(r).action===k
  el('status').textContent=labels[decision(r).action]+' · revision '+decision(r).version
}
function readOnly(error,message){
  if(error instanceof InvalidHistory){
    message='Invalid review history. This invoice is read-only. Check the saved decisions before refreshing.'
  }
  lock(true)
  el('storage').textContent=message
  el('scenario').disabled=false
  el('refresh').disabled=false
  el('all').disabled=!report.totals.exceptions
  draw()
}
async function readHistory(){
  if(!api)return (await browserReview(mode,report)).history
  const response=await fetch('./review/'+mode)
  return checkedHistory(response)
}
async function checkedHistory(response){
  if(!response.ok){
    if(response.status===503 && (await response.json()).error==='invalid review history'){
      throw new InvalidHistory()
    }
    throw Error()
  }
  const history=parseDocument(await response.text())
  replay(report,history)
  return history
}
async function load(keepSelection=false){
  const selected=keepSelection?current?.key:null
  lock(true);mode=el('scenario').value;report=audit(sample(mode))
  current=report.rows.find(r=>r.key===selected)
  if(!keepSelection)el('all').checked=!report.totals.exceptions
  log=[]
  try{
    log=await readHistory()
    el('storage').textContent=api?'SQLite review history · loopback':'Saved in this browser · synthetic data only'
    lock(false)
  }catch(error){
    readOnly(error,'History unavailable. Review is read-only. Refresh history to retry.')
    return false
  }
  el('all').disabled=!report.totals.exceptions
  draw()
  return true
}
async function decide(action){
  if(busy)return
  const change={item:current.key,version:decision(current).version,action}
  lock(true)
  const conflict='A newer review exists. History refreshed. Check the decision before retrying.'
  try{
    if(api){
      const response=await fetch('./review/'+mode,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)})
      if(response.status===409){
        if(await load(true))el('storage').textContent=conflict
        return
      }
      log=await checkedHistory(response)
      el('storage').textContent='Saved to SQLite · loopback'
    }else{
      const result=await browserReview(mode,report,change)
      log=result.history
      el('storage').textContent=result.conflict?conflict:'Saved in this browser · synthetic data only'
    }
  }catch(error){
    readOnly(error,'Save unconfirmed. Last known history shown. Refresh history before continuing.')
    return
  }
  lock(false);el('all').disabled=!report.totals.exceptions;draw()
}
for(const a of Object.keys(labels))el(a).onclick=()=>decide(a)
el('all').onchange=draw
el('scenario').onchange=()=>load()
el('refresh').onclick=()=>load(true)
el('back').onclick=()=>el('items').querySelector('[aria-pressed=true]').focus()
el('export').onclick=async()=>{
  if(busy)return
  lock(true)
  let snapshot
  try{
    snapshot=await readHistory()
  }catch(error){
    readOnly(error,'Export stopped. Could not verify saved decisions. Refresh history to retry.')
    return
  }
  const changed=log.length!==snapshot.length||snapshot.some((entry,i)=>
    entry.item!==log[i].item||entry.action!==log[i].action||entry.version!==log[i].version)
  log=snapshot
  lock(false)
  el('all').disabled=!report.totals.exceptions
  if(changed){
    draw()
    el('history').closest('details').open=true
    el('storage').textContent='History changed. Check the updated decisions and export again.'
    el('export').focus()
    return
  }
  inspect()
  const a=make('a','')
  a.href=URL.createObjectURL(new Blob([JSON.stringify({report,history:snapshot},null,2)],{type:'application/json'}))
  a.download=report.invoice+'.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  el('storage').textContent='Export snapshot · '+snapshot.length+' saved decisions · synthetic data only'
}
await load()
try{
  const a=await (await fetch('./allocation.json')).json()
  el('splitResult').textContent='Across '+num(a.groups)+' synthetic three-line groups, the group check flagged '+a.groupFlags+
    ' invalid splits. The allocation check caught '+num(a.detected)+' of '+num(a.invalid)+
    '. It flagged '+a.falseAlerts+' of '+num(a.valid)+' valid splits. Rounding each line separately would flag '+
    a.lineRoundingFalseAlerts+' valid splits.'
}catch{el('splitResult').textContent='Split results unavailable.'}
try{
  const r=await (await fetch('./results.json')).json()
  el('result').textContent='Total check: '+r.baseline+'/'+r.altered+' altered bills detected. Line audit: '+r.flagged+'/'+r.altered+'. False alarms: '+r.falseAlerts+'/'+r.clean+' clean controls. Java verified '+num(r.decimalComparisons)+' prices.'
}catch{el('result').textContent='Benchmark unavailable.'}
