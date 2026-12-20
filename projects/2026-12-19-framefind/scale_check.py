"""Exercise the real module workers at desktop and phone widths in Chrome."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread
import shutil
import subprocess

# Keep the parent load pending while the iframe initializes four real workers.
# The test explicitly releases the HTTP barrier on completion or failure.
PAGE = """<!doctype html><meta charset="utf-8">
<output id="verdict">waiting</output>
<iframe width="WIDTH" height="1400" src="ENTRY"></iframe>
<script>
const frame = document.querySelector('iframe')
const wait = () => new Promise(resolve => setTimeout(resolve, 40))
const check = (ok, why) => { if (!ok) throw new Error(why) }
frame.onload = async () => {
  const doc = frame.contentDocument
  const get = id => doc.getElementById(id)
  const idle = async () => {
    for (let i = 0; i < 450 && get('count').disabled; i++) await wait()
    check(!get('output').hidden, get('status').textContent)
    check(get('parity').textContent === '5 / 5 exact', 'index diverged')
    check(doc.querySelectorAll('.track').length === 4, 'worker bars')
    check(doc.querySelectorAll('tbody tr').length === 5, 'rank rows')
    check(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth, 'overflow')
  }
  try {
    await idle()
    check(get('retain').textContent === '3 / 5', 'default shortlist')
    check(doc.querySelectorAll('.missed').length === 2, 'miss markers')
    const rows = () => get('ranking').textContent
    const expected = rows()
    const buttons = () => [...doc.querySelectorAll('#matches button')]
    const rankIDs = column => [...get('ranking').rows].map(r => '#' + r.cells[column].textContent).join()
    const strip = () => buttons().map(b => b.textContent).join()
    check(strip() === rankIDs(2), 'index thumbnails')
    const before = get('preview').toDataURL()
    get('diff').click()
    check(!get('difference').hidden && get('preview').toDataURL() !== before, 'change overlay')
    get('cutoff').value = '255'
    get('cutoff').dispatchEvent(new Event('input'))
    check(get('level').textContent === '255' && get('delta').textContent.startsWith('0 /'), 'threshold')
    get('side').click()
    check(get('preview').toDataURL() === before && rows() === expected, 'overlay changed ranking')
    buttons()[0].dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowLeft'}))
    check(doc.activeElement === buttons()[4] && buttons()[4].getAttribute('aria-pressed') === 'true', 'keyboard selection')
    buttons()[1].click()
    check(get('candidate').textContent.endsWith(buttons()[1].textContent.slice(1)), 'wrong preview')
    get('limited').click()
    check(strip() === rankIDs(3), 'shortcut thumbnails')
    const jumps = [...get('jump').querySelectorAll('button')]
    check(jumps.length === 2 && get('gapDetail').textContent.includes('30,000'), 'missing independent audit')
    const correct = rankIDs(1).split(',')
    const omitted = correct.filter(id => !strip().split(',').includes(id))
    check(omitted.join() === '#15269,#5080', 'report 101 regression')
    for (const [i, button] of jumps.entries()) {
      check(button.textContent.endsWith(omitted[i]), 'wrong omission')
      check(button.offsetHeight >= 44, 'small omission target')
      button.click()
      const selected = buttons()[correct.indexOf(omitted[i])]
      check(strip() === rankIDs(2) && doc.activeElement === selected, 'omitted ticket focus')
      check(selected.getAttribute('aria-pressed') === 'true', 'omitted ticket selection')
      check(get('selection').textContent.includes(omitted[i]), 'wrong ticket detail')
    }
    get('indexed').click()
    check(strip() === rankIDs(2), 'index reset')
    get('previous').click()
    check(!get('historyPanel').hidden && get('output').hidden, 'history view')
    check(get('historyNote').textContent.includes('600 tickets in 20 earlier builds'), 'scope size')
    check(get('historyNote').textContent.includes('keep 0'), 'post-filter count')
    check(strip() === '#3457,#17561,#29274,#17308,#11853', 'history top five')
    check(get('release').options.length === 21 && get('profile').children.length === 20, 'release series')
    get('release').value = '119'
    get('release').dispatchEvent(new Event('change', {bubbles:true}))
    check(strip().startsWith('#11853,') && get('ticket').textContent.includes('mobile north build119'), 'wrong build')
    check(doc.querySelectorAll('#profile .chosen').length === 1, 'build highlight')
    check(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth, 'release overflow')
    buttons()[4].click()
    check(get('ticket').textContent.includes('mobile north build119'), 'scope escaped')
    get('allBuilds').click()
    check(!get('output').hidden && strip() === rankIDs(2), 'restore global view')
    get('evidence').open = true
    check(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth, 'expanded overflow')
    const bounds = id => get(id).getBoundingClientRect()
    check(bounds('image').width > 90 && bounds('preview').width > 90, 'unusable images')
    check(bounds('image').right <= bounds('preview').left, 'overlapping previews')
    check(buttons().length === 5 && buttons().every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44), 'touch targets')
    const typeQuery = text => {
      get('phrase').value = text
      get('phrase').dispatchEvent(new Event('input', {bubbles:true}))
    }
    const done = async () => {
      for (let i = 0; i < 300 && get('count').disabled; i++) await wait()
      check(!get('count').disabled, 'custom search timed out')
    }
    typeQuery('mobile north build120 Inventory loading bars never finish')
    get('run').click()
    await done()
    check(get('output').hidden && !get('live').hidden, 'expected index only')
    check(get('scopeBar').hidden && !get('release').options.length, 'custom scope leak')
    check(!get('jump').children.length && !get('gapDetail').textContent, 'stale omissions')
    check(get('matches').children.length === 5, 'five matches')
    check(get('diff').disabled && !get('empty').hidden && get('rankMode').hidden, 'text-only preview')
    check(get('matches').firstChild.textContent.includes('#11121'), 'wrong first ticket')
    check(get('auditResult').textContent.includes('has not run'), 'premature validation')
    get('audit').click()
    await done()
    check(get('auditResult').textContent.includes('ranks match across 30,000'), 'audit failed')
    typeQuery('xyzzyzzzz')
    check(get('live').hidden && !get('auditResult').textContent, 'stale audit')
    get('run').click()
    await done()
    check(get('live').hidden && get('status').textContent.includes('No archive terms'), 'empty evidence')
    typeQuery('<img src=x onerror=alert(1)> Inventory')
    get('attach').click()
    get('fault').value = '1'
    get('run').click()
    await done()
    check(get('description').children.length === 0 && get('description').textContent.startsWith('<img'), 'unsafe rendering')
    check(get('customSummary').textContent.includes('image weight 40%'), 'sample attachment')
    check(get('status').textContent.includes('Rebuilt worker 2'), 'index recovery failed')
    get('audit').click()
    await done()
    check(get('auditResult').textContent.includes('ranks match'), 'recovered audit failed')
    check(doc.documentElement.scrollWidth <= doc.documentElement.clientWidth, 'custom overflow')
    typeQuery('')
    get('fault').value = '1'
    get('run').click()
    await idle()
    check(get('status').textContent.includes('Rebuilt worker 2 from 7,500'), 'no recovery')
    check(rows() === expected, 'changed ranking after recovery')
    get('fault').value = '2'
    get('run').click()
    for (let i = 0; i < 250 && get('count').disabled; i++) await wait()
    check(get('output').hidden && get('status').textContent.includes('budget exhausted'), 'partial ranking')
    get('fault').value = '0'
    get('depth').value = '5'
    get('weight').value = '0'
    get('weight').dispatchEvent(new Event('change', {bubbles:true}))
    check(get('output').hidden, 'stale result')
    get('run').click()
    await idle()
    check(get('retain').textContent === '5 / 5', 'text parity')
    check(!get('jump').children.length && get('gapDetail').textContent.includes('kept all five'), 'false omission')
    get('example').value = '127'
    get('run').click()
    await idle()
    get('previous').click()
    check(get('pair').hidden && get('historyPicker').hidden && !buttons().length, 'empty release fallback')
    check(get('historyNote').textContent.includes('No earlier tickets'), 'empty release message')
    get('allBuilds').click()
    check(!get('pair').hidden && buttons().length === 5, 'recover from empty history')
    get('count').value = '3000'
    get('example').value = '103'
    get('weight').value = '0.4'
    get('run').click()
    await idle()
    check(get('cost').textContent.includes('3,000 tickets'), 'wrong snapshot')
    check(get('description').textContent.includes('Returns'), 'wrong report')
    const back = doc.querySelector('header a')
    if (back) {
      const visit = async link => {
        const loaded = new Promise(resolve => { frame.onload = resolve })
        link.click()
        await loaded
        return frame.contentDocument
      }
      check(back.getAttribute('href') === './index.html#report=103', 'incorrect return link')
      const original = await visit(back)
      const picker = original.getElementById('example')
      check(picker.value === '2', 'lost report when opening original')
      picker.value = '142'
      picker.dispatchEvent(new Event('change'))
      const box = original.getElementById('query')
      box.value = 'example edit'
      box.dispatchEvent(new Event('input'))
      const jump = original.getElementById('scale')
      check(jump.getAttribute('href') === './scale.html#report=243', 'edit leaked or wrong report')
      const large = await visit(jump)
      for (let i = 0; i < 300 && large.getElementById('stage').hidden; i++) await wait()
      check(large.getElementById('source').textContent === 'Report 243', 'lost sample on return')
      check(large.getElementById('target').textContent.includes('stale'), 'wrong attachment')
      check(large.getElementById('phrase').value === '', 'edit crossed views')
    } else {
      check(frame.src.includes('FrameFind-Scale.html'), 'missing sample navigation')
    }
    document.getElementById('verdict').textContent = 'passed'
  } catch(e) {
    document.getElementById('verdict').textContent = e.message
  } finally { await fetch('/done') }
}
</script>
<img alt="" src="/barrier">"""

class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path in ('/barrier', '/done'):
            if self.path == '/barrier':
                self.server.done.wait(32)
            else:
                self.server.done.set()
            self.send_response(204)
            self.end_headers()
        else:
            super().do_GET()

    def log_message(self, *args):
        pass

with TemporaryDirectory() as tmp:
    root = Path(tmp) / "site"
    shutil.copytree("demo", root)
    shutil.copy("FrameFind-Scale.html", root)
    for entry, width in (("scale.html", 1180), ("scale.html", 360),
                         ("FrameFind-Scale.html", 1180), ("FrameFind-Scale.html", 360)):
        html = PAGE.replace("WIDTH", str(width)).replace("ENTRY", entry)
        (root / "check.html").write_text(html)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=root)) as server:
            server.done = Event()
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                url = f"http://127.0.0.1:{server.server_port}/check.html"
                response = subprocess.run(
                    ["google-chrome", "--headless", "--disable-background-networking",
                     f"--user-data-dir={tmp}/profile{entry}{width}", "--dump-dom", url],
                    capture_output=True, text=True, timeout=50,
                )
                if response.returncode or '<output id="verdict">passed</output>' not in response.stdout:
                    raise RuntimeError(response.stdout[:350] + response.stderr[-350:])
                print(f"FrameFind {entry} navigation, comparison and recovery controls passed at {width}px")
            finally:
                server.done.set()
                server.shutdown()
