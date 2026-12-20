import {run} from './search.mjs'
import {sampleLink} from './sample.mjs'
import {trials,distribution,replayOrder} from './ties.mjs'

const get=id=>document.getElementById(id)
const {cases,report}=run()
const archive=cases[0].scores.map(t=>t.id)
const signed=n=>n>0?'+'+n:String(n)
const put=(id,value)=>{get(id).textContent=value}
function node(tag,value) {
  const el=document.createElement(tag)
  if (value!==undefined) el.textContent=value
  return el
}
function ticket(id,target) {
  const cell=node('td','#'+id+(id===target?' ✓':''))
  cell.setAttribute('aria-label','Ticket '+id+(id===target?', correct':', incorrect'))
  return cell
}

function showCase(before,after) {
  const item=cases.find(q=>q.id===before.id)
  put('report',item.text)
  put('target','Known match #'+item.scores.find(t=>t.text===item.key).id+' · '+item.key)
  const body=get('choices')
  body.replaceChildren()
  for (const [key,title] of [['text','Text'],['hybrid','Hybrid']]) {
    const tr=node('tr'),th=node('th',title)
    th.scope='row'
    tr.append(th,ticket(before[key],before.target),ticket(after[key],after.target))
    body.append(tr)
  }
  get('jump').setAttribute('href',sampleLink('index',item.id))
}

function draw() {
  const group=get('group').value
  const subset=cases.filter(q=>group==='all'||q.attachment===group)
  const rows=trials(subset,report.hybrid.weight,get('precision').value)
  const {actual,mean,total,bins}=distribution(archive,rows)
  const lo=bins[0].gap,hi=bins.at(-1).gap
  const range=lo===hi?signed(lo):signed(lo)+' to '+signed(hi)
  put('headline','Hybrid margin of '+range+' on '+rows.length+' reports')
  put('baseline','Lowest ID first gives '+actual.hybrid+' hybrid hits and '+actual.text+
    ' text hits ('+signed(actual.gap)+'). The average margin across all orders is '+signed(Number(mean.toFixed(3)))+'.')
  const tied=method=>rows.filter(r=>r[method].length>1).length
  put('ties','Tied for first on '+tied('text')+' reports with text and '+tied('hybrid')+' with the hybrid.')
  const bars=get('bars')
  bars.replaceChildren()

  function select(bin) {
    for (const b of bars.children) b.setAttribute('aria-pressed',String(Number(b.value)===bin.gap))
    const replay=replayOrder(rows,bin.order)
    put('gap',signed(bin.gap))
    put('score',replay.hybrid+' hybrid hits − '+replay.text+' text hits = '+signed(replay.gap))
    put('order',bin.order.join(' → '))
    const changed=replay.choices.map((q,i)=>({before:actual.choices[i],after:q}))
      .filter(({before:a,after:b})=>a.text!==b.text||a.hybrid!==b.hybrid)
    const picker=get('example')
    picker.replaceChildren()
    for (const [i,{after}] of changed.entries()) picker.add(new Option('Report '+after.id,String(i)))
    picker.disabled=!changed.length
    get('change').hidden=!changed.length
    if (!changed.length) {
      picker.add(new Option('No first choice changed'))
      picker.onchange=null
      return
    }
    picker.onchange=()=>{
      const pair=changed[Number(picker.value)]
      showCase(pair.before,pair.after)
    }
    picker.onchange()
  }
  for (const bin of bins) {
    const button=node('button'),track=node('span'),fill=node('i')
    const pct=100*Number(bin.count)/Number(total)
    button.type='button'
    button.value=String(bin.gap)
    button.setAttribute('aria-label','Margin '+signed(bin.gap)+', '+pct.toFixed(2)+' percent of orders')
    track.className=bin.gap<0?'track loss':'track'
    fill.style.width=pct+'%'
    track.append(fill)
    button.append(node('span',signed(bin.gap)),track,node('span',pct.toFixed(2)+'%'))
    button.onclick=()=>select(bin)
    bars.append(button)
  }
  select(bins.find(b=>b.gap!==actual.gap)??bins[0])
}
get('group').onchange=get('precision').onchange=draw
draw()
