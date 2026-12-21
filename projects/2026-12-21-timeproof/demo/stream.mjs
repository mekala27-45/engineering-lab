import {select} from './engine.mjs';

// Compute snapshots using the recorded prefix, never the saved answer.
export function stateAt(frames, index, ttl=12) {
  const cutoff=frames[index].cutoff
  const rows=frames.slice(0,index+1).flatMap(f=>f.arrivals)
  const online=select(rows,'pump',cutoff,'available',ttl).vibration
  const last=rows.slice().sort((a,b)=>b.recorded-a.recorded||b.measured-a.measured||b.id.localeCompare(a.id))[0]
  const naive=last&&last.value!==null&&last.measured>=cutoff-ttl?last:null
  return {online,naive,last}
}

const get=id=>document.getElementById(id)
function rowText(row) {
  return row?row.value===null?'Retraction of '+row.id:row.id+' · '+row.value:'No arrivals'
}
function renderValue(id,row) {
  get(id).textContent=row?String(row.value):'Missing'
  get(id+'-info').textContent=row?'Source '+row.id+' · measured h'+row.measured+' · recorded h'+row.recorded:'No selected reading'
}
function explanation(frame,online,naive,last) {
  if ((online?.id??null)===(naive?.id??null)) {
    return online?'Both methods select the same source at this cutoff.':'Both methods return missing after expiration or retraction.'
  }
  if (!naive&&online) {
    if (last.value===null) {
      return last.id+' retracts the reading measured at h'+last.measured+'. The lookup falls back to '+online.id+', measured at h'+online.measured+'.'
    }
    return last.id+' was measured at h'+last.measured+' and has expired. '+online.id+' was measured at h'+online.measured+' and is still valid at age '+(frame.cutoff-online.measured)+' hours.'
  }
  if (online&&naive) return 'A recently recorded revision describes an older measurement. A version-aware lookup keeps the newer measured value.'
  return 'The latest eligible measurement has no surviving value in the TTL window.'
}

const stages={
  after_log:'After source log, before state',
  before_commit:'After state, before commit',
  after_commit:'After commit, before acknowledgement',
  split_frontier:'Split transaction: frontier committed first',
}
async function recovery() {
  const response=await fetch('./recovery.json')
  if(!response.ok) throw Error('Recovery evidence unavailable')
  const {summary,fleet,matrix}=await response.json()
  const select=get('recovery-scenario')
  for(const scenario of [...new Set(matrix.map(row=>row.scenario))]){
    const option=document.createElement('option')
    option.value=scenario;option.textContent=scenario;select.append(option)
  }
  function draw(){
    const cases=matrix.filter(row=>row.scenario===select.value)
    get('recovery-cases').replaceChildren()
    for(const row of cases){
      const article=document.createElement('article')
      article.className='recovery-case'
      const stage=document.createElement('h3'), outcome=document.createElement('strong')
      const detail=document.createElement('p'), retry=document.createElement('p')
      stage.textContent=stages[row.stage]
      outcome.textContent=row.consistent_on_reopen?'Consistent on reopen':'Inconsistent on reopen'
      outcome.className=row.consistent_on_reopen?'recovery-pass':'recovery-fail'
      detail.textContent='Observed cutoff h'+row.observed_cutoff+' · '+row.slot_errors_after_crash+'/'+row.slots+' feature mismatches'
      retry.textContent=row.parity_after_retry?'Retry restored parity · '+row.retry_accepted+' newly accepted versions':'Retry rejected: frontier already advanced'
      article.append(stage,outcome,detail,retry)
      get('recovery-cases').append(article)
    }
  }
  select.addEventListener('change',draw)
  get('recovery-status').textContent='Atomic: '+summary.atomic_recovered+'/'+summary.atomic_trials+' recovered. Split commit: '+summary.split_recovered+'/'+summary.split_trials+' recovered.'
  get('recovery-fleet').textContent='Fleet experiment: '+fleet.connection_reopens+' connection reopens, '+fleet.duplicate_deliveries+' duplicate deliveries and '+fleet.sql_differences+'/'+fleet.slots+' disagreements with historical SQL.'
  draw();select.disabled=false
}

async function start() {
  const response=await fetch('./stream.json')
  if (!response.ok) throw Error('Replay failed to load')
  const {frames,metrics}=await response.json()
  let index=0
  const buttons=[]
  for (const [i,frame] of frames.entries()) {
    const li=document.createElement('li'),button=document.createElement('button')
    button.type='button'
    button.setAttribute('aria-pressed','false')
    const time=document.createElement('span'), event=document.createElement('span')
    const title=document.createElement('strong'), detail=document.createElement('small')
    time.className='time'; time.textContent='h'+frame.cutoff
    title.textContent=frame.arrivals.map(rowText).join(', ')||'Advance the clock'
    detail.textContent=frame.arrivals.map(r=>'Measured h'+r.measured).join(', ')||'Check TTL expiry'
    event.append(title,detail);button.append(time,event);li.append(button);get('log').append(li)
    buttons.push(button)
    button.addEventListener('click',()=>{index=i;render()})
  }
  function render() {
    const frame=frames[index],{online,naive,last}=stateAt(frames,index,metrics.ttl_hours)
    buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)))
    get('hour').textContent='Hour '+frame.cutoff
    get('prev').disabled=index===0
    get('next').disabled=index===frames.length-1
    get('arrival').textContent=frame.arrivals.map(rowText).join(', ')||'No new readings. The clock advances.'
    renderValue('naive',naive);renderValue('online',online)
    get('explanation').textContent=explanation(frame,online,naive,last)
  }
  get('prev').addEventListener('click',()=>{if(index>0){index--;render()}})
  get('next').addEventListener('click',()=>{if(index<frames.length-1){index++;render()}})
  get('scope').textContent=metrics.assets+' pumps, '+metrics.source_versions+' source versions, '+metrics.cutoffs+' cutoffs and '+metrics.duplicated_deliveries+' duplicate deliveries.'
  get('baseline-result').textContent=metrics.arrival_differences+' / '+metrics.slots
  get('online-result').textContent=metrics.stream_differences+' / '+metrics.slots
  get('state-result').textContent=metrics.max_active_versions+' / '+metrics.max_total_versions
  get('detail').textContent=metrics.arrival_wrong_version+' wrong source IDs, '+metrics.arrival_missing+' false missing values and '+metrics.arrival_unexpected+' unexpected values for the last-arrival baseline. '
  render()
}
if (typeof document!=='undefined'){
  start().catch(error=>{get('arrival').textContent=error.message;get('hour').textContent='Unavailable'})
  recovery().catch(error=>{get('recovery-status').textContent=error.message})
}
