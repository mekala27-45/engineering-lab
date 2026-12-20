import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

// Only the named imports and declarations in this demo are supported.
// Keep separate scopes and reject new dependencies until reviewed.
const modules=['fixtures','encoder','search','screening','scope','capture','capture-cases','sample','app']
function link(read) {
  const available=new Map()
  return modules.map(name=>{
    const provided=new Set()
    const source=read('demo/'+(name==='app'?'replay':name)+'.mjs')
      .replace(/^import \{([\w, ]+)\} from '\.\/([a-z-]+)\.mjs'$/gm,(_,names,dep)=>{
        for (const member of names.split(',')) {
          if (!available.get(dep)?.has(member.trim())) throw Error('unknown dependency '+dep)
        }
        return 'const {'+names+'}=parts["'+dep+'"]'
      })
      .replace(/^export (const|function) (\w+)/gm,(_,kind,key)=>{
        provided.add(key)
        return kind+' '+key
      })
    if (/\b(import|export)\b|<\/script/i.test(source)) throw Error('unsupported source in '+name)
    available.set(name,provided)
    return 'parts["'+name+'"]=(()=>{\n'+source+'\nreturn {'+[...provided].join(',')+'}\n})();'
  }).join('\n\n')
}

function once(source,marker,replacement) {
  const pieces=source.split(marker)
  if (pieces.length!==2) throw Error('expected one '+marker)
  return pieces.join(replacement)
}

export function buildOffline(read) {
  // The hosted replay links back to the queue. Offline navigation
  // always stays within the file. No scripts or styles come from a CDN.
  let html=read('demo/replay.html').replace(/<nav aria-label="Project links">[\s\S]*?<\/nav>\n/,'')
  const css=read('demo/replay.css').replace(/^nav(?: a(?::hover)?)?\{[^\n]*\}\n/gm,'')
  const svg=read('demo/assignment.svg')
  const license=read('../../LICENSE')
  if (/<\/style|@import|url\s*\(/i.test(css) || /<script|<foreignObject|href\s*=/i.test(svg) ||
      license.includes('-->')) throw Error('unsupported embedded content')
  const rules="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "+
    "img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"
  html=once(html,'<meta charset="utf-8">','<meta charset="utf-8">\n'+
    '<meta http-equiv="Content-Security-Policy" content="'+rules+'">')
  html=once(html,'<link rel="stylesheet" href="./replay.css">','<style>\n'+css+
    '.tour{display:flex;gap:6px 18px;flex-wrap:wrap;margin:18px 0}\n'+
    '.tour a{color:var(--teal);font-weight:650;font-size:14px;padding:6px 0}\n'+
    'section:target{outline:2px solid var(--teal)}\n'+
    'section,.grid{scroll-margin-top:16px}\n'+
    'footer{font-size:14px;padding-top:18px;color:#50635f}\n'+
    'pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}\n</style>')
  html=once(html,'<script type="module" src="./replay.mjs"></script>','')
  html=once(html,'01 / ISSUE TRIAGE','OFFLINE DEMO')
  html=once(html,'<h1>','<h1 id="start">')
  html=once(html,'<p class="note"><a href="#capture">Jump to the wrong-screen replay</a></p>',
    '<nav class="tour" aria-label="Explore the offline demo">'+
    '<a href="#search">01 Try search</a><a href="#scores">02 Compare methods</a>'+
    '<a href="#missing">03 Remove the duplicate</a><a href="#capture">04 Check the screen</a></nav>'+
    '<p class="note">Start with Text only, then Reset case. Watch ticket 126 move from fourth to first.</p>')
  html=once(html,'<div class="grid">','<div class="grid" id="search">')
  html=once(html,'<section class="bench">','<section class="bench" id="scores">')
  html=once(html,'<section class="bench replay">','<section class="bench replay" id="missing">')
  html=once(html,'<a href="./assignment.svg" aria-label="Open the full event assignment chart">',
    '<a href="#variation" aria-label="Expand or shrink the assignment chart" id="zoom">')
  html=once(html,'src="./assignment.svg"','src="data:image/svg+xml,'+encodeURIComponent(svg)+'"')
  const zoom=[
    'const zoom=document.getElementById("zoom");',
    'zoom.style.display="block"; zoom.style.overflowX="auto";',
    'zoom.addEventListener("click",event=>{',
    '  event.preventDefault();',
    '  const image=document.getElementById("assignment");',
    '  image.style.width=image.style.width==="100%" ? "1060px" : "100%";',
    '});'
  ].join('\n')
  const escaped=license.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  html=once(html,'</body>', '<footer><a href="#start">Back to search</a> · Synthetic reports · No network required'+
    '<details><summary>Apache License 2.0</summary><pre>'+escaped+'</pre></details></footer>\n'+
    '<script type="module">\nconst parts=Object.create(null);\n'+link(read)+'\n'+zoom+'\n</script>\n</body>')
  if (/\b(?:src|href)="(?!#|data:image\/svg\+xml,)/i.test(html)) throw Error('external asset or link')
  return html
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const output=new URL('./FrameFind.html',import.meta.url)
  const html=buildOffline(path=>readFileSync(new URL(path,import.meta.url),'utf8'))
  writeFileSync(output,html)
}
