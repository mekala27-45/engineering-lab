// Run at the source, before any simulated transmission failures.
import {createHash} from 'node:crypto'
import {sample} from './demo/samples.mjs'

const {invoice,currency,usage,lines} = sample('clean')
const run = 'DEC-final'
const files = [], parts = []
for (const team of ['Atlas','Orbit']) {
  for (const [source,rows] of Object.entries({usage,lines})) {
    const id = team+'-'+source
    const subset = rows.filter(x=>x.team===team)
    const body = JSON.stringify(subset)
    files.push({id,source,count:subset.length,sha256:createHash('sha256').update(body).digest('hex')})
    parts.push({id,run,body})
  }
}
console.log(JSON.stringify({manifest:{run,invoice,currency,files},parts},null,2))
