"""Run all four budgets and compare bundled and modular builds in Chrome."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread


HARNESS = """<!doctype html><meta charset="utf-8">
<output id="result">waiting</output>
<iframe title="preview" width="WIDTH" height="960" src="./PAGE"></iframe>
<script>
window.onload=()=>{
  const doc=document.querySelector('iframe').contentDocument
  const get=id=>doc.getElementById(id)
  function check(ok,msg){if(!ok)throw Error(msg)}
  function change(name,value){
    get(name).value=value
    get(name).dispatchEvent(new Event('change'))
  }
  try {
    const back=doc.querySelector('header a')
    check('PAGE'==='policies.html' ? back?.getAttribute('href')==='./index.html#report=104' : !back,'navigation')
    check(get('example').options.length===180,'expected 180 cases')
    check(get('headline').textContent.includes('4 more correct and 18 more wrong'),'default policy')
    check(get('query').textContent.includes('Popup will not close'),'featured case')
    check(get('trials').textContent.includes('Suggest · Correct'),'correct top suggestion')
    change('example','9')
    check(get('trials').querySelectorAll('.bad').length===2,'wrong on both sides')
    change('example','1')
    check(get('trials').textContent.includes('Omitted #126'),'recomputed archive')
    get('disagree').click()
    check(get('example').value!=='1','remove agreements')
    const buttons=get('budgets').querySelectorAll('button')
    check(buttons.length===4,'expected four limits')
    for(const [i,base,combined] of [[0,54,75],[1,65,87],[2,76,121],[3,91,152]]) {
      buttons[i].click()
      check(buttons[i].getAttribute('aria-pressed')==='true','active budget')
      check(get('explain').textContent.includes('suggested '+base+' tickets'),'cutoff count')
      check(get('explain').textContent.includes('suggested '+combined+'.'),'combined count')
      const picker=get('example')
      check(picker.length>0 && picker.length<180,'filtered count')
      for(const option of Array.from(picker.options)){
        change('example',option.value)
        if(back) check(back.getAttribute('href')==='./index.html#report='+(101+Number(option.value)),'filtered return link')
        const cards=Array.from(get('trials').children)
        check(cards.some(card=>{
          const [a,b]=card.querySelectorAll('strong')
          return a.textContent!==b.textContent
        }),'pair without disagreement')
      }
      check(doc.documentElement.scrollWidth<=doc.documentElement.clientWidth,'overflow')
    }
    get('disagree').click()
    check(get('example').length===180,'clear filter')
    document.getElementById('result').textContent='passed'
  }catch(e){document.getElementById('result').textContent=e.message}
}
</script>"""


def render(url, profile, expected):
    result = subprocess.run(
        ["google-chrome", "--headless", "--disable-background-networking",
         f"--user-data-dir={profile}", "--dump-dom", url],
        capture_output=True, text=True, timeout=40,
    )
    if result.returncode or expected not in result.stdout:
        raise RuntimeError(result.stdout[:520] + result.stderr[-500:])


with TemporaryDirectory() as tmp:
    root = Path(tmp) / "site"
    shutil.copytree("demo", root)
    bundle = root / "FrameFind-Policies.html"
    subprocess.run(["node", "bundle-policies.mjs", str(bundle)], check=True)
    render(bundle.as_uri(), Path(tmp) / "standalone", '<h2 id="headline">The combined rule gives 4 more')
    print("Verified the offline file with no server")
    handler = partial(SimpleHTTPRequestHandler, directory=root)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            for page in ["policies.html", bundle.name]:
                for width in (1180, 360):
                    harness = HARNESS.replace("WIDTH", str(width)).replace("PAGE", page)
                    (root / "test.html").write_text(harness, encoding="utf-8")
                    url = f"http://127.0.0.1:{server.server_port}/test.html"
                    render(url, Path(tmp) / f"profile-{page}-{width}", '<output id="result">passed</output>')
                    print(f"All budgets and disagreements passed on {page} at {width}px")
        finally:
            server.shutdown()
