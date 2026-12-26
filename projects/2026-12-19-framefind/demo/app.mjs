import {difference} from './difference.mjs'
import {sampleFromHash, sampleLink} from './sample.mjs'
import {run, rank} from './search.mjs'
import {rankTrace} from './review.mjs'

const byId=id=>document.getElementById(id)
const {cases, search, report}=run()
const picker=byId('example'), input=byId('query'), slider=byId('weight')
const featured=[3,142,cases.findIndex(c=>!c.image),158]
const labels=['Popup with different wording','Stale screenshot','No screenshot','Misleading match']
const queue=byId('queue')
const trial=byId('trial'), dialog=byId('inspect')
const toggle=byId('more'), target=byId('target')
let expanded=false, comparison=[]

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

for (const i of new Set([...featured,...cases.keys()])) {
  const name=labels[featured.indexOf(i)] ?? cases[i].text.split(' • ')[0]
  picker.add(new Option(name+' · '+(i+1),i))
}
for (const [n,i] of featured.entries()) {
  const button=el('button','')
  button.dataset.case=String(i)
  button.append(el('span',labels[n]),el('small','Case '+(i+1)))
  button.onclick=()=>{picker.value=String(i); reset()}
  queue.append(button)
}

function svg(name,attrs) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',name)
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value)
  return node
}

// Draw the actual ranks at the same 21 positions available on the slider.
function showTrial() {
  const step=trial.valueAsNumber/5
  const point=comparison[step]
  const pct=trial.value+'%'
  byId('percent').textContent=pct
  byId('position').textContent=point.position===null ? 'No matching evidence at this weight.' :
    'Rank #'+point.position+' of 30 · Score '+point.score.toFixed(3)+
    (trial.disabled ? ' · No image, using text alone.' : ' at '+pct+' image weight.')
  const box=byId('trace')
  box.hidden=trial.disabled
  if (trial.disabled) return
  const graph=svg('svg',{viewBox:'0 0 472 108'})
  const y=position=>10+(position-1)*3
  const x=i=>32+21.5*i
  for (const pos of [1,15,30]) {
    const label=svg('text',{x:0,y:y(pos)+4})
    label.textContent='#'+pos
    graph.append(label,svg('line',{x1:32,x2:462,y1:y(pos),y2:y(pos)}))
  }
  const points=comparison.map((p,i)=>p.position===null?'':x(i)+','+y(p.position)).join(' ')
  graph.append(svg('polyline',{points,fill:'none',stroke:'currentColor','stroke-width':3}))
  if (point.position!==null) {
    graph.append(svg('circle',{cx:x(step),cy:y(point.position),r:6,fill:'currentColor',stroke:'white','stroke-width':2}))
  }
  box.replaceChildren(graph)
}

function inspect(sample,ticket,scores) {
  comparison=rankTrace(scores,ticket.id)
  byId('ticket-id').textContent='ISSUE '+ticket.id
  byId('ticket-name').textContent=ticket.text
  byId('left').replaceChildren(picture(sample.image,sample.description))
  byId('right').replaceChildren(picture(ticket.image,ticket.text))
  byId('breakdown').textContent='Text similarity '+ticket.lexical.toFixed(3)+
    ' · Image similarity '+(ticket.visual?.toFixed(3) ?? 'unavailable')
  trial.disabled=byId('apply').disabled=!sample.image
  trial.value=slider.value
  showTrial()
  dialog.showModal()
}

function compareLeader(sample,ticket) {
  byId('best-id').textContent=ticket?'02 / #'+ticket.id:'02 / No hit'
  byId('best').replaceChildren(ticket?picture(ticket.image,ticket.text):el('span','No hit'))
  const cutoff=byId('cutoff')
  function draw() {
    const diff=difference(sample.image,ticket?.image,cutoff.valueAsNumber)
    byId('sensitivity').hidden=!diff
    byId('missing').hidden=!!diff
    if (!diff) {
      byId('missing').textContent=sample.image?'No ranked ticket to compare.':'No screenshot. Ranking uses the report text.'
      byId('diff').replaceChildren(el('span','Unavailable'))
      return
    }
    byId('cut').textContent=cutoff.value+' / 255'
    const label=diff.changed+' of '+diff.total+' pixels differ by at least '+cutoff.value+' levels.'
    const canvas=document.createElement('canvas')
    canvas.width=64
    canvas.height=48
    canvas.setAttribute('role','img')
    canvas.setAttribute('aria-label',label)
    canvas.getContext('2d').putImageData(new ImageData(diff.rgba,64,48),0,0)
    byId('diff').replaceChildren(canvas)
    byId('coverage').textContent=label+diff.summary+' Coral marks changes. This view does not affect ranking.'
  }
  cutoff.oninput=draw
  draw()
}

