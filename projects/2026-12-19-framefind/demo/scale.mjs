import {sampleFromHash, sampleLink} from './sample.mjs'
import {render} from './fixtures.mjs'
import {compareScreens} from './pixel.mjs'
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

function draw(canvas, bytes) {
  const ctx = canvas.getContext('2d')
  const image = ctx.createImageData(64, 48)
  for (let i = 0; i < bytes.length; i++) {
    const v = bytes[i]
    image.data.set([v, v, v, 255], i * 4)
  }
  ctx.putImageData(image, 0, 0)
}

let inspect = null

function pressed(id, state) {
  el(id).setAttribute('aria-pressed', String(state))
}

function compareView(overlay) {
  if (!inspect) return
  const {query, pixels} = inspect
  const show = Boolean(query.image && overlay)
  pressed('side', !show)
  pressed('diff', show)
  el('difference').hidden = !show
  if (!show) return draw(el('preview'), pixels)
  const threshold = Number(el('cutoff').value)
  const mask = compareScreens(query.image, pixels, threshold)
  el('preview').getContext('2d').putImageData(new ImageData(mask.pixels, 64, 48), 0, 0)
  put('level', threshold)
  put('delta', fmt(mask.changed) + ' / 3,072 pixels marked')
}

function selectMatch(i) {
  const {hits, query, result} = inspect
  const hit = hits[i]
  const row = snapshot.rows[hit.id - 1]
  inspect.pixels = render(row.kind, row.seed)
  const rank = result.top.findIndex(other => other.id === hit.id)
  const mark = inspect.earlier ? 'Earlier result ' + (i + 1) : rank < 0 ? 'Outside index top five' : 'Index rank ' + (rank + 1)
  put('selection', 'Ticket #' + hit.id + ' · ' + mark + ' · Similarity ' + hit.score.toFixed(4))
  put('candidate', 'Ticket ' + hit.id)
  put('ticket', row.text)
  el('preview').setAttribute('aria-label', 'Selected screenshot. ' + row.text)
  for (const [j, button] of [...el('matches').querySelectorAll('button')].entries()) {
    button.setAttribute('aria-pressed', String(i === j))
  }
  compareView(Boolean(query.image) && el('diff').getAttribute('aria-pressed') === 'true')
}

function showStrip(limited) {
  if (!inspect) return
  inspect.earlier = false
  el('historyPanel').hidden = true
  el('pair').hidden = false
  el('output').hidden = el('rankMode').hidden = !inspect.result.limited
  pressed('allBuilds', true)
  pressed('previous', false)
  put('topTitle', 'Top five')
  pressed('indexed', !limited)
  pressed('limited', limited)
  renderHits(limited ? inspect.result.limited : inspect.result.top)
}

function renderHits(hits) {
  inspect.hits = hits
  const list = el('matches')
  list.replaceChildren()
  hits.forEach((hit, i) => {
    const row = snapshot.rows[hit.id - 1]
    const button = add(add(list, 'li'), 'button')
    button.type = 'button'
    button.setAttribute('aria-label', 'Rank ' + (i + 1) + ', ticket ' + hit.id + '. ' + row.text)
    const thumb = add(button, 'canvas')
    thumb.width = 64
    thumb.height = 48
    thumb.setAttribute('aria-hidden', 'true')
    draw(thumb, render(row.kind, row.seed))
    add(button, 'span', '#' + hit.id)
    button.addEventListener('click', () => selectMatch(i))
    button.addEventListener('keydown', event => {
      const step = {ArrowRight: 1, ArrowLeft: -1}[event.key]
      if (!step) return
      event.preventDefault()
      const next = (i + step + hits.length) % hits.length
      list.children[next].firstChild.focus()
      selectMatch(next)
    })
  })
  selectMatch(0)
}

function pickRelease() {
  if (!inspect?.earlier) return
  const history = inspect.history
  const selected = history.releases.find(r => r.version === Number(el('release').value))
  const hits = selected ? selected.top : history.top
  const label = selected ? 'Build ' + selected.version : 'All earlier builds'
  for (const [i, bar] of [...el('profile').children].entries()) {
    bar.classList.toggle('chosen', selected === history.releases[i])
  }
  put('peak', label + ' · Best match #' + hits[0].id + ' · ' + hits[0].score.toFixed(4))
  put('topTitle', label + ' · Top ' + hits.length)
  renderHits(hits)
}

