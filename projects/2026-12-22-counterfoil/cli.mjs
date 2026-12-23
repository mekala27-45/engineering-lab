import {inspectDelivery} from './demo/delivery.mjs'
import {parseDocument} from './demo/json.mjs'
import {readFileSync} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'
import {pathToFileURL} from 'node:url'
import {audit} from './demo/engine.mjs'
import {sample,scenarios} from './demo/samples.mjs'
import {replay} from './demo/reviews.mjs'

// Rebuild the report from the original fixture, never from exported totals.
export function verifyReview(bundle) {
  if (!bundle || !isDeepStrictEqual(Object.keys(bundle).sort(), ['history','report'])) {
    throw Error('Expected an exported report and history')
  }
  const mode = scenarios.find(m => bundle.report?.invoice === 'SIM-'+m)
  if (!mode) throw Error('Unknown synthetic invoice')
  const report = audit(sample(mode))
  if (!isDeepStrictEqual(report, bundle.report)) throw Error('Report differs from the fixture')
  const heads = replay(report, bundle.history)
  const counts = {open: 0, query: 0, accept: 0}
  for (const state of heads.values()) counts[state.action]++
  return {invoice: report.invoice, decisions: bundle.history.length, exceptions: heads.size, counts}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const read = path => parseDocument(readFileSync(path,'utf8'))
  try {
    const verify = args[0] === '--verify-review'
    const delivery = args[0] === '--delivery'
    if ((verify || delivery) ? args.length !== 2 : args.length > 1) {
      throw Error('Usage: node cli.mjs [invoice.json] | --verify-review export.json | --delivery batch.json')
    }
    if (delivery) {
      const receipt = await inspectDelivery(read(args[1]))
      if (!receipt.report) {
        const issues = receipt.slots.filter(s=>s.status!=='Verified').map(s=>s.id+' '+s.status)
        throw Error('Delivery held. '+issues.join(', '))
      }
      console.log(JSON.stringify(receipt,null,2))
    } else {
      const result = verify ? verifyReview(read(args[1])) : audit(args.length ? read(args[0]) : sample())
      console.log(JSON.stringify(result,null,2))
    }
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid JSON' : error.message)
    process.exitCode = 1
  }
}
