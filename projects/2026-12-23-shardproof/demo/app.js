import {faultMessage,labels,nearest,pathPoints,svgPath} from './model.js'

const $=id=>document.getElementById(id)
const ns='http://www.w3.org/2000/svg'
const make=(tag,attrs={})=>{const node=document.createElementNS(ns,tag);for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);return node}
let data,active='verified'

function draw(){
  const svg=$('plot');svg.querySelectorAll('g').forEach(node=>node.remove())
  const group=make('g')
  for(let i=0;i<5;i++){
    const y=25+i*67.5
    group.append(make('line',{x1:50,y1:y,x2:810,y2:y,class:'grid-line'}))
  }
  for(const [x,label] of [[50,'1'],[358,'97 crash'],[810,'240']]){
    const text=make('text',{x,y:326,class:'axis-label','text-anchor':x===50?'start':x===810?'end':'middle'});text.textContent=label;group.append(text)
  }
  const crashX=50+(data.crash_step-1)/239*760
  group.append(make('line',{x1:crashX,y1:18,x2:crashX,y2:305,class:'crash-line'}))
  const points=pathPoints(data.traces[active])
  group.append(make('path',{d:svgPath(points),class:'trace-line '+(active==='model_only'?'unsafe':'')}))
  const current=nearest(data.traces[active],Number($('step').value))
  const point=points.find(row=>row.step===current.step)
  group.append(make('circle',{cx:point.x,cy:point.y,r:6,class:'cursor'}))
  svg.append(group)
  $('stepOut').textContent='Step '+current.step
  $('pathName').textContent=labels[active]
  $('loss').textContent=current.loss.toFixed(4)
  const result=data.recovery[active]
  $('score').textContent=result.correct+' / '+result.total
  $('verdict').textContent=active==='verified'?'Exact model identity restored after changing from three workers to two.':active==='model_only'?'Optimizer momentum and data position are missing. The final model moves '+result.distance_from_reference.toFixed(3)+' L2 from the reference.':'Reference run without a restart.'
}

function selectPath(event){
  active=event.currentTarget.dataset.path
  document.querySelectorAll('[data-path]').forEach(button=>button.setAttribute('aria-pressed',String(button===event.currentTarget)))
  draw()
}

function selectFault(event){
  const name=event.currentTarget.dataset.fault
  document.querySelectorAll('[data-fault]').forEach(button=>button.setAttribute('aria-pressed',String(button===event.currentTarget)))
  $('rank1').classList.toggle('bad',name==='missing-shard'||name==='changed-byte')
  $('faultDetail').textContent=faultMessage(name)
}

function showInput(){
  const trial=data.input_trials[$('inputCase').selectedIndex]
  for(const [prefix,source] of [['saved',data.training_input],['next',trial.input]]){
    $(prefix+'Rows').textContent=String(source.rows)
    $(prefix+'Hash').textContent=source.sha256.slice(0,12)+'…'
  }
  $('countDecision').textContent='Row count alone would '+(trial.count_accepts?'allow':'block')+' the restart.'
  $('inputDecision').classList.toggle('held',!trial.resume_accepts)
  $('inputDecision').textContent=trial.resume_accepts
    ? 'Fingerprint matched. Training advanced to step '+trial.step_after+'.'
    : 'Fingerprint changed. Training held at step '+trial.step_after+'.'
}

function showRestart(useFallback){
  const run=data.restart
  $('verifiedStrategy').setAttribute('aria-pressed',String(useFallback))
  $('latestStrategy').setAttribute('aria-pressed',String(!useFallback))
  const list=$('restartTrace');list.replaceChildren()
  const rows=useFallback?run.attempts:run.attempts.filter(row=>row.step===run.newest_step)
  const reasons={'unpublished-staging':'Held · unpublished','invalid-generation':'Held · invalid','selected':'Selected'}
  for(const attempt of rows){
    const item=document.createElement('li'),name=document.createElement('span'),status=document.createElement('strong')
    name.textContent=attempt.step===null?'Staging directory':'Step '+attempt.step
    status.textContent=reasons[attempt.reason]||attempt.reason
    if(attempt.reason==='selected')item.className='selected'
    item.append(name,status);list.append(item)
  }
  const decision=$('restartDecision')
  decision.classList.toggle('held',!useFallback)
  decision.textContent=useFallback
    ? 'Replayed '+run.replayed_steps+' steps to '+run.target_step+'. Full state matched the reference; all input files preserved.'
    : 'Restart stopped at step '+run.newest_step+'. No fallback attempted.'
}

function evidence(){
  const picker=$('inputCase')
  for(const trial of data.input_trials)picker.add(new Option(trial.name))
  picker.selectedIndex=data.input_trials.findIndex(t=>t.count_accepts&&!t.resume_accepts)
  if(picker.selectedIndex<0)throw Error('missing input comparison')
  picker.onchange=showInput
  showInput()
  $('latestStrategy').onclick=()=>showRestart(false)
  $('verifiedStrategy').onclick=()=>showRestart(true)
  showRestart(true)
  const body=$('results')
  for(const key of ['uninterrupted','verified','model_only']){
    const row=data.recovery[key],tr=document.createElement('tr')
    for(const value of [labels[key],row.correct+' / '+row.total,row.loss.toFixed(6),row.model_sha256.slice(0,16)+'…']){
      const td=document.createElement('td');td.textContent=value;tr.append(td)
    }
    body.append(tr)
  }
  for(const result of data.stress){const mark=document.createElement('i');mark.title='Crash '+result.crash_step+' · '+result.storage_shards+' shards · '+result.resume_workers+' workers · exact';$('matrix').append(mark)}
  $('stressScore').textContent=data.checkpoint.stress_exact+' / '+data.checkpoint.stress_total+' exact'
  for(const limit of data.limits){const item=document.createElement('li');item.textContent=limit;$('limits').append(item)}
}

try{
  const response=await fetch('./results.json')
  if(!response.ok)throw Error('results unavailable')
  data=await response.json()
  if(!data.checkpoint.exact_resume||data.checkpoint.stress_exact!==25||data.faults.some(row=>!row.held)
    ||!data.restart.full_state_exact||!data.restart.input_preserved||data.restart.baseline_resumed)throw Error('evidence failed')
  document.querySelectorAll('[data-path]').forEach(button=>button.onclick=selectPath)
  document.querySelectorAll('[data-fault]').forEach(button=>button.onclick=selectFault)
  $('step').oninput=draw
  evidence();selectFault({currentTarget:document.querySelector('[data-fault="missing-shard"]')});draw()
  $('selfTest').textContent='pass'
}catch(error){
  $('selfTest').hidden=false;$('selfTest').textContent=error.message
}
