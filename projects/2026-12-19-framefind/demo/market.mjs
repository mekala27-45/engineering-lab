// Deterministic load generator. One distinct ticket per release, client, region,
// screen and symptom. No label or attachment quality reaches the scorer.
import {screens, failures, reports, render, random} from './fixtures.mjs'
import {pool, train} from './encoder.mjs'

function context(i) {
  const clients = ['desktop', 'tablet', 'mobile', 'kiosk', 'web']
  const regions = ['west', 'east', 'north', 'south', 'central']
  return [clients[i % 5], regions[Math.floor(i / 5) % 5], 'build' + (100 + Math.floor(i / 25))].join(' ')
}

const terms = text => [...new Set(text.toLowerCase().match(/[a-z0-9]+/g) || [])]

export function makeArchive(count) {
  if (!Number.isInteger(count) || count < 30 || count > 30000 || count % 30) {
    throw new RangeError('expected 1 to 1000 groups of 30 tickets')
  }
  const rows = [], rng = random(99187)
  for (let i = 0; i < count / 30; i++) {
    for (const screen of screens) {
      for (const [kind, symptom] of failures.entries()) {
        rows.push({deployment: context(i), text: context(i) + ' / ' + screen + ' / ' + symptom, kind,
          seed: Math.floor(rng() * 2 ** 32)})
      }
    }
  }
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[rows[i], rows[j]] = [rows[j], rows[i]]
  }
  return rows.map((row, i) => ({...row, id: i + 1}))
}

export function challenges(count) {
  const rng = random(78121)
  return reports('test').map(q => {
    const ctx = context(Math.floor(rng() * count / 30))
    return {...q, deployment: ctx, text: ctx + ' / ' + q.text, key: ctx + ' / ' + q.key}
  })
}

// Fit once on the complete snapshot so scores from different shards agree.
export function fit(rows, encode) {
  const counts = new Map()
  for (const row of rows) {
    for (const t of terms(row.text)) counts.set(t, (counts.get(t) || 0) + 1)
  }
  const words = new Map([...counts].map(([t, df], i) =>
    [t, {i, value: 1 + Math.log((1 + rows.length) / (1 + df))}]))
  function vector(text, image) {
    const v = new Float64Array(words.size + 16)
    const active = []
    for (const t of terms(text)) {
      const word = words.get(t)
      if (word) { v[word.i] = word.value; active.push(word.i) }
    }
    const norm = Math.sqrt(active.reduce((s, i) => s + v[i] ** 2, 0))
    for (const i of active) v[i] /= norm
    if (image) {
      const h = encode(pool(image))
      const length = Math.sqrt(h.reduce((s, x) => s + x * x, 0)) || 1
      h.forEach((x, i) => { v[words.size + i] = x / length })
    }
    return {v, active}
  }
  return {
    ticket: ({id, text, kind, seed, deployment}) => ({id, deployment, v: vector(text, render(kind, seed)).v}),
    query({text, image}, weight) {
      if (typeof text !== 'string' || text.length > 250 || !Number.isFinite(weight)
          || weight < 0 || weight > 1) throw new TypeError('invalid query or weight')
      const {v, active} = vector(text, image)
      if (!active.length && (!image || weight === 0)) throw new RangeError('no indexed evidence')
      return {v, active, offset: words.size, weight: image ? weight : 0}
    }
  }
}

export function prepare(count) {
  const rows = makeArchive(count)
  const model = train()
  const features = fit(rows, model.encode)
  return {rows, features, cases: challenges(count)}
}