function showEarlier() {
  if (!inspect?.history) return
  const {client, region, build, releases, eligible, top} = inspect.history
  inspect.earlier = true
  pressed('allBuilds', false)
  pressed('previous', true)
  el('historyPanel').hidden = false
  el('pair').hidden = el('historyPicker').hidden = !eligible
  el('rankMode').hidden = el('output').hidden = true
  put('historyTitle', client + ' / ' + region + ' · Before build ' + build)
  const select = el('release')
  select.replaceChildren()
  el('profile').replaceChildren()
  if (!eligible) {
    put('historyNote', 'No earlier tickets for this client and region. Switch to Entire archive to see other matches.')
    el('matches').replaceChildren()
    put('selection', '')
    return
  }
  const kept = top.filter(hit => inspect.result.top.some(other => other.id === hit.id)).length
  put('historyNote', fmt(eligible) + ' tickets in ' + releases.length +
     (releases.length === 1 ? ' earlier build.' : ' earlier builds.') + ' Filtering the global top five would keep ' + kept +
    '. Similarity alone cannot confirm a regression.')
  select.add(new Option('All earlier builds', 'all'))
  for (const release of releases) {
    select.add(new Option('Build ' + release.version, String(release.version)))
    const bar = add(el('profile'), 'span')
    bar.style.height = (100 * release.top[0].score) + '%'
  }
  put('oldest', releases[0].version)
  put('newest', releases.at(-1).version)
  pickRelease()
}

el('release').addEventListener('change', pickRelease)
el('previous').addEventListener('click', showEarlier)
el('allBuilds').addEventListener('click', () => showStrip(false))

function showInspector(query, result) {
  inspect = {query, result}
  el('stage').hidden = false
  el('scopeBar').hidden = !query.deployment
  el('rankMode').hidden = !result.limited
  el('image').hidden = !query.image
  el('empty').hidden = Boolean(query.image)
  el('diff').disabled = !query.image
  el('side').disabled = !query.image
  pressed('diff', false)
  put('source', query.id ? 'Report ' + query.id : 'Your report')
  put('description', query.text)
  if (query.image) {
    draw(el('image'), query.image)
    el('image').setAttribute('aria-label', 'Report screenshot. ' + (query.description || 'Sample attachment'))
  }
  showStrip(false)
}

el('diff').addEventListener('click', () => compareView(true))
el('side').addEventListener('click', () => compareView(false))
el('cutoff').addEventListener('input', () => compareView(true))
el('indexed').addEventListener('click', () => showStrip(false))
el('limited').addEventListener('click', () => showStrip(true))
el('settings').open = !matchMedia('(max-width:830px)').matches

function matchesAudit(hits, audit) {
  return hits.length === audit.top.length &&
    hits.every((h, i) => h.id === audit.top[i].id && h.score === audit.top[i].score)
}

function explainOmissions(audit) {
  const list = el('jump')
  list.replaceChildren()
  list.parentElement.classList.toggle('complete', audit.exact)
  const summary = audit.exact ? 'The shortcut kept all five tickets.' :
    'The shortcut left out ' + audit.missing.length + ' of the top five. Select a rank to compare its screenshot.'
  put('gapDetail', summary + ' Checked ' + fmt(audit.checked) + ' saved vectors independently of the workers.')
  for (const hit of audit.missing) {
    const button = add(list, 'button', 'Rank ' + hit.rank + ' · #' + hit.id)
    button.type = 'button'
    button.addEventListener('click', () => {
      showStrip(false)
      selectMatch(hit.rank - 1)
      el('matches').children[hit.rank - 1].firstChild.focus()
    })
  }
}

