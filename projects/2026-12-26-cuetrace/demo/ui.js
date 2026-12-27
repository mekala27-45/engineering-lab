import {audit,flagged} from './align.mjs?v=ties1'
const $=id=>document.getElementById(id)
const reference=`WEBVTT

00:00.000 --> 00:02.000
Meet at platform seven.

00:02.300 --> 00:04.900
The express skips Oak Street.

00:05.000 --> 00:07.300
Use the north exit.

00:08.000 --> 00:10.000
Bring your ticket.`
const candidate=`WEBVTT

00:00.100 --> 00:02.200
Meet at platform eleven.

00:03.100 --> 00:05.000
The express skips Oak Street.

00:05.150 --> 00:07.450
Use the exit.

00:08.100 --> 00:10.100
Bring your paper ticket.`
const once='WEBVTT\n\n00:00.000 --> 00:01.000\nWait'
const twice=once+'\n\n00:08.000 --> 00:09.000\nWait'
let data,index,buttons,saved
const signed=n=>n===null?'N/A':(n>0?'+':'')+n+' ms'
const limit=()=>Number($('limit').value)
function select(i,scroll=true){
  if(buttons[index]) buttons[index].setAttribute('aria-pressed','false')
  index=i
  const r=data.rows[i]
  buttons[i].setAttribute('aria-pressed','true')
  if(scroll) buttons[i].scrollIntoView({block:'nearest',inline:'center'})
  for(const [side,token,cues,title] of [['r',r.ref,data.a.cues,'Reference'],['h',r.hyp,data.b.cues,'Candidate']]){
    $(''+side+'t').textContent=title+(token?' · '+(token.start/1000).toFixed(3)+' s':'')
    $(side+'text').textContent=token?cues[token.id].text:'No corresponding word'
  }
  const detail=r.op==='match'?r.ref.word+' · '+signed(r.lag):r.op+' · '+(r.ref?.word??'∅')+' → '+(r.hyp?.word??'∅')
  $('detail').textContent=(i+1)+' / '+buttons.length+' · '+detail
}
function refresh(){
  const bad=flagged(data.rows,limit())
  $('ms').textContent=limit()+' ms'
  $('outside').textContent=bad.filter(r=>r.op==='match').length+' / '+data.counts.match
  $('next').disabled=bad.length===0
  $('back').disabled=bad.length===0
  data.rows.forEach((r,i)=>{
    const b=buttons[i],late=Math.abs(r.lag)>limit()
    b.className=late?'late':r.op
    b.textContent=(r.op!=='match'?'×':late?'↔':'·')+(i+1)
    b.setAttribute('aria-label','Word '+(i+1)+' '+(late?'outside tolerance':r.op)+' '+(r.ref?.word??'')+' '+(r.hyp?.word??''))
  })
}
function advance(dir){
  const bad=new Set(flagged(data.rows,limit()))
  for(let step=1;step<=buttons.length;step++){
    const i=(index+dir*step+buttons.length)%buttons.length
    if(bad.has(data.rows[i])) return select(i)
  }
}
function compare(){
  $('message').textContent=''
  try{data=audit($('ref').value,$('hyp').value,$('nearest').checked)}
  catch(e){$('result').hidden=true;$('message').textContent=e.message;return}
  $('result').hidden=false
  $('source').textContent=$('ref').value===reference&&$('hyp').value===candidate?'SAMPLE / STATION ANNOUNCEMENT':$('ref').value===twice&&$('hyp').value===once?'SAMPLE / REPEATED WORD':'LOCAL / PASTED TRACKS'
  const n=data.numbers
  const show=x=>x?'“'+x.value+'” (cue '+(x.id+1)+')':'absent'
  $('quantity').hidden=!n
  $('quantity').textContent=n?'Review number '+n.position+' · Reference '+show(n.reference)+' / Candidate '+show(n.candidate)+'. Check punctuation and context. This warning is separate from WER.':''
  const c=data.counts
  $('wer').textContent=(100*data.wer).toFixed(1)+'%'
  $('edits').textContent=c.changed+' changed · '+c.missing+' missing · '+c.extra+' extra'
  $('median').textContent=signed(data.median)
  buttons=data.rows.map((r,i)=>{
    const b=document.createElement('button')
    b.onclick=()=>select(i)
    return b
  })
  $('ribbon').replaceChildren(...buttons)
  refresh()
  select(Math.max(0,data.rows.findIndex(r=>r.op!=='match'||Math.abs(r.lag)>limit())),false)
  $('ribbon').scrollLeft=Math.max(0,buttons[index].offsetLeft-buttons[0].offsetLeft-$('ribbon').clientWidth/2)
}
function sample(){
  saved=null
  $('repeat').textContent='Try a repeated word'
  $('nearest').checked=false
  $('ref').value=reference
  $('hyp').value=candidate
  $('limit').value=500
  compare()
}
for(const id of ['ref','hyp']) $(id).oninput=()=>{
  $('result').hidden=true
  $('message').textContent='Tracks edited. Compare again to refresh the audit.'
}
$('nearest').onchange=()=>{ if (!$('result').hidden) compare() }
$('repeat').onclick=()=>{
  if (saved) {
    [$('ref').value,$('hyp').value,$('nearest').checked]=saved
    saved=null
    $('repeat').textContent='Try a repeated word'
    compare()
    return
  }
  saved=[$('ref').value,$('hyp').value,$('nearest').checked]
  $('repeat').textContent='Return to my tracks'
  $('ref').value=twice
  $('hyp').value=once
  $('nearest').checked=false
  compare()
}
$('run').onclick=compare
$('reset').onclick=sample
$('limit').oninput=refresh
$('next').onclick=()=>advance(1)
$('back').onclick=()=>advance(-1)
$('save').onclick=()=>{
  const {counts,wer,median,rows}=data
  const report={firstNumberDifference:data.numbers,alignment:$('nearest').checked?'nearest':'text',counts,wer,medianCueOffsetMs:median,toleranceMs:limit(),rows}
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
  link.download='cuetrace.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
sample()
