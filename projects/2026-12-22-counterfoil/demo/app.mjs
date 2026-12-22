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
const key=()=> 'counterfoil:v1:'+mode
const decision=r=>log.findLast(x=>x.item===r.key)??{action:'open',version:0}
const flagged=r=>r.reason!=='Matched'
function lock(value){
  busy=value
  for(const id of ['scenario','all','export','query','accept','open'])el(id).disabled=value
}
function draw(){
  const t=report.totals
  el('invoice').textContent=report.invoice.toUpperCase()
  for(const k of ['expected','billed','net']) el(k).textContent=money(t[k])
  el('finding').textContent=t.exceptions?t.exceptions+' exceptions · '+money(t.over)+' above and '+money(t.under)+' below expected.':'All groups match usage and contract rates.'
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
  el('actions').hidden=!flagged(r)
  for(const k of Object.keys(labels)) el(k).disabled=busy||decision(r).action===k
  el('status').textContent=labels[decision(r).action]+' · revision '+decision(r).version
}
async function load(){
  lock(true);mode=el('scenario').value;report=audit(sample(mode));current=null
  el('all').checked=!report.totals.exceptions
  el('all').disabled=true
  log=[]
  try{
    if(api){
      const response=await fetch('./review/'+mode)
      if(!response.ok)throw Error()
      log=await response.json()
    }else log=JSON.parse(localStorage.getItem(key())||'[]')
    if(!Array.isArray(log)||log.some(d=>!d||!Object.hasOwn(labels,d.action)||!Number.isSafeInteger(d.version)||!report.rows.some(r=>flagged(r)&&r.key===d.item)))throw Error()
    el('storage').textContent=api?'SQLite review history · loopback':'Saved in this browser · synthetic data only'
    lock(false)
  }catch{
    log=[];el('storage').textContent='History unavailable. Review is read-only. Reload to retry.'
    el('scenario').disabled=false
  }
  el('all').disabled=!report.totals.exceptions
  draw()
}
async function decide(action){
  if(busy)return
  const item=current.key,version=decision(current).version
  lock(true)
  let message=''
  try{
    if(api){
      const response=await fetch('./review/'+mode,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({item,action,version})})
      if(response.status===409){await load();el('storage').textContent='A newer review exists. History refreshed.';return}
      if(!response.ok)throw Error()
      log=await response.json()
    }else{
      if((localStorage.getItem(key())||'[]')!==JSON.stringify(log)){await load();el('storage').textContent='History refreshed. Check the current decision.';return}
      const next=[...log,{item,action,version:version+1}]
      localStorage.setItem(key(),JSON.stringify(next));log=next
    }
  }catch{message='Save unconfirmed. Reload before retrying.'}
  lock(false);el('all').disabled=!report.totals.exceptions;draw()
  if(message)el('status').textContent=message
}
for(const a of Object.keys(labels))el(a).onclick=()=>decide(a)
el('all').onchange=draw
el('scenario').onchange=load
el('back').onclick=()=>el('items').querySelector('[aria-pressed=true]').focus()
el('export').onclick=()=>{
  const a=make('a','')
  a.href=URL.createObjectURL(new Blob([JSON.stringify({report,history:log},null,2)],{type:'application/json'}))
  a.download=report.invoice+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
await load()
try{
  const r=await (await fetch('./results.json')).json()
  el('result').textContent='Total check: '+r.baseline+'/'+r.altered+' altered bills detected. Line audit: '+r.flagged+'/'+r.altered+'. False alarms: '+r.falseAlerts+'/'+r.clean+' clean controls. Java verified '+num(r.decimalComparisons)+' prices.'
}catch{el('result').textContent='Benchmark unavailable.'}
