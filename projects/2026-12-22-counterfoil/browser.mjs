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
    await choose('gap')
    check(get('tag').textContent==='MISSING LINE','missing')
    await choose('mixed')
    check(get('net').textContent==='$4.50','mixed')
    await choose('offset')
    check(get('history').children.length===3,'restore')
    fits()
    out.textContent='pass'
  }
  run().catch(e=>{out.textContent=e.message})
}
for(const mode of ['browser','SQLite'])for(const width of [360,1280]){
  const server=service(':memory:')
  const handler=server.listeners('request')[0]
  server.removeListener('request',handler)
  server.on('request',(req,res)=>{
    if(req.url==='/test'){
      res.setHeader('Content-Type','text/html; charset=utf-8')
      res.end('<body data-store="'+mode+'"><output>waiting</output><iframe width="'+width+'" height="1100" src="/"></iframe><script>('+exercise.toString()+')()</script>')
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
       '--virtual-time-budget=15000','--dump-dom','http://127.0.0.1:'+server.address().port+'/test'],{timeout:35000})
    if(!stdout.includes('<output>pass</output>'))throw Error(stdout.slice(0,480))
    console.log('Counterfoil browser passed',mode,width)
  }finally{
    server.closeAllConnections();server.close()
    rmSync(profile,{recursive:true,force:true,maxRetries:3})
  }
}
