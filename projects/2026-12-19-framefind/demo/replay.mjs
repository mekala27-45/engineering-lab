import {sampleFromHash,sampleLink} from './sample.mjs'
import {capture,stressRows,timeline} from './capture-cases.mjs'
import {review} from './capture.mjs'
import {scopeStudy,scoped,agrees} from './scope.mjs'
import {screening,suggest} from './screening.mjs'
import {run,rank} from './search.mjs'

const byId=id=>document.getElementById(id)
const {cases,search,report,model}=run()
const picker=byId('example'), input=byId('query'), slider=byId('weight')
const featured=[3,142,cases.findIndex(c=>!c.image),158]
const labels=['Popup with different wording','Stale screenshot','No screenshot','Misleading match']
for (const i of new Set([...featured,...cases.keys()])) {
  const name=labels[featured.indexOf(i)] ?? cases[i].text.split(' • ')[0]
  picker.add(new Option(name+' · '+(i+1),i))
}
function el(tag,text,cls='') {
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=text
  return node
}
function picture(image,description) {
  if (!image) return el('span','No attachment')
  const canvas=document.createElement('canvas')
  canvas.width=64
  canvas.height=48
  canvas.setAttribute('role','img')
  canvas.setAttribute('aria-label',description)
  const ctx=canvas.getContext('2d'), data=ctx.createImageData(64,48)
  image.forEach((p,i)=>data.data.set([p,p,p,255],4*i))
  ctx.putImageData(data,0,0)
  return canvas
}
function refresh() {
  const sample=cases[Number(picker.value)]
  const w=sample.image ? slider.valueAsNumber/100 : 0
  byId('amount').textContent=Math.round(w*100)+'%'
  const scores=search({text:input.value,image:sample.image})
  const sorted=rank(scores,w)
  if (sorted[0]?.score===0) sorted.length=0
  const place=arr=>arr.findIndex(d=>d.text===sample.key)+1
  const status=byId('status')
  status.className=''
  if (!sorted.length) {
    status.textContent='No matching evidence at this weight. Try a screen name such as Billing.'
  } else if (sample.text!==input.value) {
    status.textContent='Edited report. The original answer is hidden.'
  } else {
    const pos=place(sorted)
    status.className=pos===1 ? '' : 'bad'
    status.textContent='Known match at #'+pos+' (text alone #'+place(rank(scores,0))+'). '+sample.key+
      (sample.attachment==='stale' ? '. This attachment shows a different bug.' : '')
  }
  const results=byId('results')
  results.replaceChildren()
  for (const d of sorted.slice(0,3)) {
    const row=el('article',''), body=el('div','')
    body.append(el('div','ISSUE '+d.id+'  /  SCORE '+d.score.toFixed(3),'num'),el('h3',d.text),
      el('div','Text '+d.lexical.toFixed(2)+' · Image '+(d.visual?.toFixed(2) ?? 'absent'),'sub'))
    row.append(picture(d.image,d.text),body)
    results.append(row)
  }
}
function reset() {
  const item=cases[Number(picker.value)]
  byId('preview').replaceChildren(picture(item.image,item.description))
  input.value=item.text
  slider.disabled=!item.image
  slider.value=item.image ? report.hybrid.weight*100 : 0
  refresh()
}
picker.onchange=reset
input.oninput=slider.oninput=refresh
byId('text').onclick=()=>{slider.value=0;refresh()}
byId('reset').onclick=reset
for (const [name,{first}] of [['Text only',report.text],['Text + raw pixels',report.raw],['Text + encoder',report.hybrid]]) {
  const row=el('div','','bar'), track=el('div','','track'), fill=el('div','','fill')
  fill.style.width=100*first/report.n+'%'
  track.append(fill)
  row.append(el('span',name),track,el('strong',first+' / '+report.n))
  byId('bars').append(row)
}
const {stale,missing}=report.groups
byId('warning').textContent='On '+stale.n+' stale screenshots, text alone got '+stale.text+
  ' right and the hybrid got '+stale.hybrid+'. All '+missing.n+' missing images fell back to text.'
reset()

