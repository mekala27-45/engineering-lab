import {parseDocument} from './json.mjs'
export class InvalidHistory extends Error {}

// Replay trusted transitions only. A revision belongs to one charge group.
export function replay(report, history) {
  if (!Array.isArray(history)) throw new InvalidHistory('Expected review history')
  const heads = new Map(report.rows.filter(r => r.reason !== 'Matched')
    .map(r => [r.key, {version: 0, action: 'open'}]))
  for (const entry of history) {
    const prior = heads.get(entry?.item)
    if (!prior || Object.keys(entry).sort().join(',') !== 'action,item,version' ||
        !['open','query','accept'].includes(entry.action) ||
        entry.version !== prior.version + 1 || entry.action === prior.action) {
      throw new InvalidHistory('Invalid review history')
    }
    heads.set(entry.item, entry)
  }
  return heads
}

export function append(report, history, change) {
  const prior = replay(report, history).get(change.item)
  if (!prior || !['open','query','accept'].includes(change.action)) throw Error('Invalid decision')
  if (prior.version !== change.version || prior.action === change.action) {
    return {history, conflict: true}
  }
  const entry = {item: change.item, action: change.action, version: prior.version + 1}
  return {history: [...history, entry], conflict: false}
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('counterfoil-reviews', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('invoices')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

// Read the latest log and conditionally append inside the same transaction.
// The caller may announce success only after IndexedDB confirms the commit.
export async function browserReview(mode, report, change) {
  const db = await openDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('invoices', 'readwrite')
      const store = tx.objectStore('invoices')
      let result, failure
      tx.onabort = () => reject(failure ?? tx.error ?? Error('Review aborted'))
      tx.oncomplete = () => resolve(result)
      const read = store.get(mode)
      read.onsuccess = () => {
        try {
          const first = read.result === undefined
          const history = first
            ? parseDocument(localStorage.getItem('counterfoil:v1:' + mode) ?? '[]')
            : read.result
          if (change) result = append(report, history, change)
          else {
            replay(report, history)
            result = {history, conflict: false}
          }
          if (first || (change && !result.conflict)) store.put(result.history, mode)
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
    })
  } finally {
    db.close()
  }
}
