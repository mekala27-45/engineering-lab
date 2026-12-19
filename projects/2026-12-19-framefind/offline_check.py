"""Load the download from disk in isolation and exercise its controls."""
from html import escape
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

# A srcdoc frame gives the parent access to the unmodified app at a phone
# width without disabling browser origin checks for local files.
HARNESS = """<!doctype html><meta charset="utf-8">
<output id="offline">waiting</output>
<iframe width="360" height="860" title="Offline FrameFind" srcdoc="DOCUMENT"></iframe>
<script>
window.addEventListener('load',()=>{
  const result=document.getElementById('offline')
  try {
    const frame=document.querySelector('iframe')
    const doc=frame.contentDocument
    const get=id=>doc.getElementById(id)
    function check(ok,step){if(!ok)throw Error(step)}
    function select(id,value) {
      get(id).value=value
      get(id).dispatchEvent(new Event('change'))
    }
    const fits=()=>doc.documentElement.scrollWidth<=doc.documentElement.clientWidth
    check(fits() && get('example').options.length===180,'initial view')
    check(get('status').textContent.includes('at #1 '),'initial match')
    get('text').click()
    check(get('status').textContent.includes('at #4 '),'text only')
    get('reset').click()
    check(get('status').textContent.includes('at #1 '),'reset')
    select('example','142')
    check(get('status').textContent.includes('at #17 '),'stale case')
    select('pair','76')
    check(get('absent').textContent.includes('Screen mismatch'),'screen check')
    select('policy','scoreOnly')
    check(get('absent').textContent.includes('False suggestion'),'missing target')
    select('event','misreported')
    check(get('require').textContent.includes('Wrong suggestion #128'),'shared mistake')
    get('variation').open=true
    check(get('assignment').naturalWidth===1060,'chart asset')
    get('zoom').click()
    check(get('zoom').scrollWidth>get('zoom').clientWidth && fits(),'zoom in')
    get('zoom').click()
    check(get('zoom').scrollWidth===get('zoom').clientWidth && fits(),'zoom out')
    check(frame.contentWindow.performance.getEntriesByType('resource')
      .every(e=>e.name.startsWith('data:')),'unexpected resource')
    result.textContent='passed'
  } catch(error) {result.textContent=error.message}
})
</script>"""


def dump(file, profile, size):
    run = subprocess.run(
        ['google-chrome', '--headless', '--disable-background-networking',
         f'--window-size={size}', f'--user-data-dir={profile}',
         '--dump-dom', file.as_uri()],
        capture_output=True, text=True, timeout=40,
    )
    if run.returncode:
        raise RuntimeError(run.stderr[-500:])
    return run.stdout


with TemporaryDirectory() as tmp:
    root = Path(tmp)
    page = root / 'FrameFind.html'
    page.write_bytes(Path('FrameFind.html').read_bytes())
    output = dump(page, root / 'desktop', '1180,960')
    for marker in ['Known match at #1 (text alone #4)', '130 / 180',
                   '112 / 180', '80 / 180', 'Duplicate removed · 29 tickets',
                   'The reported screen and captured screen disagree.']:
        if marker not in output:
            raise RuntimeError('Direct file check failed on ' + marker)
    print('Offline file opened at 1180px with all three benchmarks and the event replay.')
    harness = root / 'controls.html'
    harness.write_text(HARNESS.replace('DOCUMENT', escape(page.read_text(encoding='utf8'))),
                       encoding='utf8')
    output = dump(harness, root / 'mobile', '800,960')
    if '<output id="offline">passed</output>' not in output:
        raise RuntimeError('Offline interaction failed. ' + output[:240])
    print('Offline controls passed at 360px with no external resource entries.')
