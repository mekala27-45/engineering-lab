import {sample,at} from './fixture.mjs'
import {queue} from './policy.mjs'
import {initial,transition} from './review.mjs'
import {simulate} from './sim.mjs'

const get=id=>document.getElementById(id)
const put=(id,text)=>{get(id).textContent=text}
function el(tag,text,cls='') {
  const node=document.createElement(tag)
  node.textContent=text
  node.className=cls
  return node
}
const data=sample(),states=new Map(),events=new Map()
let offset=0,selected='P05',current
function draw() {
  const rows=queue(data,at(offset))
  put('clock',at(offset).slice(5,16).replace('T',' ')+' UTC · +'+offset+'h')
  get('advance').disabled=offset>=96
  const visible=rows.filter(t=>!get('filter').value||get('filter').value===t.lane)
  current=visible.find(t=>t.id===selected)??visible[0]
  get('list').replaceChildren()
  get('sheet').hidden=!current
  if (!current) {
    get('list').append(el('p','No requests in this lane.'))
    return
  }
  selected=current.id
  for (const t of visible) {
    const button=el('button','','row')
    const state=states.get(t.id)??initial()
    button.dataset.id=t.id
    button.setAttribute('aria-pressed',String(t.id===selected))
    const name=t.items[0].name+(t.items.length>1?' +'+(t.items.length-1):'')
    const span=el('span',name)
    span.append(document.createElement('br'),el('small',state.status==='Pending'?
      t.impact+' runtime '+(t.impact===1?'path':'paths')+' · '+state.votes.length+' votes':state.status))
    button.append(el('small',t.id),span,el('span',t.lane,'tag '+t.lane))
    button.onclick=()=>{
      selected=t.id
      draw()
      get('title').focus({preventScroll:true})
      if (window.innerWidth<=820) get('sheet').scrollIntoView({block:'start'})
    }
    get('list').append(button)
  }
  put('code',selected+' / '+current.items.length+' '+(current.items.length===1?'release':'releases'))
  get('lane').className=current.lane
  put('lane',current.lane)
  put('title',current.items.map(i=>i.name).join(' + '))
  put('reason',current.reason)
  const evidence=get('evidence')
  evidence.replaceChildren()
  for (const i of current.items) {
    const item=el('section','','item')
    const line=el('div','','line')
    line.append(el('h3',i.name),el('span',i.from+' → '+i.to,'version'))
    item.append(line,el('p',(i.age===null?'Unknown age':i.age+'h old')+' · Source '+i.proof+
      ' · '+(i.fix?'Exact fix listed':'No matching fix')))
    for (const path of i.paths) {
      const route=el('div','','route')
      path.forEach((p,j)=>{
        if(j) route.append(' → ')
        route.append(el('span',p))
      })
      item.append(route)
    }
    if (!i.paths.length) item.append(el('p','No path from a runtime service. The normal age rule applies.'))
    evidence.append(item)
  }
  record()
}
function record(message='',bad=false) {
  const state=states.get(selected)??initial()
  const active=state.status==='Pending'&&['Urgent','Routine'].includes(current.lane)
  put('status',state.status+' · v'+state.revision)
  put('votes',state.votes.length?'Signed by '+state.votes.map(v=>v.role).join(' + '):
    state.status==='Withdrawn'?'Review closed. Prior votes no longer count.':'No approvals yet. The author cannot approve. Only security can withdraw.')
  get('approve').disabled=!active
  get('withdraw').disabled=state.status==='Withdrawn'
  put('feedback',message)
  get('feedback').classList.toggle('bad',bad)
  const history=events.get(selected)??[]
  get('events').replaceChildren(...(history.length?history:['No decisions recorded.']).map(s=>el('li',s)))
}
function act(op) {
  const state=states.get(selected)??initial(),actor=get('actor').value
  try {
    const next=transition(current,state,{actor,op,revision:state.revision,now:at(offset)})
    states.set(selected,next)
    const history=events.get(selected)??[]
    history.push('v'+next.revision+' · +'+offset+'h · '+actor+' · '+op+' → '+next.status)
    events.set(selected,history)
    draw()
    record(next.status==='Approved'?'Review complete. Nothing was installed.':
      next.status==='Withdrawn'?'Review withdrawn.':'One vote recorded. Switch to the other reviewer role.')
  } catch (error) { record('Rejected · '+error.message,true) }
}
get('approve').onclick=()=>act('approve')
get('withdraw').onclick=()=>act('withdraw')
get('filter').onchange=draw
get('advance').onclick=()=>{offset+=24;draw()}
get('reset').onclick=()=>{
  offset=0
  states.clear()
  events.clear()
  selected='P05'
  get('filter').value=''
  get('actor').value='maint'
  draw()
}

function chart() {
  const results=['cooldown','fifo','priority'].map(p=>simulate(p,Number(get('cost').value)))
  const chart=get('chart')
  chart.replaceChildren()
  results.forEach((r,i)=>{
    const box=el('section','','plot')
    box.append(el('h3',['Blanket cooldown','Arrival order with exceptions','Urgent first'][i]))
    for (const [label,count,total] of [['Urgent',r.by120,r.urgent],['Routine',r.routineBy120,r.routine]]) {
      const bar=el('div','','bar'+(label==='Urgent'?' hot':''))
      const meter=document.createElement('progress')
      meter.max=total
      meter.value=count
      meter.setAttribute('aria-label',label+' completed within two hours')
      bar.append(label,meter,el('span',count+' / '+total))
      box.append(bar)
    }
    box.append(el('p','95th percentile · '+r.urgentP95+' min urgent · '+r.routineP95+' min routine'))
    chart.append(box)
  })
  const [,fifo,priority]=results
  put('delta','Compared with arrival order, urgent first completes '+(priority.by120-fifo.by120)+
    ' more urgent fixes and '+(fifo.routineBy120-priority.routineBy120)+' fewer routine updates in two hours.')
}
for(const id of ['review','load']) get(id).onclick=()=>{
  get('desk').hidden=id==='load'
  get('experiment').hidden=id!=='load'
  for (const name of ['review','load']) get(name).setAttribute('aria-pressed',String(id===name))
  if(id==='load') chart()
}
get('cost').onchange=chart
draw()
