import {createTimeline} from './history.mjs'
import {auditRanking} from './audit.mjs'
import {combine, verifyReply} from './tree.mjs'

// One immutable index per pool. A search may replace one missing worker once.
// Snapshot construction, malformed replies and cancellation are never retried.
export function openPool(factory, size = 4, timeout = 20000, retryLimit = 1) {
  if (!Number.isInteger(size) || size < 1 || size > 8) throw new RangeError('bad shard count')
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 60000 ||
      ![0, 1].includes(retryLimit)) throw new RangeError('invalid recovery policy')
  const vectors = new Map()
  let timeline
  const slots = [], sizes = [], bins = Array.from({length: size}, () => [])
  let closed = false, ready = false, pending, serial = 0

  function clearTimers() {
    clearTimeout(pending.timer)
    clearTimeout(pending.watchdog)
  }

  function close(error = new Error('search cancelled')) {
    if (closed) return
    closed = true
    for (const slot of slots) slot?.worker?.terminate()
    bins.length = 0
    vectors.clear()
    timeline = null
    if (pending) {
      clearTimers()
      pending.reject(error)
      pending = null
    }
  }

  function replace(shard, reason) {
    if (!ready || !pending || pending.replies.has(shard) || !retryLimit) {
      return close(new Error('worker unavailable'))
    }
    if (pending.recovery) return close(new Error('recovery budget exhausted'))
    clearTimeout(pending.watchdog)
    pending.recovery = {shard, reason, reloaded: sizes[shard]}
    const old = slots[shard]
    // Invalidate the old callbacks before terminate can emit another event.
    slots[shard] = null
    old.worker.terminate()
    try { start(shard) } catch (error) { close(error) }
  }

  function start(shard) {
    const slot = {loading: true}
    slots[shard] = slot
    const current = () => !closed && slots[shard] === slot
    slot.worker = factory(answer => {
      if (!current()) return
      try { collect(shard, slot, answer) } catch (error) { close(error) }
    }, () => {
      if (current()) replace(shard, 'failure')
    }, shard)
    slot.worker.postMessage({type: 'load', shard, rows: bins[shard]})
  }

  function collect(shard, slot, answer) {
    if (!pending || !answer || answer.shard !== shard || pending.replies.has(shard)) {
      throw new Error('unexpected worker reply')
    }
    if (slot.loading) {
      if (answer.type !== 'ready' || answer.size !== sizes[shard]) {
        throw new Error('unexpected worker initialization')
      }
      slot.loading = false
      if (ready) {
        // Only the replacement needs the original query. Healthy results stand.
        slot.worker.postMessage(pending.message)
        return
      }
    } else if (!ready || answer.request !== pending.message.request) {
      throw new Error('unexpected worker reply')
    }
    if (ready) verifyReply(answer, pending.message, vectors, size)
    pending.replies.set(shard, answer)
    if (pending.replies.size !== size) return
    const {message, replies, resolve, recovery} = pending
    const parts = [...replies.values()].sort((a, b) => a.shard - b.shard)
    const result = ready
      ? {...combine(parts, message.request, sizes, message.k, message.depth, message.mode), parts, recovery}
      : sizes.slice()
    clearTimers()
    ready = true
    pending = null
    resolve(result)
  }

  function sendAll(task, message) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(new Error('incomplete search timed out')), timeout)
      pending = {timer, resolve, reject, replies: new Map(), message, recovery: null}
      if (ready && retryLimit) {
        // Reserve the second half of the original deadline for one silent shard.
        pending.watchdog = setTimeout(() => {
          if (closed || pending?.message !== message || pending.recovery) return
          const missing = slots.map((_, i) => i).filter(i => !pending.replies.has(i))
          if (missing.length === 1) replace(missing[0], 'silence')
        }, Math.floor(timeout / 2))
      }
      try {
        for (let i = 0; i < size && !closed; i++) task(i)
      } catch (error) { close(error) }
    })
  }

  return {
    close,
    async load(rows) {
      if (closed || ready || pending || rows.length < size) throw new Error('invalid snapshot')
      const ids = new Set()
      for (const row of rows) {
        if (!Number.isSafeInteger(row.id) || row.id < 1 || ids.has(row.id)) throw new Error('invalid ticket id')
        ids.add(row.id)
      }
      const snapshot = structuredClone(rows)
      const history = snapshot.some(row => row.deployment !== undefined)
        ? createTimeline(snapshot) : null
      for (const row of snapshot) bins[row.id % size].push(row)
      if (bins.some(bin => !bin.length)) {
        bins.forEach(bin => { bin.length = 0 })
        throw new Error('empty partition')
      }
      timeline = history
      for (const row of snapshot) vectors.set(row.id, row.v)
      return sendAll(i => {
        sizes[i] = bins[i].length
        start(i)
      })
    },
    earlier(deployment, q, k = 5) {
      if (closed || !ready || pending || !timeline) throw new Error('history unavailable')
      return timeline(deployment, q, k)
    },
    audit(q, hits, k = 5) {
      if (closed || !ready || pending) throw new Error('workers unavailable or busy')
      return auditRanking(vectors, q, hits, k)
    },
    async search(q, k = 5, depth = 20, mode = 'compare') {
      if (closed || !ready || pending) throw new Error('workers unavailable or busy')
      if (!Number.isInteger(k) || !Number.isInteger(depth) || k < 1 || depth < k || depth > 100) {
        throw new RangeError('bad result depth')
      }
      if (!['compare', 'index', 'scan'].includes(mode)) throw new RangeError('invalid mode')
      const message = {type: 'search', mode, q: structuredClone(q), k, depth, request: ++serial}
      return sendAll(i => slots[i].worker.postMessage(message), message)
    }
  }
}
