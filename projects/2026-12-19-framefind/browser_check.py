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
<iframe title="test frame" height="960" width="WIDTH" src="./index.html"></iframe>
<iframe id="paired" title="missing match" height="960" width="WIDTH" src="./replay.html#report=243"></iframe>
<iframe id="rules" title="decision rules" height="960" width="WIDTH" src="./policies.html#report=243"></iframe>
<script>
window.onload=()=>{
  const doc=document.querySelector('iframe').contentDocument
  const get=id=>doc.getElementById(id)
  function check(ok,msg){if(!ok)throw Error(msg)}
  try {
    check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'overflow')
    const links=[...doc.querySelectorAll('nav a')]
    check(links.length===2 && links.every(a=>a.getClientRects().length),'visible project links')
    check(links.some(a=>a.href==='https://mekala27-45.github.io/writing/framefind-screenshot-search'),'case study link')
    check(links.some(a=>a.href==='https://github.com/mekala27-45/engineering-lab/tree/main/projects/2026-12-19-framefind'),'source link')
    check(get('example').options.length===180,'case count')
    check(doc.querySelectorAll('article').length===3,'initial ranking')
    get('text').click()
    check(get('status').textContent.includes('at #4 '),'text baseline')
    get('reset').click()
    check(get('status').textContent.includes('at #1 '),'restore')
    doc.querySelector('[data-case="142"]').click()
    check(get('example').value==='142' && get('status').textContent.includes('at #17 '),'stale shortcut')
    const sample=get('query').value
    const checkLinks=()=>{
      for(const [key,page] of [['scale','scale'],['policies','policies'],['remove','replay']]){
        check(get(key).getAttribute('href')==='./'+page+'.html#report=243','unexpected link to '+page)
      }
    }
    checkLinks()
    for(const [frame,picker,title,back] of [
      ['paired','pair','reportTitle','#triage'],['rules','example','query','header a']
    ]) {
      const view=document.getElementById(frame).contentDocument
      const select=view.getElementById(picker)
      check(select.value==='142' && view.getElementById('example').value==='142',frame+' wrong report')
      check(view.activeElement===select,frame+' missing focus')
      check(view.getElementById(title).textContent.includes(sample),frame+' report text changed')
      const link=view.querySelector(back)
      check(link.getAttribute('href')==='./index.html#report=243',frame+' wrong return link')
      select.value='179'
      select.dispatchEvent(new Event('change'))
      check(link.getAttribute('href')==='./index.html#report=280',frame+' stale return link')
      check(view.documentElement.scrollWidth<=view.documentElement.clientWidth,frame+' overflow')
    }
    get('target').click()
    check(get('inspect').open && get('position').textContent.includes('Rank #17 '),'known match inspection')
    check(get('trace').querySelector('circle'),'rank trace')
    get('trial').value=0
    get('trial').dispatchEvent(new Event('input'))
    check(get('position').textContent.includes('Rank #7 ') && get('weight').value==='40','isolated trial')
    get('apply').click()
    check(!get('inspect').open && get('status').textContent.includes('at #7 '),'apply inspected weight')
    get('more').click()
    check(doc.querySelectorAll('article').length===30,'expanded ranking')
    get('more').click()
    check(doc.querySelectorAll('article').length===3,'collapse ranking')
    get('example').value='142'
    get('example').dispatchEvent(new Event('change'))
    check(get('status').textContent.includes('at #17 '),'stale replay')
    get('weight').value=0
    get('weight').dispatchEvent(new Event('input'))
    check(get('status').textContent.includes('at #7 '),'slider change')
    get('query').value='edited text #report=104'
    get('query').dispatchEvent(new Event('input'))
    checkLinks()
    get('example').selectedIndex=2
    get('example').dispatchEvent(new Event('change'))
    check(get('weight').disabled,'missing image')
    doc.querySelector('article button').click()
    check(get('inspect').open && get('trial').disabled && get('apply').disabled,'missing inspection')
    get('inspect').close()
    get('query').value='<img onerror=alert(1)>'
    get('query').dispatchEvent(new Event('input'))
    check(!doc.querySelector('article,img'),'unknown input')
    get('query').value='Shipping'
    get('query').dispatchEvent(new Event('input'))
    check(doc.querySelectorAll('article').length===3,'edited query')
    check(get('target').hidden,'edited reports cannot reveal the original answer')
    check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'overflow after editing')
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
