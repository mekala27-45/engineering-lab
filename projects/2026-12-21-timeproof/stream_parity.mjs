import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {stateAt} from './demo/stream.mjs'
const data=JSON.parse(readFileSync('demo/stream.json','utf8'))
for (let i=0;i<data.frames.length;i++) {
  const {online,naive}=stateAt(data.frames,i,data.metrics.ttl_hours)
  assert.deepEqual(online,data.frames[i].online)
  assert.deepEqual(naive,data.frames[i].naive)
}
console.log('Arrival replay: '+data.frames.length*2+' feature snapshots match Python')
