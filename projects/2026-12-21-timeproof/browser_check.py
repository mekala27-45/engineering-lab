"""Run the real static replay in headless Chrome with no browser dependency."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import os
import shutil
import subprocess

HARNESS = """<!doctype html><meta charset="utf-8">
<output>waiting</output><iframe width="WIDTH" height="1000" src="./index.html"></iframe>
<script>
const frame=document.querySelector('iframe'), out=document.querySelector('output')
function test(){
 const doc=frame.contentDocument, get=id=>doc.getElementById(id)
 if(!get('asset')||get('asset').disabled){setTimeout(test,50);return}
 const check=(ok,message)=>{if(!ok)throw Error(message)}
 const fits=()=>check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'page overflow')
 const dispatch=(id,type,value)=>{const el=get(id);el.value=value;el.dispatchEvent(new Event(type))}
 try{
  check(get('asset').options.length===12,'asset count')
  check(get('policies').children.length===3,'policy count')
  check(get('audit').children.length===3&&get('bars').children.length===3,'study summary')
  check(get('conclusion').textContent.includes('381/400')&&get('conclusion').textContent.includes('269/400'),'observed numbers')
  check(!get('policies').querySelector('.good').textContent.includes('Recorded too late'),'no future data')
  check(get('offset').textContent.includes('+0h'),'initial cutoff')
  fits()
  const baseline=get('policies').innerText
  dispatch('cutoff','input',-12)
  check(get('offset').textContent.includes('−12h')&&get('policies').innerText!==baseline,'earlier cutoff')
  check(get('policies').querySelector('.good').textContent.includes('Missing'),'missing reading')
  get('reset').click()
  check(get('policies').innerText===baseline,'reset')
  dispatch('cutoff','input',10)
  check(get('offset').textContent.includes('+10h'),'later cutoff')
  get('reset').click()
  const last=get('tracks').querySelector('button:last-child')
  last.click()
  check(last.getAttribute('aria-pressed')==='true'&&get('inspection').textContent.includes(last.dataset.id),'reading inspection')
  const prior=get('status').textContent
  dispatch('asset','change',get('asset').options[1].value)
  check(get('status').textContent!==prior&&get('tracks').querySelector('button[aria-pressed=true]'),'asset selection')
  fits()
  for(const el of doc.querySelectorAll('img,script[src],link[rel=stylesheet]')){
   const url=new URL(el.src||el.href)
   check(url.origin===location.origin,'external asset')
  }
  out.textContent='passed'
 }catch(e){out.textContent=e.message}
}
frame.onload=test
</script>"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def main():
    browser = os.getenv("TIMEPROOF_CHROME") or shutil.which("google-chrome") or shutil.which("chromium")
    if not browser:
        if os.getenv("GITHUB_ACTIONS"):
            raise RuntimeError("Hosted Chrome required")
        print("Chrome unavailable; set TIMEPROOF_CHROME to run the browser checks.")
        return
    with TemporaryDirectory() as d:
        root = Path(d)/"site"
        shutil.copytree("demo",root)
        with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory=root)) as server:
            Thread(target=server.serve_forever,daemon=True).start()
            try:
                for width in (360, 1280):
                    (root/"check.html").write_text(HARNESS.replace("WIDTH",str(width)))
                    url=f"http://127.0.0.1:{server.server_port}/check.html"
                    flags=os.getenv("TIMEPROOF_CHROME_FLAGS","").split()
                    proc=subprocess.run([browser,"--headless","--disable-background-networking",
                                         f"--user-data-dir={d}/profile-{width}",
                                         "--virtual-time-budget=6000","--dump-dom",*flags,url],
                                        capture_output=True,text=True,timeout=35)
                    if proc.returncode or "<output>passed</output>" not in proc.stdout:
                        raise RuntimeError(proc.stdout[:500]+proc.stderr[-500:])
                    print(f"Timeproof browser passed at {width}px")
            finally:
                server.shutdown()


if __name__ == "__main__":
    main()
