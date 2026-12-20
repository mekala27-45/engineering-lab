"""Run a review round with two independent views of one IndexedDB store."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread
import shutil
import subprocess

# As in scale_check.py, keep --dump-dom waiting for asynchronous browser work.
PAGE = """<!doctype html><meta charset="utf-8">
<output id="verdict">waiting</output>
<iframe width="WIDTH" height="1220" title="first"></iframe>
<iframe width="WIDTH" height="1220" title="second"></iframe>
<script>
const [a,b]=document.querySelectorAll('iframe')
const doc=f=>f.contentDocument
const get=(f,id)=>doc(f).getElementById(id)
const check=(ok,msg)=>{if(!ok) throw Error(msg)}
const wait=()=>new Promise(resolve=>setTimeout(resolve,25))
async function ready(f,n) {
  for (let i=0;i<300;i++) {
    if(doc(f)?.body?.dataset.revision===String(n)) return
    await wait()
  }
  throw Error('revision '+n+' not available: '+get(f,'notice')?.textContent)
}
async function openView(f,n) {
  await new Promise(resolve=>{f.onload=resolve;f.src='./practice.html'})
  await ready(f,n)
}
const click=(f,id)=>get(f,id).click()
const change=(f,id,value)=>{
  get(f,id).value=value
  get(f,id).dispatchEvent(new Event('change'))
}
const fits=f=>check(doc(f).documentElement.scrollWidth<=doc(f).documentElement.clientWidth,'horizontal overflow')
async function verify() {
  try {
    await Promise.all([openView(a,0),openView(b,0)])
    check(get(a,'storage').textContent.includes('Saved in this browser'),'persistent mode')
    check(get(a,'candidate').length===29 && get(a,'batch').length===15,'trial shape')
    check(get(a,'number').textContent.includes('131') && get(a,'undo').disabled,'initial progress')
    check(get(a,'link').textContent==='Link #120','first ranking')
    click(a,'next')
    check(get(a,'candidate').selectedIndex===1,'next candidate')
    click(a,'prev')
    check(get(a,'candidate').selectedIndex===0,'previous candidate')
    change(a,'candidate','28')
    check(get(a,'next').disabled,'end of list')
    fits(a)

    // Race two commands with the same expected revision. Exactly one may win.
    click(a,'fresh')
    click(b,'hold')
    await Promise.all([ready(a,1),ready(b,1)])
    const stale=f=>get(f,'notice').textContent.includes('Another tab')
    check(stale(a)!==stale(b),'expected one conflict')
    check([a,b].every(f=>get(f,'number').textContent.includes('104')),'lost or doubled decision')
    await openView(a,1)
    check(!get(a,'undo').disabled && get(a,'done').textContent==='1 / 12','resume')
    click(a,'undo')
    await ready(a,2)
    click(b,'link')
    await ready(b,2)
    check(stale(b)&&get(b,'done').textContent==='0 / 12','stale write after undo')

    for(let n=0;n<12;n++) {
      check(get(a,'results').hidden&&!get(a,'log').children.length,'early reveal')
      click(a,'link')
      await ready(a,n+3)
    }
    check(get(a,'desk').hidden&&!get(a,'results').hidden,'final reveal')
    check(get(a,'log').children.length===12,'result count')
    check(get(a,'totals').textContent.includes('Your decisions · 5 / 12 correct'),'review accuracy')
    check(get(a,'totals').textContent.includes('7 wrong links'),'false links')
    check(get(a,'log').querySelector('a').getAttribute('href')==='./index.html#report=131','report link')
    fits(a)
    change(a,'batch','1')
    await ready(a,0)
    check(get(a,'log').children.length===0 && get(a,'totals').textContent==='','old answers persisted')
    click(a,'hold')
    await ready(a,1)
    change(a,'batch','0')
    await ready(a,14)
    click(a,'reset')
    get(a,'confirm').querySelector('button').click()
    await wait()
    check(get(a,'done').textContent==='12 / 12','cancel reset')
    click(a,'reset')
    click(a,'erase')
    await ready(a,15)
    check(get(a,'done').textContent==='0 / 12','reset')
    change(a,'batch','1')
    await ready(a,1)
    check(get(a,'done').textContent==='1 / 12','other batch changed')
    document.getElementById('verdict').textContent='passed'
  } catch(error) {
    document.getElementById('verdict').textContent=error.message
  } finally {await fetch('/done')}
}
verify()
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
    for width in (1180, 360):
        html = PAGE.replace("WIDTH", str(width))
        (root / "check.html").write_text(html, encoding="utf-8")
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=root)) as server:
            server.done = Event()
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                url = f"http://127.0.0.1:{server.server_port}/check.html"
                response = subprocess.run(
                    ["google-chrome", "--headless", "--disable-background-networking",
                     f"--user-data-dir={tmp}/practice{width}", "--dump-dom", url],
                    capture_output=True, text=True, timeout=50,
                )
                if response.returncode or '<output id="verdict">passed</output>' not in response.stdout:
                    raise RuntimeError(response.stdout[:350] + response.stderr[-350:])
                print(f"Concurrent review, resume, scoring and reset passed at {width}px")
            finally:
                server.done.set()
                server.shutdown()
