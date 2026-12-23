// One trusted manifest describes both sides of the same invoice snapshot.
// Parts are inert JSON text. No path in a delivery is opened or fetched.
import {audit} from './engine.mjs'
import {parseDocument} from './json.mjs'

function requireFields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || !keys.every(k=>Object.hasOwn(value,k))) {
    throw Error('Unexpected delivery fields')
  }
}
function identifier(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(s)) throw Error('Invalid delivery ID')
}

async function digest(text) {
  const bytes = new TextEncoder().encode(text)
  const hash = await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

export async function inspectDelivery(bundle) {
  requireFields(bundle,['manifest','parts'])
  const {manifest,parts} = bundle
  requireFields(manifest,['run','invoice','currency','files'])
  const {run,invoice,currency,files} = manifest
  identifier(run)
  identifier(invoice)
  if (currency !== 'USD' || !Array.isArray(files) || files.length > 256 ||
      !Array.isArray(parts) || parts.length > 1024) throw Error('Invalid delivery limits or currency')

  const slots = new Map()
  const counts = {usage:0,lines:0}
  for (const file of files) {
    requireFields(file,['id','source','count','sha256'])
    const {id,source,count,sha256} = file
    identifier(id)
    if (slots.has(id) || !['usage','lines'].includes(source) ||
        !Number.isSafeInteger(count) || count < 1 || typeof sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(sha256)) throw Error('Invalid manifest entry')
    counts[source] += count
    if (counts[source] > 100000) throw Error('Oversized delivery')
    slots.set(id,{id,source,count,sha256,status:'Missing'})
  }
  if (!counts.usage || !counts.lines) throw Error('Both sources required')

  // Capture each envelope before the first async digest.
  const accepted = new Map()
  let retries = 0, size = 0
  const inputs = parts.map(part=>{
    requireFields(part,['id','run','body'])
    const {id,body} = part
    identifier(id)
    identifier(part.run)
    const slot = slots.get(id)
    if (!slot) throw Error('Unlisted partition')
    if (typeof body !== 'string' || (size += body.length) > 64*1024*1024) {
      throw Error('Invalid or oversized partition text')
    }
    return {slot,id,run:part.run,body}
  })
  for (const {slot,id,run:sourceRun,body} of inputs) {
    // A later good copy cannot erase evidence of a bad copy in this batch.
    if (slot.status !== 'Missing' && slot.status !== 'Verified') continue
    if (sourceRun !== run) slot.status = 'Wrong run'
    else if (!body.isWellFormed() || await digest(body) !== slot.sha256) slot.status = 'Changed bytes'
    else if (accepted.has(id)) retries++
    else {
      const rows = parseDocument(body)
      if (!Array.isArray(rows) || rows.length !== slot.count) slot.status = 'Wrong row count'
      else {
        accepted.set(id,rows)
        slot.status = 'Verified'
      }
    }
  }

  const receipt = {run,slots:[...slots.values()],retries,report:null}
  if (receipt.slots.some(s=>s.status !== 'Verified')) return receipt
  const doc = {invoice,currency,usage:[],lines:[]}
  // Reassemble in the declared order even when files arrive in reverse.
  for (const {id,source} of receipt.slots) {
    for (const row of accepted.get(id)) doc[source].push(row)
  }
  receipt.report = audit(doc)
  return receipt
}
