import {scan} from './tree.mjs'

// Only synthetic archive metadata sets scope. Never parse a user's description.
function parseDeployment(value) {
  const match = typeof value === 'string' &&
    /^(desktop|tablet|mobile|kiosk|web) (west|east|north|south|central) build(1[0-3][0-9])$/.exec(value)
  if (!match) throw new TypeError('invalid deployment')
  return {client: match[1], region: match[2], build: Number(match[3])}
}

export function createTimeline(rows) {
  const groups = new Map()
  const ids = new Set()
  for (const row of rows) {
    if (!Number.isSafeInteger(row.id) || row.id < 1 || ids.has(row.id)) throw new Error('invalid history ID')
    ids.add(row.id)
    const {client, region, build} = parseDeployment(row.deployment)
    const key = client + '/' + region
    if (!groups.has(key)) groups.set(key, new Map())
    const builds = groups.get(key)
    if (!builds.has(build)) builds.set(build, [])
    builds.get(build).push(row)
  }
  const directory = new Map()
  for (const [key, builds] of groups) {
    directory.set(key, [...builds].sort(([a], [b]) => a - b))
  }

  // One small exact scan per eligible build. A global winner must be among
  // the first k of its own build, including ties resolved by ticket number.
  return (deployment, q, k = 5) => {
    if (!Number.isInteger(k) || k < 1 || k > 100) throw new RangeError('invalid history depth')
    const {client, region, build} = parseDeployment(deployment)
    const releases = []
    let eligible = 0
    for (const [version, items] of directory.get(client + '/' + region) ?? []) {
      if (version >= build) break
      const top = scan(items, q, k)
      releases.push({version, count: items.length, top})
      eligible += items.length
    }
    const top = releases.flatMap(r => r.top)
      .sort((a, b) => b.score - a.score || a.id - b.id).slice(0, k)
    return {client, region, build, eligible, releases, top}
  }
}