function paint(q, result, vector) {
  const {rows} = snapshot
  const {top, full, limited, visited, skipped, bounds, parts, retained, exact} = result
  const audit = searchPool.audit(vector, limited)
  if (!matchesAudit(top, audit) || !matchesAudit(full, audit)) {
    throw new Error('The saved tickets disagree with the worker rankings')
  }
  explainOmissions(audit)
  showInspector(q, result)
  inspect.history = searchPool.earlier(q.deployment, vector)
  const target = rows.find(row => row.text === q.key)
  put('target', 'Sample attachment ' + q.attachment + ' · Labeled ticket #' + target.id + ' · ' + q.key +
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
  full.forEach((hit, i) => {
    const tr = add(el('ranking'), 'tr')
    add(tr, 'th', i + 1).scope = 'row'
    for (const item of [hit, top[i], limited[i]]) {
      const cell = add(tr, 'td', item.id)
      if (!full.some(x => x.id === item.id)) cell.className = 'missed'
    }
  })
  el('output').hidden = false
}

let lastSearch = null

function invalidate() {
  lastSearch = null
  inspect = null
  el('stage').hidden = true
  el('release').replaceChildren()
  el('profile').replaceChildren()
  el('historyPanel').hidden = true
  el('output').hidden = true
  el('live').hidden = true
  put('auditResult', '')
  el('jump').replaceChildren()
  put('gapDetail', '')
}

function enableControls(enabled) {
  for (const field of controls.elements) field.disabled = !enabled
  if (enabled) {
    const custom = Boolean(el('phrase').value.trim())
    el('depth').disabled = custom
    el('attach').disabled = !custom
    el('weight').disabled = custom && !el('attach').checked
    put('run', custom ? 'Find tickets' : 'Run search')
  }
}

function showMatches(query, vector, result, elapsed) {
  lastSearch = {vector, top: result.top}
  showInspector(query, result)
  const imageNote = query.image ? 'Sample image weight ' + Math.round(vector.weight * 100) + '%.' : 'Text only.'
  put('customSummary', imageNote + ' Scored ' + fmt(result.visited) + ' of ' + fmt(snapshot.rows.length) +
    ' tickets and checked ' + fmt(result.bounds) + ' blocks in ' + elapsed.toFixed(2) +
    ' ms after indexing. Scores measure similarity.')
  put('auditResult', 'Full scan has not run.')
  el('audit').disabled = false
  el('live').hidden = false
}

el('audit').addEventListener('click', async () => {
  if (!lastSearch) return
  const {vector, top} = lastSearch
  el('audit').disabled = true
  enableControls(false)
  try {
    put('auditResult', 'Scanning every ticket…')
    const reference = await searchPool.search(vector, 5, 5, 'scan')
    const audit = searchPool.audit(vector, top)
    const same = audit.exact && matchesAudit(reference.top, audit)
    if (!same) {
      el('stage').hidden = true
      inspect = null
      lastSearch = null
    }
    put('auditResult', same ? 'All five IDs, scores and ranks match across ' +
      fmt(audit.checked) + ' tickets in the full scan and the independent check.' :
      'Mismatch. Ranking hidden. Run a fresh search.')
  } catch (error) {
    searchPool.close()
    snapshot = null
    lastSearch = null
    el('stage').hidden = true
    inspect = null
    put('auditResult', 'Check unavailable. Run a fresh search.')
  } finally {
    enableControls(true)
  }
})

async function runSearch() {
  syncSampleLink()
  invalidate()
  const text = el('phrase').value.trim()
  const size = Number(el('count').value)
  const weight = Number(el('weight').value)
  const depth = Number(el('depth').value)
  enableControls(false)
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
    const sample = snapshot.cases[el('example').selectedIndex]
    const q = text ? {text, image: el('attach').checked ? sample.image : null, description: sample.description} : sample
    let vector
    try {
      vector = snapshot.features.query(q, weight)
    } catch (error) {
      if (error.message !== 'no indexed evidence') throw error
      put('status', 'No archive terms matched. Try a screen name such as Inventory or Billing.')
      return
    }
    stopsLeft = Number(el('fault').value)
    const start = performance.now()
    const result = await searchPool.search(vector, 5, depth, text ? 'index' : 'compare')
    if (text) showMatches(q, vector, result, performance.now() - start)
    else paint(q, result, vector)
    const recovery = result.recovery
    const note = recovery
      ? 'Rebuilt worker ' + (recovery.shard + 1) + ' from ' + fmt(recovery.reloaded) +
        ' tickets. Replayed one partition and kept three replies. '
      : 'All four workers replied. '
    const imageInfo = q.image ? 'Image weight ' + (100 * weight) + '%.' : 'No screenshot. Using text only.'
    put('status', note + (text ? 'Index search complete. ' + (el('attach').checked ? imageInfo : '') : imageInfo))
  } catch (error) {
    searchPool?.close()
    snapshot = null
    put('status', 'No complete result. ' + error.message + '. Choose Normal and run again to rebuild.')
  } finally {
    enableControls(true)
  }
}

for (let i = 101; i <= 280; i++) el('example').add(new Option('Report ' + i, i))
function syncSampleLink() {
  const back = document.querySelector('header a')
  if (!back) return
  const id = Number(el('example').value)
  back.setAttribute('href', sampleLink('index', id))
  back.setAttribute('aria-label', 'Original demo for sample ' + id)
}
el('example').value = String(sampleFromHash(location.hash) ?? 101)
syncSampleLink()
function changed() {
  syncSampleLink()
  invalidate()
  enableControls(true)
  put('status', el('phrase').value.trim() ? 'Custom search uses the index only.' : 'Run search to compare the sample.')
}
controls.addEventListener('change', changed)
el('phrase').addEventListener('input', changed)
controls.addEventListener('submit', event => { event.preventDefault(); runSearch() })
window.addEventListener('pageshow', event => {
  if (event.persisted && !snapshot) runSearch()
})
window.addEventListener('pagehide', () => { invalidate(); searchPool?.close(); snapshot = null })
runSearch()
