import {prepare} from './market.mjs'
import {openPool} from './pool.mjs'

const el = id => document.getElementById(id)
const put = (id, text) => { el(id).textContent = text }
const fmt = n => n.toLocaleString('en-US')
const controls = el('controls')
const wait = () => new Promise(resolve => setTimeout(resolve, 0))
let snapshot, searchPool

let stopsLeft = 0

function factory(answer, fail, shard) {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {type: 'module'})
  worker.onmessage = event => answer(event.data)
  worker.onerror = worker.onmessageerror = () => fail(new Error('worker error'))
  return {
    postMessage(message) {
      worker.postMessage(message)
      if (message.type === 'search' && shard === 1 && stopsLeft > 0) {
        stopsLeft--
        worker.terminate()
        // Browser terminate() has no exit callback. Report the deliberate stop.
        queueMicrotask(() => fail(new Error('simulated worker loss')))
      }
    },
    terminate: () => worker.terminate()
  }
}

function add(where, tag, value = '') {
  const node = document.createElement(tag)
  node.textContent = value
  where.append(node)
  return node
}

function paint(q, result) {
  const {rows} = snapshot
  const {top, full, limited, visited, skipped, bounds, parts, retained, exact} = result
  const canvas = el('image')
  canvas.hidden = !q.image
  if (q.image) {
    const ctx = canvas.getContext('2d')
    const pixels = ctx.createImageData(64, 48)
    q.image.forEach((v, i) => pixels.data.set([v, v, v, 255], i * 4))
    ctx.putImageData(pixels, 0, 0)
  }
  put('report', q.text)
  put('attachment', 'Attachment · ' + q.attachment)
  const target = rows.find(row => row.text === q.key)
  put('target', 'Labeled ticket #' + target.id + ' · ' + q.key +
    (full[0].id === target.id ? ' · Ranked first' : ' · Missed at rank one'))
  put('parity', exact ? '5 / 5 exact' : 'Mismatch')
  put('skip', (100 * skipped / rows.length).toFixed(1) + '%')
  put('retain', retained + ' / 5')
  put('cost', fmt(visited) + ' of ' + fmt(rows.length) + ' tickets scored, plus ' + fmt(bounds) + ' block checks.')
  el('bars').replaceChildren()
  for (const part of parts) {
    const total = part.visited + part.skipped
    add(el('bars'), 'div', 'Worker ' + (part.shard + 1) + ' · ' + fmt(part.visited) + ' of ' + fmt(total))
    const track = add(el('bars'), 'div')
    track.className = 'track'
    add(track, 'div').style.width = (100 * part.visited / total) + '%'
  }
  el('ranking').replaceChildren()
  el('hits').replaceChildren()
  full.forEach((hit, i) => {
    const tr = add(el('ranking'), 'tr')
    add(tr, 'th', i + 1).scope = 'row'
    for (const item of [hit, top[i], limited[i]]) {
      const cell = add(tr, 'td', item.id)
      if (!full.some(x => x.id === item.id)) cell.className = 'missed'
    }
    const line = add(el('hits'), 'div')
    add(line, 'b', '#' + hit.id + ' · ' + hit.score.toFixed(4))
    add(line, 'span', rows[hit.id - 1].text)
  })
  el('output').hidden = false
}

async function runSearch() {
  el('output').hidden = true
  const size = Number(el('count').value)
  const weight = Number(el('weight').value)
  const depth = Number(el('depth').value)
  for (const field of controls.elements) field.disabled = true
  try {
    if (snapshot?.rows.length !== size) {
      searchPool?.close()
      put('status', 'Training and indexing ' + fmt(size) + ' tickets…')
      await wait()
      snapshot = prepare(size)
      const vectors = []
      for (const row of snapshot.rows) {
        vectors.push(snapshot.features.ticket(row))
        if (row.id % 1500 === 0) {
          put('status', 'Encoded ' + fmt(row.id) + ' of ' + fmt(size) + ' tickets…')
          await wait()
        }
      }
      searchPool = openPool(factory)
      await searchPool.load(vectors)
    }
    const q = snapshot.cases[el('example').selectedIndex]
    stopsLeft = Number(el('fault').value)
    const result = await searchPool.search(snapshot.features.query(q, weight), 5, depth)
    paint(q, result)
    const recovery = result.recovery
    const note = recovery
      ? 'Rebuilt worker ' + (recovery.shard + 1) + ' from ' + fmt(recovery.reloaded) +
        ' tickets. Replayed one partition and kept three replies. '
      : 'All four workers replied. '
    put('status', note + (q.image ? 'Image weight ' + (100 * weight) + '%.' : 'No screenshot. Using text only.'))
  } catch (error) {
    searchPool?.close()
    snapshot = null
    put('status', 'No complete result. ' + error.message + '. Choose Normal and run again to rebuild.')
  } finally {
    for (const field of controls.elements) field.disabled = false
  }
}

for (let i = 101; i <= 280; i++) el('example').add(new Option('Report ' + i, i))
controls.addEventListener('change', () => {
  el('output').hidden = true
  put('status', 'Settings changed. Run search to compare.')
})
controls.addEventListener('submit', event => { event.preventDefault(); runSearch() })
window.addEventListener('pagehide', () => { searchPool?.close(); snapshot = null })
runSearch()
