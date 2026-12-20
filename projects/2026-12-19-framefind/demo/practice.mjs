import {run} from './search.mjs'
import {sampleLink} from './sample.mjs'
import {makeRounds,finish} from './rounds.mjs'
import {openRounds,temporaryRounds} from './round-store.mjs'

const get=id=>document.getElementById(id)
const put=(id,value)=>{get(id).textContent=value}
const batch=get('batch'),picker=get('candidate')
const {cases,model,report}=run()
const rounds=makeRounds(cases,model.encode,report.hybrid.weight)
rounds.forEach((_,i)=>batch.add(new Option((i+1)+' of '+rounds.length,i)))
let store,state,round,busy=false

function picture(id,image,label) {
  const box=get(id)
  if (!image) {box.textContent='No screenshot';return}
  const canvas=document.createElement('canvas')
  canvas.width=64
  canvas.height=48
  canvas.setAttribute('role','img')
  canvas.setAttribute('aria-label',label)
  const ctx=canvas.getContext('2d'),bytes=ctx.createImageData(64,48)
  image.forEach((p,i)=>bytes.data.set([p,p,p,255],i*4))
  ctx.putImageData(bytes,0,0)
  box.replaceChildren(canvas)
}

function candidate() {
  const choices=round[state.picks.length].prompt.candidates
  const i=picker.selectedIndex,ticket=choices[i]
  put('rank','Rank '+(i+1)+' of '+choices.length+' · Similarity '+ticket.score.toFixed(3))
  put('ticket',ticket.text)
  put('link','Link #'+ticket.id)
  get('prev').disabled=!i
  get('next').disabled=i===choices.length-1
  picture('right',ticket.image,ticket.text)
}

function node(tag,value) {
  const element=document.createElement(tag)
  element.textContent=value
  return element
}
const label=x=>x==='hold'?'Hold':x==='new'?'New':'#'+x
function results() {
  const {reviewer,first,details}=finish(round,state)
  put('summary','Batch '+(Number(batch.value)+1)+' complete')
  const totals=get('totals'),log=get('log')
  totals.replaceChildren()
  log.replaceChildren()
  for (const [title,counts] of [['Your decisions',reviewer],['Always link first',first]]) {
    const box=document.createElement('div')
    box.append(node('strong',title+' · '+counts.right+' / '+round.length+' correct'),
      node('span',counts.wrongLink+' wrong links · '+counts.missed+' missed · '+counts.held+' held'))
    totals.append(box)
  }
  for (const {id,choice,answer,key,top} of details) {
    const row=document.createElement('li'),link=node('a','Report '+id)
    link.setAttribute('href',sampleLink('index',id))
    row.append(link,node('b',choice==='hold'?'Held':choice===answer?'Correct':'Incorrect'),
      node('span','Your choice '+label(choice)+' · First result #'+top),
      node('span','Answer '+label(answer)+' · '+key))
    log.append(row)
  }
}

function render(focus) {
  const n=state.picks.length,complete=n===round.length
  get('progress').value=n
  put('done',n+' / '+round.length)
  get('desk').hidden=complete
  get('results').hidden=!complete
  get('reset').disabled=n===0
  get('undo').disabled=n===0||complete
  if (complete) results()
  else {
    get('log').replaceChildren()
    get('totals').replaceChildren()
    put('summary','Batch complete')
    const item=round[n].prompt
    put('number','Report '+item.id+' · '+(n+1)+' of '+round.length)
    put('query',item.text)
    picture('left',item.image,item.description)
    picker.replaceChildren()
    item.candidates.forEach((t,i)=>picker.add(new Option('#'+t.id+' · '+t.text,i)))
    candidate()
  }
  if (focus) get(complete?'summary':'query').focus()
}

async function dispatch(type,choice) {
  if (busy) return
  busy=true
  const key=Number(batch.value)
  const command=type?{type,choice,revision:state.revision,report:round[state.picks.length]?.prompt.id}:null
  batch.disabled=true
  get('desk').inert=true
  get('reset').disabled=true
  get('notice').classList.remove('warn')
  try {
    const result=await store(key,rounds[key],command)
    round=rounds[key]
    state=result.state
    get('notice').classList.toggle('warn',result.conflict)
    put('notice',result.conflict?'Another tab changed this batch. Your action was not applied. Review the current report.':
      type==='undo'?'Last decision undone.':type==='clear'?'Batch cleared.':
      state.picks.length?'Decisions recorded in this batch · '+state.picks.length:'Ready for your first decision.')
    get('desk').inert=false
    render(Boolean(command))
    batch.disabled=false
    document.body.dataset.revision=String(state.revision)
  } catch {
    get('notice').classList.add('warn')
    put('notice','Could not verify the saved batch. Reload before making another decision.')
    get('desk').hidden=get('results').hidden=true
    delete document.body.dataset.revision
    batch.disabled=false
  } finally {
    busy=false
  }
}

picker.onchange=candidate
get('prev').onclick=()=>{picker.selectedIndex--;candidate()}
get('next').onclick=()=>{picker.selectedIndex++;candidate()}
get('link').onclick=()=>dispatch('choose',round[state.picks.length].prompt.candidates[picker.selectedIndex].id)
get('fresh').onclick=()=>dispatch('choose','new')
get('hold').onclick=()=>dispatch('choose','hold')
get('undo').onclick=()=>dispatch('undo')
batch.onchange=()=>dispatch()
get('reset').onclick=()=>{get('confirm').returnValue='';get('confirm').showModal()}
get('confirm').onclose=()=>{if (get('confirm').returnValue==='clear') dispatch('clear')}

try {
  store=await openRounds(window.indexedDB)
  put('storage','Saved in this browser. Only decisions and a revision number are stored for each batch.')
} catch {
  store=temporaryRounds()
  put('storage','Storage unavailable. Practice in this tab only. Reloading loses progress.')
}
await dispatch()
