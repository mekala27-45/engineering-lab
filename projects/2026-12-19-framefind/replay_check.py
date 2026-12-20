"""Exercise the shipped modules in a same-origin frame at two widths."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread

HARNESS = """<!doctype html><meta charset="utf-8">
<output id="result">waiting</output>
<iframe title="test frame" height="960" width="WIDTH" src="./replay.html"></iframe>
<script>
window.onload=()=>{
  const doc=document.querySelector('iframe').contentDocument
  const get=id=>doc.getElementById(id)
  function check(ok,msg){if(!ok)throw Error(msg)}
  try {
    check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'overflow')
    check(get('example').options.length===180,'case count')
    check(doc.querySelectorAll('article').length===3,'initial ranking')
    get('text').click()
    check(get('status').textContent.includes('at #4 '),'text baseline')
    get('reset').click()
    check(get('status').textContent.includes('at #1 '),'restore')
    get('example').value='142'
    get('example').dispatchEvent(new Event('change'))
    check(get('status').textContent.includes('at #17 '),'stale replay')
    get('weight').value=0
    get('weight').dispatchEvent(new Event('input'))
    check(get('status').textContent.includes('at #7 '),'slider change')
    get('example').selectedIndex=2
    get('example').dispatchEvent(new Event('change'))
    check(get('weight').disabled,'missing image')
    get('query').value='<img onerror=alert(1)>'
    get('query').dispatchEvent(new Event('input'))
    check(!doc.querySelector('article,img:not(#assignment)'),'unknown input')
    get('query').value='Shipping'
    get('query').dispatchEvent(new Event('input'))
    check(doc.querySelectorAll('article').length===3,'edited query')
    check(get('present').textContent.includes('Correct suggestion'),'present match')
    check(get('absent').textContent.includes('Defer to reviewer'),'absent deferred')
    get('pair').value='76'
    get('pair').dispatchEvent(new Event('change'))
    check(get('absent').textContent.includes('Screen mismatch'),'blocked other screen')
    check(get('present').textContent.includes('Correct suggestion'),'kept true match')
    check(get('cost').textContent.includes('0 false suggestions'),'same threshold')
    get('policy').value='scoreOnly'
    get('policy').dispatchEvent(new Event('change'))
    check(get('absent').textContent.includes('False suggestion'),'false positive')
    check(get('present').textContent.includes('#110'),'original ticket')
    check(get('absent').textContent.includes('#125'),'other screen')
    get('pair').value='9'
    get('pair').dispatchEvent(new Event('change'))
    get('policy').value='refitted'
    get('policy').dispatchEvent(new Event('change'))
    check(get('present').textContent.includes('False suggestion'),'wrong symptom')
    check(get('cost').textContent.includes('15 false suggestions'),'refitted cutoff')
    get('pair').value='49'
    get('pair').dispatchEvent(new Event('change'))
    check(get('present').textContent.includes('Correct suggestion'),'recovered ticket')
    get('policy').value='sameCutoff'
    get('policy').dispatchEvent(new Event('change'))
    check(get('present').textContent.includes('Defer to reviewer'),'reverted cutoff')
    get('pair').value='3'
    get('pair').dispatchEvent(new Event('change'))
    check(get('present').textContent.includes('Defer to reviewer'),'cost of screening')
    check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'pair overflow')
    function choose(id,value) {
      get(id).value=value
      get(id).dispatchEvent(new Event('change'))
    }
    check(get('require').textContent.includes('disagree'),'wrong label veto')
    check(get('candidate').textContent.includes('#128'),'wrong inventory lead')
    choose('declared','clean')
    check(get('require').textContent.includes('Correct suggestion #101'),'correct billing lead')
    choose('event','expired')
    check(get('require').textContent.includes('expired'),'freshness required')
    check(get('optional').textContent.includes('Correct suggestion #101'),'optional fallback')
    choose('declared','incorrect')
    choose('event','missing')
    check(get('optional').textContent.includes('Wrong suggestion #128'),'missing evidence')
    choose('event','conflict')
    check(get('optional').textContent.includes('Defer to reviewer'),'ambiguous capture')
    choose('event','misreported')
    check(get('require').textContent.includes('Wrong suggestion #128'),'correlated error')
    check(get('events').textContent.includes('another tab'),'timeline')
    check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'capture overflow')
    get('variation').open=true
    check(get('assignment').naturalWidth===1060,'assignment chart loaded')
    check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'chart overflow')
    document.getElementById('result').textContent='passed'
  }catch(e){document.getElementById('result').textContent=e.message}
}
</script>"""

with TemporaryDirectory() as tmp:
    root = Path(tmp) / "site"
    shutil.copytree("demo", root)
    handler = partial(SimpleHTTPRequestHandler, directory=root)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            for width in (1180, 360):
                (root / "test.html").write_text(HARNESS.replace("WIDTH", str(width)))
                url = f"http://127.0.0.1:{server.server_port}/test.html"
                result = subprocess.run(
                    ["google-chrome", "--headless", "--disable-background-networking",
                     f"--user-data-dir={tmp}/profile{width}", "--dump-dom", url],
                    capture_output=True, text=True, timeout=40,
                )
                if result.returncode or '<output id="result">passed</output>' not in result.stdout:
                    raise RuntimeError(result.stdout[:300] + result.stderr[-500:])
                print(f"Browser controls passed at {width}px")
        finally:
            server.shutdown()

subprocess.run(["python3", "offline_check.py"], check=True, timeout=90)