const study=screening(model.encode,report.hybrid.weight)
const policy=scopeStudy(study)
const {summary,test}=study
const ruleSelect=byId('policy')
const pairSelect=byId('pair')
const examples=new Map([[1,'Correct suggestion'],[76,'Wrong screen'],[9,'Wrong symptom'],[49,'Recovered match'],[3,'Deferred match']])
for (const i of new Set([...examples.keys(),...cases.keys()])) {
  pairSelect.add(new Option((examples.get(i) ?? cases[i].text.split(' • ')[0])+' · '+(i+1),i))
}
function compareArchives() {
  const i=Number(pairSelect.value), pair=test[i]
  const mode=ruleSelect.value, check=mode!=='scoreOnly'
  const cutoff=mode==='refitted' ? policy.adjusted : policy.cutoff
  const {right,wrong,deferred,falseAlerts,pairs}=policy.replay[mode]
  byId('rule').textContent='Require a unique winner above '+cutoff.toFixed(6)+
    (check ? ' on the same screen.' : '.')+
    ' Use '+Math.round(summary.weight*100)+'% image weight when attached.'
  byId('cost').textContent='Duplicate present · '+right+' correct, '+wrong+' wrong, '+
    deferred+' deferred. Duplicate removed · '+falseAlerts+' false suggestions in '+pairs+
    ' searches. Score alone produced '+policy.replay.scoreOnly.falseAlerts+' false suggestions.'
  const back=byId('triage')
  if (back) {
    back.setAttribute('href',sampleLink('index',cases[i].id))
    back.textContent='← Open compared report '+cases[i].id+' in triage'
  }
  byId('reportTitle').textContent='Report '+cases[i].id+' · '+cases[i].text
  for (const side of ['present','absent']) {
    const list=pair[side]
    const chosen=check ? scoped(list,pair.text,cutoff) : suggest(list,cutoff)
    const result=chosen===null ? 'Defer to reviewer' :
      chosen===pair.id ? 'Correct suggestion' : 'False suggestion'
    const style=chosen===null ? '' : chosen===pair.id ? 'right' : 'wrong'
    const label=side==='present' ? 'Duplicate present' : 'Duplicate removed'
    const lead=list[0]
    const reason=chosen!==null ? '' : check && !agrees(list,pair.text) ?
      'Screen mismatch' : 'No unique score above cutoff'
    byId(side).replaceChildren(
      el('div',label+' · '+list.length+' tickets','num'),
      el('h3',lead.text),
      el('div','Top ticket #'+lead.id+' · '+lead.score.toFixed(6),'sub'),
      el('strong',result,style),el('div',reason,'sub'))
  }
}
ruleSelect.onchange=pairSelect.onchange=compareArchives
compareArchives()

// The editable ranking and the fixed pair are independent after opening a link.
function openReport() {
  const id=sampleFromHash(location.hash)
  const index=cases.findIndex(row=>row.id===id)
  if (index<0) return
  picker.value=pairSelect.value=String(index)
  reset()
  compareArchives()
  pairSelect.focus()
  pairSelect.closest('section').scrollIntoView()
}
window.addEventListener('hashchange',openReport)
openReport()

const incident=stressRows()[0]
const explanations={
  mismatch:'The reported screen and captured screen disagree.',
  missing:'The capture has no matching event.',
  stale:'The most recent matching event expired.',
  conflict:'Two screens share the latest timestamp.',
  fallback:'Using the report alone because the event is missing or expired.',
  confirmed:'The report and app agree. Both can still be wrong.',
  baseline:'No ticket passed the original score and screen checks.'
}
function replayCapture() {
  const text=incident.variants[byId('declared').value]
  const events=timeline(incident,byId('event').value)
  const list=rank(search({text,image:incident.image}),summary.weight)
  const lead=list[0]
  byId('captureTitle').textContent=text
  byId('candidate').textContent='Highest score '+lead.score.toFixed(3)+' · #'+lead.id+' '+lead.text
  for (const mode of ['require','optional']) {
    const {id,reason}=review(list,text,policy.cutoff,events,capture,mode)
    // Only evaluation sees the answer. Neither search nor review receives it.
    const good=lead.text===incident.key
    const verdict=id===null ? 'Defer to reviewer' :
      (good ? 'Correct suggestion' : 'Wrong suggestion')+' #'+id
    byId(mode).replaceChildren(
      el('div',mode==='require' ? 'Require a fresh event' : 'Allow fallback to report','num'),
      el('strong',verdict,id===null ? '' : good ? 'right' : 'wrong'),
      el('div',explanations[reason],'sub'))
  }
  const entries=events.slice().sort((a,b)=>a.at-b.at).map(event=>{
    const note=event.session!==capture.session ? 'previous session' :
      event.tab!==capture.tab ? 'another tab' : event.at>capture.at ? 'after capture' :
      capture.at-event.at>30000 ? 'expired' : 'eligible'
    return el('li',event.at/1000+' s · '+event.screen+' · '+note)
  })
  byId('events').replaceChildren(...entries)
}
byId('declared').onchange=byId('event').onchange=replayCapture
replayCapture()
