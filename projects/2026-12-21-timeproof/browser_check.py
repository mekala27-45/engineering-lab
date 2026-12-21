"""Run the real static replay in headless Chrome with no browser dependency."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import os
import shutil
import subprocess

from service import LocalServer, Handler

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
 function alignment(delta){
  const hours=[-16,-8,0,10], plots=doc.querySelectorAll('.plot')
  const {left,width}=plots[0].getBoundingClientRect()
  check(width>0,'empty timeline')
  const aligned=(el,h)=>{
   const box=el.getBoundingClientRect()
   const expected=left+width*(h+16)/26
   check(Math.abs(box.left+box.width/2-expected)<1,el.className+' misaligned at '+h+'h')
  }
  const axis=doc.querySelectorAll('.axis .tick')
  check([...axis].map(t=>t.textContent).join(' ')==='−16h −8h 0h +10h','axis labels')
  axis.forEach((tick,i)=>aligned(tick,hours[i]))
  for(const plot of plots){
   const grid=plot.querySelectorAll('.tick')
   check(grid.length===hours.length,'grid ticks')
   grid.forEach((tick,i)=>aligned(tick,hours[i]))
   aligned(plot.querySelector('.cut'),delta)
  }
 }
 try{
  check(get('asset').options.length===12,'asset count')
  check(get('policies').children.length===3,'policy count')
  check(get('audit').children.length===3&&get('bars').children.length===3,'study summary')
  check(get('conclusion').textContent.includes('381/400')&&get('conclusion').textContent.includes('269/400'),'observed numbers')
  check(!get('policies').querySelector('.good').textContent.includes('Recorded too late'),'no future data')
  check(get('offset').textContent.includes('+0h'),'initial cutoff')
  alignment(0)
  fits()
  const baseline=get('policies').innerText
  dispatch('cutoff','input',-12)
  check(get('offset').textContent.includes('−12h')&&get('policies').innerText!==baseline,'earlier cutoff')
  check(get('policies').querySelector('.good').textContent.includes('Missing'),'missing reading')
  get('reset').click()
  check(get('policies').innerText===baseline,'reset')
  dispatch('cutoff','input',10)
  check(get('offset').textContent.includes('+10h'),'later cutoff')
  alignment(10)
  get('reset').click()
  const last=get('tracks').querySelector('button:last-child')
  last.click()
  alignment(0)
  check(last.getAttribute('aria-pressed')==='true'&&get('inspection').textContent.includes(last.dataset.id),'reading inspection')
  const prior=get('status').textContent
  dispatch('asset','change','P-0802')
  check(get('status').textContent!==prior&&get('tracks').querySelector('button[aria-pressed=true]'),'asset selection')
  // A retraction at the cutoff exposes the older reading until its 12h window expires.
  for(const [delta,value] of [[-1,'58.3 (raw)'],[0,'41.2 (old)'],[4,'41.2 (old)'],
                              [5,'no eligible reading · Missing'],[7,'79.76 (post)']]){
   dispatch('cutoff','input',delta)
   const available=get('policies').querySelector('.good')
   check(available.textContent.includes('vibration: '+value),'P-0802 vibration at '+delta+'h')
   alignment(delta)
  }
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


STREAM_HARNESS = """<!doctype html><meta charset="utf-8">
<output>waiting</output><iframe width="WIDTH" height="1000" src="./stream.html"></iframe>
<script>
const frame=document.querySelector('iframe'), out=document.querySelector('output')
function test(){
 const doc=frame.contentDocument, get=id=>doc.getElementById(id)
 if(!get('log')||get('log').children.length!==8||!get('recovery-scenario')||get('recovery-scenario').disabled){setTimeout(test,50);return}
 const check=(ok,message)=>{if(!ok)throw Error(message)}
 const fits=()=>check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'stream page overflow')
 const state=(hour,naive,online)=>check(
   get('hour').textContent==='Hour '+hour&&get('naive').textContent===naive&&get('online').textContent===online,
   'incorrect state at '+hour)
 try{
  state(1,'32','32');check(get('prev').disabled,'first boundary');fits()
  get('next').click();state(5,'66','66')
  get('next').click();state(7,'36','66')
  get('next').click();state(8,'Missing','36')
  check(get('explanation').textContent.includes('falls back to A2, measured at h1'),'retraction fallback')
  get('prev').click();state(7,'36','66')
  const buttons=get('log').querySelectorAll('button')
  buttons[5].click();state(12,'68','57')
  buttons[6].click();state(21,'Missing','57')
  const reason=get('explanation').textContent
  check(reason.includes('B3 was measured at h5 and has expired')&&
        reason.includes('C was measured at h9 and is still valid at age 12 hours'),'expiry boundary')
  fits()
  get('next').click();state(22,'Missing','Missing')
  check(get('next').disabled,'last boundary')
  check(buttons[7].getAttribute('aria-pressed')==='true','ledger selection')
  check(get('baseline-result').textContent==='641 / 3600','replay denominator')
  check(get('online-result').textContent==='0 / 3600','online parity')
  check(get('state-result').textContent==='189 / 1109','active versions')
  check(get('recovery-status').textContent.includes('Atomic: 9/9 recovered. Split commit: 0/3 recovered.'),'observed recovery summary')
  check(get('recovery-fleet').textContent.includes('0/3600 disagreements'),'durable fleet parity')
  check(get('recovery-cases').children.length===4,'four trial outcomes')
  check(get('recovery-cases').children[2].textContent.includes('0 newly accepted versions'),'postcommit retry')
  check(get('recovery-cases').children[3].textContent.includes('Retry rejected'),'split-commit failure')
  const scenario=get('recovery-scenario')
  scenario.value='TTL expiry';scenario.dispatchEvent(new Event('change'))
  check(get('recovery-cases').children[3].textContent.includes('h17'),'scenario switched')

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


RECEIPT_SCRIPT = """
const frame=document.querySelector('iframe'),out=document.querySelector('output')
const live=document.body.dataset.mode==='live'
let started=false
function test(){
 const doc=frame.contentDocument,get=id=>doc.getElementById(id)
 if(!get('steps')||get('steps').children.length!==4){setTimeout(test,50);return}
 const check=(ok,message)=>{if(!ok)throw Error(message)}
 const fits=()=>check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'receipt page overflow')
 try{
  if(live&&!started){
   if(get('live-run').hidden||get('live-run').disabled){setTimeout(test,50);return}
   get('live-run').click();started=true;setTimeout(test,50);return
  }
  if(live&&get('live-run').disabled){setTimeout(test,50);return}
  if(live)check(get('mode').textContent.includes('4 responses observed'),'live HTTP run')
  else check(get('mode').textContent.includes('Recorded HTTP trace')&&get('live-run').hidden,'static trace mode')
  const buttons=get('steps').querySelectorAll('button')
  buttons[0].click()
  check(get('receipt-prev').disabled,'first receipt boundary')
  const first=JSON.parse(get('response').textContent)
  get('receipt-next').click()
  const newer=JSON.parse(get('response').textContent)
  check(newer.cutoff>first.cutoff,'frontier advances')
  get('receipt-next').click()
  const retry=JSON.parse(get('response').textContent)
  check(retry.replayed===true&&retry.cutoff===first.cutoff&&retry.request_id===first.request_id,'old receipt recovered')
  get('receipt-next').click()
  check(get('status-code').textContent==='409'&&get('receipt-next').disabled,'conflict response')
  get('receipt-prev').click()
  check(buttons[2].getAttribute('aria-pressed')==='true','selection restored')
  check(get('receipt-matches').textContent==='16 / 16','observed retry matches')
  check(get('baseline-rejected').textContent==='16 / 16','observed baseline rejections')
  check(get('faults-recovered').textContent==='3 / 3','fault trial recovery')
  fits()
  if(!live){out.textContent='passed';return}
  // Reuse the same console after a successful run. A competing writer can
  // make our next cutoff stale, then a dropped connection can interrupt a run.
  const client=frame.contentWindow,run=get('live-run')
  const http=client.fetch.bind(client)
  const afterRun=inspect=>{
   if(run.disabled){setTimeout(()=>afterRun(inspect),20);return}
   try{inspect()}catch(e){out.textContent=e.message}
  }
  client.fetch=async(path,options)=>path==='./v1/advance'
   ?new Response(JSON.stringify({error:'feature or frontier conflict'}),{status:409})
   :http(path,options)
  run.click()
  afterRun(()=>{
   check(get('mode').textContent.includes('unexpected responses'),'flag failed writes')
   check(!get('local-note').textContent.includes('committed two'),'no false commit note')
   for(const step of get('steps').querySelectorAll('button')){
    step.click()
    check(get('result-caption').textContent.includes('Unexpected response'),'no false caption')
   }
   client.fetch=async()=>{throw Error('simulated interruption')}
   run.click()
   afterRun(()=>{
    check(get('mode').textContent.includes('failed'),'transport failure')
    check(!get('response').textContent&&!get('steps').children.length,'clear stale result')
    check(get('receipt-prev').disabled&&get('receipt-next').disabled,'disable stale navigation')
    out.textContent='passed'
   })
  })
 }catch(e){out.textContent=e.message}
}
frame.onload=test
"""

RECEIPT_HARNESS = """<!doctype html><meta charset="utf-8">
<body data-mode="MODE"><output>waiting</output><iframe width="WIDTH" height="1000" src="./receipts.html"></iframe>
<script>SCRIPT</script></body>"""


def live_handler(width):
    # Test-only routes on the actual loopback service. Scripts are external to
    # keep the production Content-Security-Policy in force.
    page = RECEIPT_HARNESS.replace("MODE", "live").replace("WIDTH", str(width)).replace(
        "<script>SCRIPT</script>", '<script src="./check.mjs"></script>')
    class LiveHarness(Handler):
        def _dispatch(self):
            if self.command == "GET" and self.path in ("/check.html", "/check.mjs"):
                self._boundary()
                if self.path.endswith(".mjs"):
                    self._send(200, RECEIPT_SCRIPT.encode(), "text/javascript; charset=utf-8")
                else:
                    self._send(200, page.encode(), "text/html; charset=utf-8")
                return
            super()._dispatch()
    return LiveHarness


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
                for name, harness in (("historical", HARNESS), ("stream", STREAM_HARNESS), ("receipt-static", RECEIPT_HARNESS.replace("MODE","recorded").replace("SCRIPT",RECEIPT_SCRIPT))):
                    for width in (360, 1280):
                        (root/"check.html").write_text(harness.replace("WIDTH",str(width)))
                        url=f"http://127.0.0.1:{server.server_port}/check.html"
                        flags=os.getenv("TIMEPROOF_CHROME_FLAGS","").split()
                        proc=subprocess.run([browser,"--headless","--disable-background-networking",
                                             f"--user-data-dir={d}/profile-{name}-{width}",
                                             "--virtual-time-budget=6000","--dump-dom",*flags,url],
                                            capture_output=True,text=True,timeout=35)
                        if proc.returncode or "<output>passed</output>" not in proc.stdout:
                            raise RuntimeError(proc.stdout[:500]+proc.stderr[-500:])
                        print(f"Timeproof {name} browser passed at {width}px")
            finally:
                server.shutdown()
        for width in (360, 1280):
            with LocalServer(0, Path(d)/f"api-{width}.sqlite", handler=live_handler(width)) as server:
                Thread(target=server.serve_forever,daemon=True).start()
                try:
                    flags=os.getenv("TIMEPROOF_CHROME_FLAGS","").split()
                    url=f"http://127.0.0.1:{server.server_port}/check.html"
                    proc=subprocess.run([browser,"--headless","--disable-background-networking",
                                         f"--user-data-dir={d}/profile-live-{width}",
                                         "--virtual-time-budget=10000","--dump-dom",*flags,url],
                                        capture_output=True,text=True,timeout=35)
                    if proc.returncode or "<output>passed</output>" not in proc.stdout:
                        raise RuntimeError(proc.stdout[:900]+proc.stderr[-500:])
                    print(f"Timeproof receipt-live browser passed at {width}px")
                finally:
                    server.shutdown()


if __name__ == "__main__":
    main()
