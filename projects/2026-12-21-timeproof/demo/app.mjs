import {select,policies,fields,probability,timing} from './engine.mjs'
const get=id=>document.getElementById(id)
const titles={latest:'Latest snapshot',event:'Event time only',available:'Available at cutoff'}
const short={latest:'Latest',event:'Event time',available:'Available'}
const pct=x=>(100*x).toFixed(1)+'%'
function el(tag,cls,text) {
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text!==undefined)node.textContent=text
  return node
}
const hour=n=>(n>=0?'+':'−')+Math.abs(n)+'h'
const ticks=[-16,-8,0,10]
const pos=n=>Math.max(0,Math.min(100,(n-ticks[0])/(ticks.at(-1)-ticks[0])*100))+'%'
function tick(n,label) {
  const mark=el('span','tick',label)
  mark.style.left=pos(n)
  return mark
}
document.querySelector('.axis').replaceChildren(...ticks.map(n=>tick(n,n===0?'0h':hour(n))))
let selected=null
let data
function render() {
  const c=data.cases.find(c=>c.asset===get('asset').value)
  const delta=Number(get('cutoff').value), cut=c.decision+delta
  get('offset').textContent='t '+hour(delta)
  get('status').textContent=c.asset+' · Original six-hour outcome: '+(c.label?'Failure':'No failure')+
    ' · '+(delta===0?'At the original decision':'Cutoff shifted '+hour(delta))
  const rows=data.readings.filter(r=>r.asset===c.asset)
  const visible=select(rows,c.asset,cut,'available',data.report.ttl)
  if(!rows.some(r=>r.id===selected))selected=rows[0].id
  const fragment=document.createDocumentFragment()
  for(const f of fields) {
    fragment.append(el('p','group-title',f))
    for(const r of rows.filter(r=>r.feature===f)){
      const btn=el('button','track')
      btn.type='button'
      btn.dataset.id=r.id
      btn.dataset.known=String(r.recorded<=cut)
      btn.setAttribute('aria-pressed',String(selected===r.id))
      const a=r.measured-c.decision,b=r.recorded-c.decision
      const v=r.value===null?'Retracted':String(r.value)
      const head=el('span','track-label')
      head.append(el('span','',r.id.split('-').at(-1)+' · '+v),
        el('span','',hour(a)+' → '+hour(b)))
      btn.setAttribute('aria-label',f+' '+r.id.split('-').at(-1)+', '+v+', measured '+hour(a)+', recorded '+hour(b))
      const plot=el('span','plot')
      plot.style.display='block'
      plot.style.setProperty('--start',pos(a))
      plot.style.setProperty('--end',pos(b))
      plot.style.setProperty('--cut',pos(delta))
      plot.setAttribute('aria-hidden','true')
      plot.append(...ticks.map(n=>tick(n)))
      for(const cls of ['cut','segment','event','arrival'])plot.append(el('span',cls))
      btn.append(head,plot)
      btn.onclick=()=>{selected=r.id;inspect(rows,c,cut,visible);for(const b of get('tracks').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.id===selected))}
      fragment.append(btn)
    }
  }
  get('tracks').replaceChildren(fragment)
  inspect(rows,c,cut,visible)
  const entries=policies.map(policy=>{
    const chosen=select(rows,c.asset,cut,policy,data.report.ttl)
    const block=el('section','policy'+(policy==='available'?' good':''))
    block.append(el('h4','',titles[policy]))
    const list=el('ul')
    for(const f of fields){
      const r=chosen[f],li=el('li')
      li.append(el('strong','',f+': '),document.createTextNode(r? r.value+' ('+r.id.split('-').at(-1)+') · ':'no eligible reading · '),
        el('span',timing(r,cut)==='Known at cutoff'?'':'flag',timing(r,cut)))
      list.append(li)
    }
    const risk=el('div','risk')
    for(const [label,p] of [['Query risk',probability(data.report.weights[policy],chosen)],['Serving risk',probability(data.report.weights[policy],visible)]]){
      const item=el('div','');item.append(el('span','',label),el('b','',pct(p)));risk.append(item)
    }
    block.append(list,risk);return block
  })
  get('policies').replaceChildren(...entries)
}
function inspect(rows,c,cut,visible){
  const r=rows.find(r=>r.id===selected)
  const state=r.recorded>cut?'Not yet recorded':r.measured<cut-data.report.ttl?'Outside 12h window':
    r.value===null?'Retraction':visible[r.feature]?.id===r.id?'Selected by available query':'Superseded or retracted'
  get('inspection').textContent=r.id+' · '+state+'. Measured '+hour(r.measured-c.decision)+
    ', recorded '+hour(r.recorded-c.decision)+'. '+(r.value===null?'This version removes the measurement.':'Value '+r.value+'.')
}
function study(){
  const r=data.report, bars=[], audit=[]
  for(const p of policies){
    const m=r.results[p],group=el('div','bar-group')
    group.append(el('strong','',titles[p]))
    for(const [cls,metric] of [['offline',m.offline],['serve',m.serving]]){
      const row=el('div','bar-row'),track=el('div','bar-track'),fill=el('span','fill '+cls)
      fill.style.width=pct(metric.accuracy);track.append(fill);track.setAttribute('aria-hidden','true')
      row.append(track,el('span','',(cls==='offline'?'Off ':'Serve ')+pct(metric.accuracy)));group.append(row)
    }
    bars.push(group)
    const tr=el('tr')
    for(const [i,v] of [short[p],m.future,m.late,m.changed,m.missing].entries()){
      const cell=el(i===0?'th':'td','',String(v));if(i===0)cell.scope='row';tr.append(cell)
    }
    audit.push(tr)
  }
  get('bars').replaceChildren(...bars);get('audit').replaceChildren(...audit)
  const avail=r.results.available, event=r.results.event, last=r.results.latest
  get('loss').textContent='Serving log loss (lower is better): available '+avail.serving.log_loss.toFixed(3)+
    ', event '+event.serving.log_loss.toFixed(3)+', latest '+last.serving.log_loss.toFixed(3)+
    '. Constant training prevalence '+r.prevalence_baseline.log_loss.toFixed(3)+'.'
  get('conclusion').textContent='The event-time model drops from '+event.offline.correct+'/'+r.holdout+
    ' correct offline to '+event.serving.correct+'/'+r.holdout+' at serving. Availability-aware training yields '+
    avail.serving.correct+'/'+r.holdout+' with lower serving log loss, even though the latest-snapshot model makes '+
    (last.serving.correct-avail.serving.correct)+' more correct binary decisions at the 0.5 threshold.'
}
try{
  const response=await fetch('./evidence.json')
  if(!response.ok)throw Error('Cannot load the study')
  data=await response.json()
  for(const c of data.cases)get('asset').append(new Option(c.asset,c.asset))
  for(const id of ['asset','cutoff','reset'])get(id).disabled=false
  get('asset').onchange=()=>{selected=null;render()}
  get('cutoff').oninput=render
  get('reset').onclick=()=>{get('cutoff').value=0;render()}
  study();render()
}catch(err){get('status').textContent='Could not load the replay: '+err.message}
