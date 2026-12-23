import {parseDocument} from './demo/json.mjs'
import {verifyReview} from './cli.mjs'
import {service} from './server.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {once} from 'node:events'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

function exercise(){
  const frame=document.querySelector('iframe'),out=document.querySelector('output')
  const get=id=>frame.contentDocument.getElementById(id)
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  const wait=async predicate=>{
    for(let i=0;i<200;i++){
      if(predicate())return
      await new Promise(resolve=>setTimeout(resolve,25))
    }
    throw Error('Timed out '+predicate)
  }
  const fits=()=>check(frame.contentDocument.documentElement.scrollWidth<=frame.clientWidth,'overflow')
  async function run(){
    await wait(()=>get('result')?.textContent.includes('100/100'))
    check(get('storage').textContent.includes(document.body.dataset.store),'storage mode')
    check(get('net').textContent==='$0.00'&&get('items').children.length===2,'offsets')
    fits()
    get('query').click()
    await wait(()=>get('progress').textContent.startsWith('1 of'))
    get('items').lastElementChild.click()
    check(get('sources').textContent.includes('−$1.20'),'volume')
    get('accept').click()
    await wait(()=>get('history').children.length===2)
    get('open').click()
    await wait(()=>get('history').children.length===3)
    get('all').click()
    check(get('items').children.length===9,'full invoice')
    async function choose(mode){
      get('scenario').value=mode
      get('scenario').dispatchEvent(new Event('change'))
      await wait(()=>get('invoice').textContent==='SIM-'+mode.toUpperCase())
    }
    await choose('clean')
    check(get('actions').hidden&&get('all').disabled,'clean')
    await choose('split')
    check(get('splitResult').textContent.includes('16,341'),'split evidence')
    check(get('tag').textContent==='ALLOCATION'&&get('net').textContent==='$0.00','hidden split')
    check(get('sources').textContent.includes('$4.00 → $4.01')&&get('sources').textContent.includes('$3.01 → $3.00'),'redistribution')
    fits()
    get('query').click()
    await wait(()=>get('progress').textContent.startsWith('1 of 1'))
    await choose('clean')
    await choose('split')
    check(get('history').children.length===1&&get('query').disabled,'restore split')
    await choose('gap')
    check(get('tag').textContent==='MISSING LINE','missing')
    const browser=document.body.dataset.store==='browser'
    const legacy='counterfoil:v1:mixed'
    if(browser){
      const first={item:'Atlas/swift/0/input',action:'query',version:1}
      localStorage.setItem(legacy,JSON.stringify([first,first]))
      await choose('mixed')
      check(get('storage').textContent.includes('read-only')&&get('accept').disabled&&get('export').disabled,'reject corrupt history')
      localStorage.setItem(legacy,JSON.stringify([first]).replace('"version":1','"version":1.00000000000000001'))
      get('refresh').click()
      await wait(()=>!get('refresh').disabled)
      check(get('export').disabled&&get('history').children.length===0,'reject rounded legacy version')
      localStorage.setItem(legacy,JSON.stringify([first]))
      get('refresh').click()
      await wait(()=>get('history').children.length===1&&!get('accept').disabled)
      localStorage.removeItem(legacy)
      await choose('clean')
    }
    await choose('mixed')
    if(browser)check(get('history').children.length===1,'one-time import')
    check(get('net').textContent==='$4.50','mixed')
    await choose('offset')
    check(get('history').children.length===3,'restore')
    fits()
    // Two independent documents start with the same invoice snapshot.
    const peer=frame.cloneNode(false)
    document.body.append(peer)
    const other=id=>peer.contentDocument.getElementById(id)
    await wait(()=>other('result')?.textContent.includes('100/100'))
    check(other('history').children.length===3,'shared start')
    other('items').lastElementChild.click()
    get('accept').click()
    other('query').click()
    await wait(()=>!get('refresh').disabled&&!other('refresh').disabled)
    for(const view of [get,other])view('refresh').click()
    await wait(()=>[get,other].every(view=>!view('refresh').disabled&&view('history').children.length===5))
    check(get('status').textContent==='Accepted · revision 2','first charge')
    check(other('status').textContent==='Flagged · revision 3','second charge')
    other('items').firstElementChild.click()
    get('open').click()
    other('query').click()
    await wait(()=>[get,other].every(view=>!view('refresh').disabled&&view('history').children.length===6))
    check([get,other].filter(view=>view('storage').textContent.includes('newer review')).length===1,'single conflict')
    check(get('history').textContent===other('history').textContent,'identical histories')
    check(get('status').textContent===other('status').textContent,'same winner')
    // Capture the exact download bytes without writing a browser download.
    const win=frame.contentWindow, exports=[], blobs=new Map()
    const create=win.URL.createObjectURL.bind(win.URL)
    win.URL.createObjectURL=blob=>{
      const url=create(blob)
      blobs.set(url,blob)
      return url
    }
    win.HTMLAnchorElement.prototype.click=function(){
      exports.push({name:this.download,bytes:blobs.get(this.href).text()})
    }
    other('items').lastElementChild.click()
    other('accept').click()
    await wait(()=>other('history').children.length===7)
    check(get('history').children.length===6,'stale view setup')
    get('export').click()
    await wait(()=>!get('export').disabled)
    check(exports.length===0&&get('history').children.length===7,'stale export blocked')
    check(get('history').closest('details').open&&get('storage').textContent.includes('export again'),'show new decisions')
    get('export').click()
    await wait(()=>exports.length===1)
    check(get('query').disabled||get('open').disabled,'preserve current action lock')
    check(exports[0].name==='SIM-offset.json','export name')
    const raw=await exports[0].bytes
    const last=JSON.parse(raw).history.at(-1)
    check(last.item==='Orbit/deep/1/cache'&&last.action==='accept'&&last.version===4,'exported decision')
    const verified=await fetch('/test-export',{method:'POST',body:raw})
    check(verified.ok&&(await verified.json()).decisions===7,'verify exported bytes')
    // A failed read must never silently fall back to a cached download.
    const target=browser?win.IDBFactory.prototype:win
    const method=browser?'open':'fetch'
    const saved=target[method]
    target[method]=()=>{throw Error('simulated store failure')}
    try{
      get('export').click()
      await wait(()=>get('storage').textContent.includes('Export stopped'))
      check(exports.length===1&&get('export').disabled&&get('query').disabled,'no fallback on failure')
    }finally{target[method]=saved}
    get('refresh').click()
    await wait(()=>!get('export').disabled)
    check(get('history').children.length===7,'restore after failed export')
    fits()
    await wait(()=>get('deliveryResult').textContent.includes('384'))
    const receipt = value=>get('receipt').textContent.includes(value)
    check(receipt('$37.15 with no group exceptions')&&receipt('On hold'),'paired loss')
    check(get('meter').textContent==='2 / 4 verified','incomplete')
    fits()
    get('recover').click()
    await wait(()=>get('meter').textContent==='3 / 4 verified')
    check(receipt('On hold'),'still missing one file')
    get('recover').click()
    await wait(()=>receipt('Verified · $68.35'))
    check(get('recover').hidden,'no more files')
    get('restart').click()
    await wait(()=>receipt('On hold'))
    for(const [fault,reason] of [['stale','Wrong run'],['changed','Changed bytes'],['retry','1 repeated']]){
      get('fault').value=fault
      get('fault').dispatchEvent(new Event('change'))
      await wait(()=>!get('fault').disabled)
      if(fault==='retry')check(receipt(reason),'ignore replay')
      else {
        check(receipt('On hold')&&get('files').textContent.includes(reason),fault)
        get('recover').click()
        await wait(()=>receipt('Verified · $68.35'))
      }
      fits()
    }
    check(get('history').children.length===7,'delivery leaves decisions intact')
    if(!browser){
      const original=win.fetch
      for(const control of ['export','refresh']){
        win.fetch=async()=>new win.Response('{"error":"invalid review history"}',{status:503})
        try{
          get(control).click()
          await wait(()=>get('storage').textContent.includes('Invalid review history'))
          check(get('export').disabled&&get('query').disabled&&get('accept').disabled&&
            get('open').disabled&&exports.length===1,'freeze invalid invoice')
          fits()
        }finally{win.fetch=original}
        get('refresh').click()
        await wait(()=>!get('export').disabled&&get('history').children.length===7)
      }
    }
    out.textContent='pass'
  }
  run().catch(e=>{
    out.textContent=e.message+' / '+get('storage')?.textContent+' / '+get('status')?.textContent
  }).finally(()=>fetch('/finished'))
}
for(const mode of ['browser','SQLite'])for(const width of [360,1280]){
  const server=service(':memory:')
  const handler=server.listeners('request')[0]
  server.removeListener('request',handler)
  // Hold the parent load event until the frames finish. A virtual clock
  // can exhaust the polling budget while IndexedDB is still doing real I/O.
  let pending,finished=false
  server.on('request',(req,res)=>{
    if(req.url==='/test-export'&&req.method==='POST'){
      let body=''
      req.setEncoding('utf8')
      req.on('data',s=>{if(body.length<65536)body+=s})
      req.on('end',()=>{
        try{res.end(JSON.stringify(verifyReview(parseDocument(body))))}
        catch{res.writeHead(400);res.end()}
      })
      return
    }
    if(req.url==='/hold'){
      pending=res
      if(finished)res.end()
      return
    }
    if(req.url==='/finished'){
      finished=true
      pending?.end()
      res.end()
      return
    }
    if(req.url==='/test'){
      res.setHeader('Content-Type','text/html; charset=utf-8')
      res.end('<body data-store="'+mode+'"><output>waiting</output><img hidden src="/hold"><iframe width="'+width+'" height="1100" src="/"></iframe><script>('+exercise.toString()+')()</script>')
    }else if(req.url==='/'&&mode==='browser'){
      res.setHeader('Content-Type','text/html; charset=utf-8')
      res.end(readFileSync('demo/index.html'))
    }else handler(req,res)
  })
  const profile=mkdtempSync(join(tmpdir(),'cf-chrome-'))
  try{
    server.listen(0,'127.0.0.1');await once(server,'listening')
    const {stdout}=await promisify(execFile)(process.env.CHROME||'google-chrome',
      ['--headless','--disable-background-networking','--user-data-dir='+profile,
       '--dump-dom','http://127.0.0.1:'+server.address().port+'/test'],{timeout:35000})
    if(!stdout.includes('<output>pass</output>'))throw Error(stdout.slice(0,480))
    console.log('Counterfoil browser passed',mode,width,'including file loss, wrong run, altered amount and replay')
  }finally{
    server.closeAllConnections();server.close()
    rmSync(profile,{recursive:true,force:true,maxRetries:3})
  }
}
