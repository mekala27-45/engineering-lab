import {inspectDelivery} from './delivery.mjs'
import {parseDocument} from './json.mjs'
import {audit} from './engine.mjs'
import {sample} from './samples.mjs'

const byId = id=>document.getElementById(id)
const choose = byId('fault'), retry = byId('recover'), reset = byId('restart')
const status = byId('receipt'), queue = byId('files')
const money = cents=>'$'+(cents/100).toFixed(2)
const node = (tag,text)=>{
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
const expected = audit(sample('clean'))
let manifest, originals, batch, next

function start() {
  batch = originals.slice().reverse()
  if (choose.value === 'missing') batch = batch.filter(p=>p.id.startsWith('Atlas-'))
  if (choose.value === 'stale') batch[0] = {...batch[0],run:'DEC-draft'}
  if (choose.value === 'changed') {
    const rows = parseDocument(batch[0].body)
    rows[0].cents++
    batch[0] = {...batch[0],body:JSON.stringify(rows)}
  }
  if (choose.value === 'retry') batch.push(batch[0])
}
async function check() {
  const focus = document.activeElement
  choose.disabled = reset.disabled = retry.disabled = true
  retry.hidden = false
  status.textContent = 'Checking delivery…'
  try {
    const {slots,report,retries} = await inspectDelivery({manifest,parts:batch})
    next = slots.find(s=>s.status!=='Verified')
    const received = slots.filter(s=>s.status==='Verified').length
    byId('meter').textContent = received+' / '+slots.length+' verified'
    queue.replaceChildren()
    for (const s of slots) {
      const line = node('li','')
      line.append(node('span',s.id.replace('-',' / ')),node('span',s.count+' rows'),node('b',s.status))
      if (s.status!=='Verified') line.className = 'hold'
      queue.append(line)
    }
    if (report) {
      if (JSON.stringify(report)!==JSON.stringify(expected)) throw Error('Unexpected fixture')
      status.textContent = 'Verified · '+money(report.totals.billed)+' across '+report.rows.length+
        ' groups. '+retries+' repeated file'+(retries===1?'':'s')+' ignored.'
      retry.hidden = true
    } else {
      const partial = {invoice:manifest.invoice,currency:'USD',lines:[],usage:[]}
      for (const p of batch) {
        const source = slots.find(s=>s.id===p.id).source
        partial[source].push(...parseDocument(p.body))
      }
      const t = audit(partial).totals
      status.textContent = 'On hold · The received rows total '+money(t.billed)+
        (t.exceptions ? ' with '+t.exceptions+' group exceptions.' : ' with no group exceptions.')+
        ' Wait for the full verified delivery.'
      retry.textContent = 'Restore '+next.id
      retry.disabled = false
    }
    choose.disabled = reset.disabled = false
    if ([choose,reset,retry].includes(focus)) {
      const target = focus===retry && retry.hidden ? reset : focus
      target.focus({preventScroll:true})
    }
  } catch {
    status.textContent = 'Delivery could not be verified. Reload this page to retry.'
    queue.replaceChildren()
    byId('meter').textContent = 'Unverified'
    retry.hidden = true
  }
}

async function read(name) {
  const response = await fetch('./'+name+'.json')
  if (!response.ok) throw Error('Fixture unavailable')
  return parseDocument(await response.text())
}

try {
  const fixture = await read('delivery')
  manifest = fixture.manifest
  originals = fixture.parts
  choose.onchange = reset.onclick = ()=>{start();return check()}
  retry.onclick = ()=>{
    batch = batch.filter(p=>p.id!==next.id)
    batch.push(originals.find(p=>p.id===next.id))
    return check()
  }
  start()
  await check()
  const study = await read('delivery-study')
  byId('deliveryResult').textContent = 'The manifest held '+study.held+' of '+study.omissions+
    ' incomplete deliveries. Group checks alone missed '+study.groupCheckMissed+
    '. All '+study.reproduced+' valid ordering and retry cases reproduced the full report.'
} catch {
  byId('deliveryResult').textContent = 'Delivery study unavailable.'
  if (!manifest) status.textContent = 'Could not load the delivery. Reload to retry.'
}
