import {assign,plan,recover} from './plan.mjs'
import {workload} from './sim.mjs'
import {queue} from './policy.mjs'
import {at} from './fixture.mjs'

const get=id=>document.getElementById(id)
const rows=queue(workload(1),at(0))
const count=lane=>rows.filter(r=>r.lane===lane).length
const roles={B:'Either',M:'Maintainer',S:'Security',X:'Closed'}
const descriptions={U:'Start',V:'Finish',R:'Routine'}
const option=(value,text)=>new Option(text,value)

function schedule(id,path,lost=-1) {
  const steps=assign(rows,path)
  const cells=steps.map((step,i)=>{
    const item=document.createElement('li')
    const minute=Number(get('cost').value)*(i+1)
    const time=document.createElement('span')
    time.textContent=minute+' min'
    const label=document.createElement('b')
    label.textContent=step?descriptions[step.action]+' '+step.id:'Idle'
    const role=document.createElement('small')
    role.textContent=step?step.actor==='maint'?'Maintainer':'Security':'No vote'
    if (i<lost) {
      role.textContent+=' · locked'
      item.dataset.phase='locked'
    }
    if (i===lost) {
      label.textContent='Missed vote'
      role.textContent='Unavailable'
      item.dataset.phase='missed'
    }
    item.dataset.action=path[i]
    item.append(time,label,role)
    return item
  })
  get(id).replaceChildren(...cells)
}

function disruption(calendar,floor,best) {
  const picker=get('missed')
  const votes=best?assign(rows,best.path).filter(Boolean):[]
  get('disruption').hidden=!votes.length
  get('revised').replaceChildren()
  get('impact').textContent=''
  picker.replaceChildren()
  if (!votes.length) return
  for (const {slot,action,id} of votes)
    picker.add(option(String(slot-1),'Slot '+slot+' · '+descriptions[action]+' '+id))
  const firstFinish=votes.find(v=>v.action==='V')
  if (firstFinish) picker.value=String(firstFinish.slot-1)
  picker.onchange=()=>{
    const lost=Number(picker.value)
    const {fixed,revised,shortfall}=recover(calendar,count('Urgent'),count('Routine'),floor,lost)
    const line=s=>s.done+' urgent, '+s.normal+' routine, '+s.open+' unfinished.'
    get('impact').textContent='Fixed assignments finish '+line(fixed)+
      ' Replanning finishes '+line(revised)+' '+
      (shortfall?'Routine target missed by '+shortfall+'.':'Routine target met.')
    schedule('revised',revised.path,lost)
  }
  picker.onchange()
}

function evaluate() {
  const calendar=[...get('availability').querySelectorAll('select')].map(s=>s.value).join('')
  const floor=Number(get('minimum').value)
  const {best,frontier,greedy}=plan(calendar,count('Urgent'),count('Routine'),floor)
  disruption(calendar,floor,best)
  schedule('greedy',greedy.path)
  get('baseline').textContent=greedy.done+' urgent · '+greedy.normal+' routine · '+greedy.open+' unfinished urgent'
  get('proposal').hidden=!best
  get('planned').replaceChildren()
  if (best) {
    schedule('planned',best.path)
    get('outcome').textContent=best.done+' urgent · '+best.normal+' routine · no unfinished votes'
  } else {
    get('outcome').textContent='Target infeasible. At most '+frontier.at(-1).normal+
      ' routine updates fit. Reduce the minimum or free a maintainer slot.'
  }
  const options=frontier.map(state=>{
    const button=document.createElement('button')
    button.type='button'
    button.textContent=state.done+' urgent / '+state.normal+' routine'
    button.setAttribute('aria-pressed',String(state===best))
    button.onclick=()=>{
      get('minimum').value=String(state.normal)
      evaluate()
      get('frontier').querySelector('[aria-pressed=true]').focus({preventScroll:true})
    }
    return button
  })
  get('frontier').replaceChildren(...options)
}

function resetPlan() {
  const n=120/Number(get('cost').value)
  const preset=get('pattern').value
  const calendar=preset==='spare'?'M'.repeat(n/2-2)+'S'.repeat(n/2-1)+'MMM':
    preset==='open'?'B'.repeat(n):preset==='early'?
    'B'.repeat(n/2)+'M'.repeat(n/2):'M'.repeat(n/2-2)+'B'+'S'.repeat(n/2-1)+'MM'
  const slots=[...calendar].map((code,i)=>{
    const label=document.createElement('label')
    label.textContent=(i*120/n)+'–'+((i+1)*120/n)+' min'
    const input=document.createElement('select')
    input.setAttribute('aria-label','Available reviewer for slot '+(i+1))
    for (const k of Object.keys(roles)) input.add(option(k,roles[k]))
    input.value=code
    input.onchange=()=>{
      get('pattern').value='custom'
      evaluate()
    }
    label.append(input)
    return label
  })
  get('availability').replaceChildren(...slots)
  evaluate()
}

get('pattern').onchange=resetPlan
get('minimum').replaceChildren(...Array.from({length:13},(_,i)=>option(i,String(i))))
get('minimum').value='2'
get('minimum').onchange=evaluate
get('cost').addEventListener('change',()=>{
  if (get('pattern').value==='custom') get('pattern').value='handoff'
  resetPlan()
})
resetPlan()