function refresh() {
  const sample=cases[Number(picker.value)]
  const w=sample.image ? slider.valueAsNumber/100 : 0
  byId('amount').textContent=Math.round(w*100)+'%'
  const scores=search({text:input.value,image:sample.image})
  const sorted=rank(scores,w)
  const baseline=rank(scores,0)
  if (sorted[0]?.score===0) sorted.length=0
  compareLeader(sample,sorted[0])
  const place=arr=>arr.findIndex(d=>d.text===sample.key)+1
  const status=byId('status')
  status.parentElement.classList.remove('bad')
  target.hidden=true
  target.onclick=null
  if (!sorted.length) {
    status.textContent='No matching evidence at this weight. Try a screen name such as Billing.'
  } else if (sample.text!==input.value) {
    status.textContent='Edited report. The original answer is hidden.'
  } else {
    const pos=place(sorted)
    status.parentElement.classList.toggle('bad',pos!==1)
    status.textContent='Known match at #'+pos+' (text alone #'+place(baseline)+'). '+sample.key+
      (sample.attachment==='stale' ? '. This attachment shows a different bug.' : '')
    target.hidden=false
    target.textContent='Inspect known match · Issue '+sorted[pos-1].id+' →'
    target.onclick=()=>inspect(sample,sorted[pos-1],scores)
  }
  const results=byId('results')
  results.replaceChildren()
  const shown=sorted.slice(0,expanded ? sorted.length : 3)
  byId('count').textContent=shown.length+' / '+sorted.length
  toggle.hidden=sorted.length<=3
  toggle.setAttribute('aria-expanded',String(expanded))
  toggle.textContent=expanded?'Show top 3':'Show all '+sorted.length+' tickets'
  shown.forEach((ticket,index)=>{
    const row=el('article',''), button=el('button',''), body=el('span','','ticket')
    button.setAttribute('aria-haspopup','dialog')
    button.onclick=()=>inspect(sample,ticket,scores)
    const first=baseline.findIndex(d=>d.id===ticket.id)
    const change=first-index
    const mark=baseline[0].score===0 ? 'No text match' : change===0?'Same rank':
      (change>0?'Up ':'Down ')+Math.abs(change)+' vs text'
    const info=el('span','','line')
    info.append(el('span','#'+(index+1)+' · ISSUE '+ticket.id,'code'),
      el('span',ticket.score.toFixed(3),'score'))
    body.append(info,el('strong',ticket.text),
      el('span',mark+' · Text '+ticket.lexical.toFixed(2)+' · Image '+(ticket.visual?.toFixed(2) ?? 'absent'),'sub'))
    button.append(picture(ticket.image,ticket.text),body)
    row.append(button)
    results.append(row)
  })
}

function reset() {
  const item=cases[Number(picker.value)]
  byId('scale').setAttribute('href', sampleLink('scale', item.id))
  byId('policies').setAttribute('href', sampleLink('policies', item.id))
  byId('remove').setAttribute('href', sampleLink('replay', item.id))
  byId('policies').textContent = 'Compare rules for report ' + item.id + ' →'
  byId('remove').textContent = 'Remove the match for report ' + item.id
  byId('scale').textContent = 'Inspect report ' + item.id + ' in 30,000 tickets →'
  byId('case-id').textContent='CASE '+(Number(picker.value)+1)
  for (const button of queue.children) button.setAttribute('aria-pressed',String(button.dataset.case===picker.value))
  byId('attachment').textContent=item.image?'64 × 48 px':'Not provided'
  byId('preview').replaceChildren(picture(item.image,item.description))
  input.value=item.text
  slider.disabled=byId('text').disabled=!item.image
  slider.value=item.image ? report.hybrid.weight*100 : 0
  byId("cutoff").value=32
  expanded=false
  refresh()
}

picker.onchange=reset
input.oninput=slider.oninput=refresh
byId('text').onclick=()=>{slider.value=0;refresh()}
byId('reset').onclick=reset
toggle.onclick=()=>{
  expanded=!expanded
  refresh()
  const rows=byId('results').children
  rows[expanded?3:0]?.querySelector('button').focus()
}
trial.oninput=showTrial
byId('apply').onclick=()=>{
  dialog.close()
  slider.value=trial.value
  refresh()
  slider.focus()
}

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
  const id = sampleFromHash(location.hash)
  const index = cases.findIndex(row => row.id === id)
  picker.value = String(index < 0 ? featured[0] : index)
  reset()
}
window.addEventListener('hashchange', openSample)
openSample()
