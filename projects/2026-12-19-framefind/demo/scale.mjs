import {prepare} from './market.mjs'
import {openPool} from './pool.mjs'

const el = id => document.getElementById(id)
const put = (id, text) => { el(id).textContent = text }
const fmt = n => n.toLocaleString('en-US')
const controls = el('controls')
const wait = () => new Promise(resolve => setTimeout(resolve, 0))
let snapshot, pool

function factory(answer, fail) {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {type: 'module'})
  worker.onmessage = event => answer(event.data)
  worker.onerror = () => fail(new Error('worker error'))
  return worker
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
      pool?.close()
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
      pool = openPool(factory)
      await pool.load(vectors)
    }
    const q = snapshot.cases[el('example').selectedIndex]
    const result = await pool.search(snapshot.features.query(q, weight), 5, depth)
    paint(q, result)
    put('status', 'All four workers replied. ' + (q.image ? 'Image weight ' + (100 * weight) + '%.' : 'No screenshot. Using text only.'))
  } catch (error) {
    pool?.close()
    snapshot = null
    put('status', 'No complete result. Run again to rebuild the index. ' + error.message)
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
window.addEventListener('pagehide', () => { pool?.close(); snapshot = null })
runSearch()
