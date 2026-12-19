import {sampleFromHash, sampleLink} from './sample.mjs'
import {run,rank} from './search.mjs'

const byId=id=>document.getElementById(id)
const {cases,search,report}=run()
const picker=byId('example'), input=byId('query'), slider=byId('weight')
const featured=[3,142,cases.findIndex(c=>!c.image),158]
const labels=['Popup with different wording','Stale screenshot','No screenshot','Misleading match']
for (const i of new Set([...featured,...cases.keys()])) {
  const name=labels[featured.indexOf(i)] ?? cases[i].text.split(' • ')[0]
  picker.add(new Option(cases[i].id+' · '+name,i))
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
  byId('scale').setAttribute('href', sampleLink('scale', item.id))
  byId('scale').textContent = 'Inspect report ' + item.id + ' in 30,000 tickets →'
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
function openSample() {
  const index = cases.findIndex(row => row.id === sampleFromHash(location.hash))
  picker.value = String(index < 0 ? featured[0] : index)
  reset()
}
window.addEventListener('hashchange', openSample)
openSample()
