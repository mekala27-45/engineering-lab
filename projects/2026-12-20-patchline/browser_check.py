"""Check the actual static app in a same-origin frame without external packages."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import os
import shutil
import subprocess

HARNESS = """<!doctype html><meta charset="utf-8">
<output>waiting</output>
<iframe width="WIDTH" height="1200" src="./index.html"></iframe>
<script>
window.onload=()=>{
 const doc=document.querySelector('iframe').contentDocument
 const get=id=>doc.getElementById(id)
 const check=(ok,reason)=>{if(!ok) throw Error(reason)}
 const fits=()=>check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'overflow')
 const select=(id,value)=>{get(id).value=value;get(id).dispatchEvent(new Event('change'))}
 const choose=id=>doc.querySelector('[data-id="'+id+'"]').click()
 const click=id=>get(id).click()
 const has=(id,text)=>get(id).textContent.includes(text)
 try {
  check(get('list').children.length===10&&has('title','parcel'),'initial order')
  check(doc.querySelectorAll('.route').length===3,'service paths')
  fits()
  select('actor','builder')
  click('approve')
  check(has('feedback','not authorized')&&has('status','v0'),'self approval')
  select('actor','maint')
  click('approve')
  click('approve')
  check(has('feedback','already recorded')&&has('status','v1'),'repeat vote')
  select('actor','security')
  click('approve')
  check(has('status','Approved')&&get('approve').disabled,'dual approval')
  click('withdraw')
  check(has('status','Withdrawn')&&get('events').children.length===3,'withdrawal')
  choose('P06')
  check(has('lane','Split')&&get('approve').disabled&&doc.querySelectorAll('.item').length===2,'mixed batch')
  fits()
  choose('P03')
  check(has('reason','missing')&&get('approve').disabled,'missing evidence')
  choose('P02')
  check(has('reason','20 more hours'),'cooling')
  click('advance')
  check(has('lane','Routine')&&!get('approve').disabled,'time advance')
  select('filter','Cooling')
  check(get('list').children.length===1,'filter')
  click('advance')
  click('advance')
  check(get('sheet').hidden,'empty filter')
  click('reset')
  check(has('status','v0')&&!get('sheet').hidden,'restart')
  click('load')
  check(has('delta','115 more')&&has('delta','224 fewer'),'benchmark')
  check(has('outcome','3 urgent · 2 routine')&&has('baseline','2 urgent · 0 routine'),'handoff')
  check(get('planned').children.length===8&&get('greedy').children.length===8,'vote timeline')
  fits()
  check(has('impact','1 unfinished')&&get('missed').value==='3','missed security vote')
  check(get('revised').querySelectorAll('[data-phase=locked]').length===3,'frozen history')
  select('missed','7')
  check(has('impact','Routine target missed by 1')&&has('revised','Missed vote'),'routine shortage')
  select('pattern','spare')
  check(get('missed').value==='2'&&get('missed').options.length===7,'idle slot excluded')
  check(has('impact','Fixed assignments finish 1 urgent, 3 routine, 1 unfinished.'),'fixed baseline')
  check(has('impact','Replanning finishes 2 urgent, 3 routine, 0 unfinished.'),'reserve used')
  const old=get('planned').children
  const revised=get('revised').children
  check(old[0].querySelector('b').textContent===revised[0].querySelector('b').textContent,'same ticket')
  check(revised[2].dataset.phase==='missed'&&revised[4].dataset.action==='V','rescheduled finish')
  fits()
  select('pattern','open')
  check(has('baseline','4 urgent · 0 routine'),'full coverage')
  get('frontier').firstElementChild.click()
  check(get('minimum').value==='0'&&has('outcome','4 urgent · 0 routine'),'choose tradeoff')
  const first=get('availability').querySelector('select')
  first.value='X'
  first.dispatchEvent(new Event('change'))
  check(get('pattern').value==='custom'&&has('outcome','3 urgent · 1 routine'),'closed slot')
  select('minimum','8')
  check(get('proposal').hidden&&has('outcome','At most 7')&&!get('planned').children.length,'infeasible')
  check(get('disruption').hidden&&!get('revised').children.length&&!get('impact').textContent,'clear stale recovery')
  select('minimum','2')
  select('cost','10')
  check(get('availability').children.length===12&&get('pattern').value==='handoff','duration reset')
  fits()
  select('cost','20')
  check(get('availability').children.length===6&&has('outcome','2 urgent · 2 routine'),'short shift')
  check(has('chart','120 / 160')&&has('delta','89 more'),'overload')
  fits()
  click('review')
  check(!get('desk').hidden,'return to queue')
  document.querySelector('output').textContent='passed'
 } catch(e) {document.querySelector('output').textContent=e.message}
}
</script>"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    browser = shutil.which("google-chrome") or os.getenv("PATCHLINE_CHROME")
    if not browser:
        if os.getenv("GITHUB_ACTIONS"):
            raise RuntimeError("Hosted Chrome required")
        print("Chrome unavailable. Set PATCHLINE_CHROME to run the browser tests.")
        return
    with TemporaryDirectory() as tmp:
        root = Path(tmp) / "site"
        shutil.copytree("demo", root)
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=root)) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                for width in (360, 1200):
                    (root / "check.html").write_text(HARNESS.replace("WIDTH", str(width)))
                    url = f"http://127.0.0.1:{server.server_port}/check.html"
                    result = subprocess.run(
                        [browser, "--headless", "--disable-background-networking",
                         f"--user-data-dir={tmp}/profile-{width}", "--dump-dom", url],
                        capture_output=True, text=True, timeout=35,
                    )
                    if result.returncode or '<output>passed</output>' not in result.stdout:
                        raise RuntimeError(result.stdout[:350] + result.stderr[-300:])
                    print(f"Patchline browser passed at {width}px")
            finally:
                server.shutdown()


if __name__ == "__main__":
    main()
