// Independent implementation of the temporal SQL contract for the replay.
// Select the newest visible revision of each measurement, then the newest
// non-retracted measurement per feature.
export const policies = ['latest', 'event', 'available']
export const fields = ['vibration', 'heat']
export function select(readings, asset, decision, policy, ttl=12) {
  if (!policies.includes(policy) || !Number.isSafeInteger(decision) ||
      decision < 0 || decision > 1e9 || !Number.isSafeInteger(ttl) || ttl < 0 || ttl > 1e9)
    throw Error('invalid lookup')
  const output = {}
  for (const feature of fields) {
    const ordered = readings.filter(r => r.asset===asset && r.feature===feature &&
      r.measured>=decision-ttl && (policy==='latest'||r.measured<=decision) &&
      (policy!=='available'||r.recorded<=decision))
      .sort((a,b)=>b.measured-a.measured || b.recorded-a.recorded)
    const seen = new Set()
    output[feature] = null
    for (const row of ordered) {
      if (seen.has(row.measured)) continue
      seen.add(row.measured)
      if (row.value !== null) {
        output[feature] = row
        break
      }
    }
  }
  return output
}

export function probability(weights, rows) {
  const x = [1, ...fields.flatMap(f=>rows[f]?[(rows[f].value-50)/20,0]:[0,1])]
  const z = x.reduce((sum,value,i)=>sum+weights[i]*value,0)
  return 1/(1+Math.exp(-Math.max(-40,Math.min(40,z))))
}

export function timing(row, decision) {
  if (row===null) return 'Missing'
  if (row.measured>decision) return 'Future measurement'
  if (row.recorded>decision) return 'Recorded too late'
  return 'Known at cutoff'
}
