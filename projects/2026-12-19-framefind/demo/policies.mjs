import {sampleFromHash,sampleLink} from './sample.mjs'
import {run} from './search.mjs'
import {audit,suggest} from './decisions.mjs'

const {model,cases,report:original}=run()
const {pairs,report:{always,settings}}=audit(model.encode,original.hybrid.weight)
const get=id=>document.getElementById(id)
const picker=get('example'), filter=get('disagree')
const rate=x=>x===null ? 'N/A' : (100*x).toFixed(1)+'%'
const score=x=>x.toFixed(6)
const trials=['present','absent']
const names=['Score cutoff','Score + gap']
let selected=settings.find(s=>s.percent===5)

function make(tag,text,cls='') {
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=text
  return node
}
function stat(label,value,cls='') {
  const row=make('div','','row')
  row.append(make('span',label),make('strong',value,cls))
  return row
}
function result(method,{policy,test:t,validation:v}) {
  const box=make('section','','box')
  const rule=policy.defer ? 'Defer all' : policy.strict ? 'Score > '+score(policy.score) :
    'Score ≥ '+policy.score.toFixed(2)+' and lead ≥ '+policy.gap.toFixed(2)
  const meter=make('div','','meter')
  meter.setAttribute('aria-hidden','true')
  for (const value of [t.hit,t.wrong+t.absent,t.deferred]) {
    const part=make('i','')
    part.style.flexGrow=value
    meter.append(part)
  }
  const limit=t.absent*100>selected.percent*t.absentTotal
  box.append(make('h3',method),make('p',rule,'rule'),meter,
    stat('Correct suggestions',t.hit,'good'),
    stat('Wrong ticket with a match',t.wrong,'bad'),
    stat('Suggested without a match',t.absent,'bad'),
    stat('Deferred to a reviewer',t.deferred),
    stat('Precision',rate(t.precision)),
    make('p','No match available · '+v.absent+'/'+v.absentTotal+' suggested on validation, '+
      t.absent+'/'+t.absentTotal+' on test ('+rate(t.absent/t.absentTotal)+').',
      'mini'+(limit?' bad':'')))
  return box
}
function choice(trial,rule) {
  return suggest(trial.top,trial.second,rule.policy)
}
function differs(p) {
  return trials.some(k=>choice(p[k],selected.scoreOnly)!==choice(p[k],selected.withGap))
}
function example(row) {
  const card=make('div','','box')
  const available=row.outcome!=='absent'
  const gap=Math.round(row.top*1e6)-Math.round(row.second*1e6)
  card.append(make('small',available?'MATCH AVAILABLE':'MATCH REMOVED'),
    make('h3','#'+row.id+' · '+row.title),
    make('p','Score '+score(row.top)+' · Lead '+score(gap/1e6)),
    make('p','Runner-up '+score(row.second)+' · Omitted #'+row.omit))
  const correct=row.outcome==='hit'
  for (const [i,method] of [selected.scoreOnly,selected.withGap].entries()) {
    const show=choice(row,method)
    const text=show ? (correct?'Suggest · Correct':'Suggest · Wrong') : 'Defer'
    card.append(stat(names[i],text,show?(correct?'good':'bad'):''))
  }
  return card
}
function replay() {
  const pair=pairs[Number(picker.value)]
  const back=document.querySelector('header a')
  if (back) back.setAttribute('href',picker.selectedIndex<0 ? './index.html' :
    sampleLink('index',cases[Number(picker.value)].id))
  if (!pair || picker.selectedIndex<0) {
    get('query').textContent='No disagreements at this setting.'
    get('truth').textContent=''
    get('thumb').replaceChildren()
    get('trials').replaceChildren()
    return
  }
  const {image,description}=cases[Number(picker.value)]
  get('thumb').replaceChildren()
  if (image) {
    const canvas=document.createElement('canvas')
    canvas.width=64
    canvas.height=48
    canvas.setAttribute('role','img')
    canvas.setAttribute('aria-label',description)
    const context=canvas.getContext('2d'), pixels=context.createImageData(64,48)
    image.forEach((v,i)=>pixels.data.set([v,v,v,255],4*i))
    context.putImageData(pixels,0,0)
    get('thumb').append(canvas)
  }
  get('query').textContent=pair.text
  get('truth').textContent='Report '+cases[Number(picker.value)].id+' · Known match #'+pair.target+' · '+(image?'Same screenshot in both trials':'No screenshot')
  get('trials').replaceChildren(...trials.map(k=>example(pair[k])))
}
function populate() {
  const old=picker.value
  picker.replaceChildren()
  const featured=new Map([[3,'Different wording'],[9,'Confident mistake'],[1,'Near tie']])
  for (const i of new Set([...featured.keys(),...pairs.keys()])) {
    if (filter.checked && !differs(pairs[i])) continue
    const title=featured.get(i) ?? pairs[i].text.split(' • ')[0]
    picker.add(new Option(title+' · Case '+(i+1),String(i)))
  }
  if (old && [...picker.options].some(o=>o.value===old)) picker.value=old
  picker.disabled=!picker.options.length
  replay()
}
function draw() {
  for (const b of get('budgets').children) b.setAttribute('aria-pressed',String(Number(b.value)===selected.percent))
  const a=selected.scoreOnly.test, b=selected.withGap.test
  const delta=b.hit-a.hit, errors=b.wrong+b.absent-a.wrong-a.absent
  const difference=(x,kind)=>Math.abs(x)+(x<0?' fewer ':' more ')+kind
  get('headline').textContent='The combined rule gives '+difference(delta,'correct')+' and '+difference(errors,'wrong suggestions')+'.'
  get('explain').textContent='The cutoff suggested '+a.suggested+' tickets. The combined rule suggested '+
    b.suggested+'. The rules disagree on at least one search for '+pairs.filter(differs).length+' of '+pairs.length+' reports.'
  get('limit').textContent='Allow up to '+Math.floor(selected.percent*pairs.length/100)+
    ' of 180 missing matches to trigger a suggestion on validation. Test results may exceed this limit.'
  get('results').replaceChildren(result(names[0],selected.scoreOnly),result(names[1],selected.withGap))
  get('always').textContent='Always suggesting the first result gives '+always.hit+' correct and '+
    (always.wrong+always.absent)+' wrong suggestions ('+rate(always.precision)+' precision).'
  populate()
}
for (const entry of settings) {
  const btn=make('button',entry.percent+'%')
  btn.type='button'
  btn.value=String(entry.percent)
  btn.onclick=()=>{selected=entry;draw()}
  get('budgets').append(btn)
}
filter.onchange=populate
picker.onchange=replay
draw()

function openReport() {
  const id=sampleFromHash(location.hash)
  const index=cases.findIndex(row=>row.id===id)
  if (index<0) return
  if (filter.checked) {
    filter.checked=false
    populate()
  }
  picker.value=String(index)
  replay()
  picker.focus()
  get('replay').scrollIntoView()
}
window.addEventListener('hashchange',openReport)
openReport()
