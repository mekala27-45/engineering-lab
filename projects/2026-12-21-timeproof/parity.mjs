import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {fields,policies,select,probability,timing} from './demo/engine.mjs'

const data=JSON.parse(readFileSync(0,'utf8'))
const batches=new Map()
for(const row of data.readings) {
  const group=batches.get(row.asset)??[]
  group.push(row)
  batches.set(row.asset,group)
}
let compared=0,scores=0
for (const [i,c] of data.cases.entries()) {
  for(const policy of policies) {
    const rows=select(batches.get(c.asset),c.asset,c.decision,policy)
    assert.deepEqual(rows,data.features[policy][i])
    compared+=fields.length
    for(const f of fields) if(policy==='available'&&rows[f])
      assert.equal(timing(rows[f],c.decision),'Known at cutoff')
    assert.ok(Math.abs(probability(data.weights[policy],rows)-data.probabilities[policy][i])<1e-12)
    scores++
  }
}
console.log('SQL vs browser:',compared,'feature selections and',scores,'model probabilities matched.')
