const get=id=>document.getElementById(id)
const labels={
  original:['Original batch','Commit at initial cutoff'],
  newer:['Newer batch','Advance the frontier'],
  retry:['Retry original','Retrieve original receipt'],
  conflict:['Reuse changed payload','Reject conflicting key'],
}
const captions={
  original:'Commit confirmed. The client simulates losing this acknowledgement.',
  newer:'The current frontier has moved beyond the first request.',
  retry:'The original receipt is returned without applying another write.',
  conflict:'The same key cannot authorize a changed request.',
}
function expected(row){
  const body=row.response
  if(row.kind==='conflict'){
    return row.status===409&&body?.error==='request ID already committed with a different payload'
  }
  return row.status===200&&body?.request_id===row.key&&body.cutoff===row.request.cutoff&&
    body.accepted===1&&body.replayed===(row.kind==='retry')
}
let trace=[],index=0
function render(){
  const row=trace[index]
  if(!row){
    for(const id of ['key','request','response','result-caption'])get(id).textContent=''
    get('status-code').textContent='—'
    get('step-count').textContent='0 / 0'
    get('receipt-prev').disabled=get('receipt-next').disabled=true
    return
  }
  get('steps').querySelectorAll('button').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)))
  get('key').textContent='Idempotency-Key: "'+row.key+'"'
  get('request').textContent=JSON.stringify(row.request,null,2)
  get('status-code').textContent=String(row.status)
  get('result-caption').textContent=expected(row)?captions[row.kind]:
    'Unexpected response. Check the HTTP status and response body.'
  get('response').textContent=JSON.stringify(row.response,null,2)
  get('step-count').textContent=(index+1)+' / '+trace.length
  get('receipt-prev').disabled=index===0
  get('receipt-next').disabled=index===trace.length-1
}
function setTrace(rows){
  trace=rows;index=0;get('steps').replaceChildren()
  for(const [i,row] of rows.entries()){
    const li=document.createElement('li'),button=document.createElement('button')
    const title=document.createElement('strong'),sub=document.createElement('small')
    button.type='button'
    title.textContent=labels[row.kind][0];sub.textContent=labels[row.kind][1]
    button.append(title,sub);li.append(button);get('steps').append(li)
    button.addEventListener('click',()=>{index=i;render()})
  }
  render()
}
async function submit(body,key,kind){
  const response=await fetch('./v1/advance',{method:'POST',headers:{
    'Content-Type':'application/json','Idempotency-Key':'"'+key+'"'
  },body:JSON.stringify(body)})
  return {key,kind,request:body,status:response.status,response:await response.json()}
}
async function liveRun(){
  const button=get('live-run')
  button.disabled=true
  setTrace([])
  get('local-note').textContent='Waiting for the local store.'
  get('mode').textContent='Running actual loopback requests…'
  try{
    const status=await fetch('./v1/status')
    if(!status.ok)throw Error('Local store unavailable')
    const {cutoff}=await status.json()
    const hour=cutoff+1
    if(hour>=1e9)throw Error('Synthetic frontier exhausted')
    const prefix=crypto.randomUUID()
    const asset='demo-'+prefix
    const body=n=>({cutoff:n,readings:[{id:asset+'-'+n,asset,feature:'vibration',measured:n,recorded:n,value:40+n-hour}]})
    const key=prefix+'-first',first=body(hour),next=body(hour+1)
    const rows=[]
    rows.push(await submit(first,key,'original'))
    rows.push(await submit(next,prefix+'-next','newer'))
    rows.push(await submit(first,key,'retry'))
    const changed=body(hour);changed.readings[0].value=99
    rows.push(await submit(changed,key,'conflict'))
    setTrace(rows)
    const passed=rows.every(expected)
    get('mode').textContent=passed?'Live loopback trace · 4 responses observed':'Live loopback trace · unexpected responses, inspect results'
    get('local-note').textContent=passed
      ?'This run committed two synthetic batches in the local database. The benchmark below remains the independently recorded test.'
      :'The responses did not confirm the expected sequence. Check each step before drawing conclusions.'
  }catch(error){
    get('local-note').textContent='No complete trace was received. Some writes may have reached the store.'
    get('mode').textContent='Live run failed. '+error.message
  }finally{button.disabled=false}
}
async function start(){
  const response=await fetch('./receipts.json')
  if(!response.ok)throw Error('Recorded evidence unavailable')
  const {summary,trace:rows,faults}=await response.json()
  get('mode').textContent='Recorded HTTP trace · synthetic evidence'
  get('receipt-matches').textContent=summary.receipt_matches+' / '+summary.stale_retries
  get('baseline-rejected').textContent=summary.baseline_stale_rejected+' / '+summary.stale_retries
  get('faults-recovered').textContent=faults.filter(row=>row.recovered).length+' / '+faults.length
  get('final-state').textContent='Final cutoff h'+summary.final_cutoff+'; '+summary.retained_identities+' source identities retained. Changed payload returned HTTP '+summary.changed_payload_status+'. Final feature snapshot matched the control.'
  setTrace(rows)
  get('receipt-prev').addEventListener('click',()=>{if(index>0){index--;render()}})
  get('receipt-next').addEventListener('click',()=>{if(index<trace.length-1){index++;render()}})
  // The published Pages demo never reaches into a user's local ports.
  // A locally hosted static copy stays in recorded mode unless its exact
  // same-origin API is available.
  if(location.hostname==='127.0.0.1'){
    try{
      const probe=await fetch('./v1/status')
      if(probe.ok){
        const value=await probe.json()
        if(Number.isInteger(value.cutoff)&&Number.isInteger(value.accepted)){
          get('live-run').hidden=false
          get('live-run').disabled=false
          get('live-run').addEventListener('click',liveRun)
        }
      }
    }catch{ /* recorded trace still works */ }
  }
}
if(typeof document!=='undefined')start().catch(error=>{get('mode').textContent=error.message})
