import {createServer} from 'node:http'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {once} from 'node:events'

const assets=new Map(['index.html','style.css','app.js','model.js','results.json'].map(name=>['/'+name,name]))
function exercise(){
  const frame=document.querySelector('iframe'),out=document.querySelector('output')
  const wait=async predicate=>{for(let i=0;i<240;i++){if(predicate())return;await new Promise(r=>setTimeout(r,25))}throw Error('timeout')}
  const run=async()=>{
    await wait(()=>frame.contentDocument?.getElementById('selfTest')?.textContent==='pass')
    const doc=frame.contentDocument,get=id=>doc.getElementById(id)
    if(doc.documentElement.scrollWidth>frame.clientWidth)throw Error('horizontal overflow')
    doc.querySelector('[data-path="model_only"]').click()
    await wait(()=>get('pathName').textContent==='Model-only resume')
    if(!get('verdict').textContent.includes('0.368'))throw Error('unsafe verdict')
    get('step').value='97';get('step').dispatchEvent(new Event('input'))
    await wait(()=>get('stepOut').textContent.includes('97'))
    doc.querySelector('[data-fault="changed-byte"]').click()
    if(!get('faultDetail').textContent.includes('SHA-256')||!get('rank1').classList.contains('bad'))throw Error('fault flow')
    doc.querySelector('[data-fault="partial-save"]').click()
    if(!get('faultDetail').textContent.includes('manifest'))throw Error('partial flow')
    if(doc.querySelectorAll('#matrix i').length!==25||get('results').children.length!==3)throw Error('evidence flow')
    const picker=get('inputCase')
    if(picker.options.length!==6||!get('countDecision').textContent.includes('allow')
      ||!get('inputDecision').textContent.includes('held at step 97'))throw Error('initial comparison')
    for(const [index,option] of Array.from(picker.options).entries()){
      picker.selectedIndex=index;picker.dispatchEvent(new Event('change'))
      const match=option.text==='Identical copy',short=option.text==='Drop the last row'
      if(!get('inputDecision').textContent.includes(match?'advanced to step 98':'held at step 97')
        ||!get('countDecision').textContent.includes(short?'block':'allow')
        ||(get('savedHash').textContent===get('nextHash').textContent)!==match
        ||get('nextRows').textContent!==(short?'1199':'1200'))throw Error('input trial '+index)
    }
    if(get('restartTrace').children.length!==3||!get('restartDecision').textContent.includes('93 steps'))throw Error('restart evidence')
    get('latestStrategy').click()
    if(get('restartTrace').children.length!==1||!get('restartDecision').textContent.includes('stopped at step 140'))throw Error('baseline restart')
    get('verifiedStrategy').click()
    if(get('restartTrace').children.length!==3||!get('restartDecision').textContent.includes('Full state matched'))throw Error('verified restart')
    if(doc.documentElement.scrollWidth>frame.clientWidth)throw Error('interaction overflow')
    out.textContent='pass';fetch('/finished')
  }
  run().catch(error=>{out.textContent=error.message;fetch('/finished')})
}

for(const width of [360,1280]){
  let pending,finished=false
  const server=createServer((request,response)=>{
    const url=request.url==='/'?'/index.html':request.url
    if(url==='/hold'){pending=response;if(finished)response.end();return}
    if(url==='/finished'){finished=true;pending?.end();response.end();return}
    if(url==='/test'){
      response.setHeader('Content-Type','text/html; charset=utf-8')
      response.end('<output>waiting</output><img hidden src="/hold"><iframe title="demo" width="'+width+'" height="1100" src="/index.html"></iframe><script>('+exercise.toString()+')()</script>')
      return
    }
    if(!assets.has(url)){response.writeHead(404);response.end();return}
    const name=assets.get(url),body=readFileSync(new URL('./demo/'+name,import.meta.url))
    response.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.json')?'application/json':'text/html; charset=utf-8')
    response.end(body)
  })
  const profile=mkdtempSync(join(tmpdir(),'shardproof-browser-'))
  try{
    server.listen(0,'127.0.0.1');await once(server,'listening')
    const address='http://127.0.0.1:'+server.address().port+'/test'
    const {stdout}=await promisify(execFile)(process.env.CHROME||'google-chrome',['--headless','--disable-gpu','--disable-background-networking','--no-sandbox','--user-data-dir='+profile,'--dump-dom',address],{timeout:35000,maxBuffer:2_000_000})
    if(!stdout.includes('<output>pass</output>'))throw Error(stdout.slice(0,600))
    console.log('Shardproof browser passed at '+width+'px with recovery, faults, six input trials, restart selection and evidence')
  }finally{
    server.closeAllConnections();server.close();rmSync(profile,{recursive:true,force:true,maxRetries:3})
  }
}
