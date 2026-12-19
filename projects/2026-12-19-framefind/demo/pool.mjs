import {combine} from './tree.mjs'

export function openPool(factory, size = 4, timeout = 20000) {
  if (!Number.isInteger(size) || size < 1 || size > 8) throw new RangeError('bad shard count')
  const workers = [], sizes = []
  let closed = false, ready = false, pending, serial = 0

  function close(error = new Error('search cancelled')) {
    if (closed) return
    closed = true
    for (const w of workers) w.terminate()
    if (pending) {
      clearTimeout(pending.timer)
      pending.reject(error)
      pending = null
    }
  }

  function collect(shard, answer) {
    if (closed) return
    if (!pending || answer.shard !== shard || pending.replies.has(shard) ||
        (ready ? answer.request !== pending.request : answer.type !== 'ready' || answer.size !== sizes[shard])) {
      close(new Error('unexpected worker reply'))
      return
    }
    pending.replies.set(shard, answer)
    if (pending.replies.size !== size) return
    const {timer, replies, resolve, request, k, depth} = pending
    clearTimeout(timer)
    try {
      const parts = [...replies.values()].sort((a, b) => a.shard - b.shard)
      const result = ready ? {...combine(parts, request, sizes, k, depth), parts} : sizes.slice()
      ready = true
      pending = null
      resolve(result)
    } catch (e) { close(e) }
  }

  function sendAll(task, request, k, depth) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(new Error('incomplete search timed out')), timeout)
      pending = {timer, resolve, reject, replies: new Map(), request, k, depth}
      try { for (let i = 0; i < size; i++) task(i) }
      catch (e) { close(e) }
    })
  }

  return {
    close,
    async load(rows) {
      if (closed || ready || pending || rows.length < size) throw new Error('invalid snapshot')
      const bins = Array.from({length: size}, () => [])
      const ids = new Set()
      for (const row of rows) {
        if (!Number.isSafeInteger(row.id) || row.id < 1 || ids.has(row.id)) throw new Error('invalid ticket id')
        ids.add(row.id)
        bins[row.id % size].push(row)
      }
      return sendAll(i => {
        sizes[i] = bins[i].length
        const worker = factory(answer => collect(i, answer), close)
        workers.push(worker)
        worker.postMessage({type: 'load', shard: i, rows: bins[i]})
      })
    },
    async search(q, k = 5, depth = 20) {
      if (closed || !ready || pending) throw new Error('workers unavailable or busy')
      if (!Number.isInteger(k) || !Number.isInteger(depth) || k < 1 || depth < k || depth > 100) {
        throw new RangeError('bad result depth')
      }
      const request = ++serial
      return sendAll(i => workers[i].postMessage({type: 'search', q, k, depth, request}), request, k, depth)
    }
  }
}
