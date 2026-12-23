import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {inspectDelivery} from './demo/delivery.mjs'
import {parseDocument} from './demo/json.mjs'
import {audit} from './demo/engine.mjs'
import {sample} from './demo/samples.mjs'

const {manifest,parts} = parseDocument(readFileSync('demo/delivery.json','utf8'))
const expected = audit(sample('clean'))
const results = {omissions:0,groupCheckMissed:0,held:0,valid:0,reproduced:0,damaged:0,rejected:0}
for (let mask=0; mask<2**parts.length-1; mask++) {
  const subset = parts.filter((_,i)=>mask & (1<<i))
  const partial = {invoice:manifest.invoice,currency:'USD',usage:[],lines:[]}
  for (const part of subset) {
    const source = manifest.files.find(f=>f.id===part.id).source
    partial[source].push(...parseDocument(part.body))
  }
  results.omissions++
  if (!audit(partial).totals.exceptions) results.groupCheckMissed++
  const receipt = await inspectDelivery({manifest,parts:subset})
  if (receipt.report === null) results.held++
}

function* orders(xs) {
  if (!xs.length) yield []
  for (const x of xs) {
    for (const rest of orders(xs.filter(y=>x!==y))) yield [x,...rest]
  }
}
for (const order of orders(parts)) {
  // Each file may be retried once. Reverse the order on replay.
  for (let mask=0; mask<2**parts.length; mask++) {
    const replay = order.filter((_,i)=>mask & (1<<i)).reverse()
    const receipt = await inspectDelivery({manifest,parts:[...order,...replay]})
    results.valid++
    assert.equal(receipt.retries,replay.length)
    assert.deepEqual(receipt.report,expected)
    results.reproduced++
  }
}
for (const part of parts) {
  for (const bad of [{...part,run:'old'},{...part,body:part.body+' '},
    {...part,body:part.body.slice(0,-1)}]) {
    for (const batch of [parts.map(x=>x===part?bad:x),[bad,...parts],[...parts,bad]]) {
      results.damaged++
      if (!(await inspectDelivery({manifest,parts:batch})).report) results.rejected++
    }
  }
}
assert.equal(results.held,results.omissions)
assert.equal(results.rejected,results.damaged)
assert.equal(results.groupCheckMissed,3)
console.log(JSON.stringify(results,null,2))
