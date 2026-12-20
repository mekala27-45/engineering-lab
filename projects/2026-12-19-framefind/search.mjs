import {Worker} from 'node:worker_threads'
import {pathToFileURL} from 'node:url'
import {prepare} from './demo/market.mjs'
import {openPool} from './demo/pool.mjs'

export async function createSearch(count = 30000) {
  const {rows, features, cases} = prepare(count)
  const pool = openPool((reply, fail) => {
    const worker = new Worker(new URL('./node-worker.mjs', import.meta.url))
    worker.on('message', reply).on('messageerror', fail).on('error', fail).on('exit', fail)
    return worker
  })
  try {
    await pool.load(rows.map(features.ticket))
    return {
      rows, cases, close: pool.close,
      audit(report, hits, weight = 0.4) {
        return pool.audit(features.query(report, weight), hits)
      },
      async run(report, mode = 'index', weight = 0.4) {
        const vector = features.query(report, weight)
        return pool.search(vector, 5, 5, mode)
      }
    }
  } catch (error) {
    pool.close()
    throw error
  }
}

async function main(args) {
  const check = args[0] === '--verify'
  const text = args[check ? 1 : 0]?.trim()
  if (!text || text.length > 250 || text.startsWith('--') || args.length !== (check ? 2 : 1)) {
    throw new Error('Usage: node search.mjs [--verify] "bug description up to 250 characters"')
  }
  const session = await createSearch()
  try {
    const report = {text, image: null}
    const result = await session.run(report)
    const output = {
      archive: session.rows.length, visited: result.visited, skipped: result.skipped,
      verified: null,
      hits: result.top.map(hit => ({...hit, text: session.rows[hit.id - 1].text}))
    }
    if (check) {
      const reference = await session.run(report, 'scan')
      const audit = session.audit(report, result.top)
      output.audit = {checked: audit.checked, missing: audit.missing}
      output.verified = audit.exact && reference.top.length === result.top.length &&
        reference.top.every((hit, i) => hit.id === result.top[i].id && hit.score === result.top[i].score)
      if (!output.verified) process.exitCode = 1
    }
    console.log(JSON.stringify(output, null, 2))
  } finally { session.close() }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
