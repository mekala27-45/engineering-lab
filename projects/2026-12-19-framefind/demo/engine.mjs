import {partition} from './tree.mjs'

// A shard owns one immutable sample. Initialization and search use the
// same message format in Node worker_threads and browser workers.
export function serve(send) {
  let search
  return msg => {
    if (msg.type === 'load') {
      if (search) throw new Error('snapshot already loaded')
      search = partition(msg.shard, msg.rows)
      send({type: 'ready', shard: msg.shard, size: msg.rows.length})
    } else if (msg.type === 'search' && search) {
      send(search(msg))
    } else throw new Error('unexpected message')
  }
}
