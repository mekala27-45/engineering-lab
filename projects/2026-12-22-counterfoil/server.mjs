import {InvalidHistory,append,replay} from './demo/reviews.mjs'
import {parseDocument} from './demo/json.mjs'
import {DatabaseSync} from 'node:sqlite'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {audit} from './demo/engine.mjs'
import {sample,scenarios} from './demo/samples.mjs'

export const modes=scenarios
const reports=new Map(modes.map(m=>[m,audit(sample(m))]))
export function service(path) {
  const db=new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS decisions(
      seq INTEGER PRIMARY KEY, scenario TEXT, item TEXT, version INTEGER,
      action TEXT CHECK(action IN ('query','accept','open')),
      UNIQUE(scenario,item,version));`)
  const history=db.prepare('SELECT item,version,action FROM decisions WHERE scenario=? ORDER BY seq')
  const insert=db.prepare('INSERT INTO decisions(scenario,item,version,action) VALUES (?,?,?,?)')
  function decide(mode,data) {
    if(!data||Object.keys(data).sort().join(',')!=='action,item,version'||
      !Number.isSafeInteger(data.version)||data.version<0||
      !['query','accept','open'].includes(data.action)||
      !reports.get(mode).rows.some(r=>r.key===data.item&&r.reason!=='Matched')) return {code:400}
    db.exec('BEGIN IMMEDIATE')
    try {
      // Replay and insert under one writer lock. Another charge on this
      // invoice may be inconsistent even if the requested revision matches.
      const result=append(reports.get(mode),history.all(mode),data)
      if(result.conflict){
        db.exec('ROLLBACK')
        return {code:409}
      }
      const entry=result.history.at(-1)
      insert.run(mode,entry.item,entry.version,entry.action)
      db.exec('COMMIT')
      return {code:200,entries:result.history}
    } catch(e){db.exec('ROLLBACK');throw e}
  }
  const assets=new Map(['index.html','style.css','app.mjs','reviews.mjs','json.mjs','engine.mjs','samples.mjs','results.json','allocation.json','delivery.json','delivery.mjs','intake.mjs','delivery-study.json'].map(n=>['/'+n,n]))
  const server=createServer(async(req,res)=>{
    const send=(status,obj,type='application/json')=>{
      res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"})
      res.end(Buffer.isBuffer(obj)?obj:JSON.stringify(obj))
    }
    const host='127.0.0.1:'+server.address().port
    if(req.headers.host!==host||(req.headers.origin&&req.headers.origin!=='http://'+host))return send(403,{error:'origin'})
    const url=req.url==='/'?'/index.html':req.url
    try{
      if(req.method==='GET'&&assets.has(url)){
        const name=assets.get(url)
        let bytes=readFileSync(new URL('./demo/'+name,import.meta.url))
        if(name==='index.html')bytes=Buffer.from(bytes.toString().replace('<head>','<head><meta name="storage" content="sqlite">'))
        return send(200,bytes,
          name.endsWith('.mjs')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.json')?'application/json':'text/html; charset=utf-8')
      }
      const mode=/^\/review\/([a-z]+)$/.exec(url)?.[1]
      if(!reports.has(mode))return send(404,{error:'unknown fixture'})
      if(req.method==='GET'){
        const entries=history.all(mode)
        replay(reports.get(mode),entries)
        return send(200,entries)
      }
      if(req.method!=='POST')return send(405,{error:'method'})
      if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'})
      if(!req.headers['content-length']||Number(req.headers['content-length'])>2048)return send(413,{error:'body limit'})
      let raw=''
      req.setEncoding('utf8')
      for await(const part of req) raw+=part
      let data
      try{data=parseDocument(raw)}catch{return send(400,{error:'invalid JSON'})}
      const {code,entries}=decide(mode,data)
      send(code,code===200?entries:{error:code===409?'stale or repeated decision':'invalid decision'})
    }catch(error){
      send(503,{error:error instanceof InvalidHistory?'invalid review history':'store unavailable'})
    }
  })
  server.requestTimeout=5000
  server.on('close',()=>db.close())
  return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  service(process.argv[2]??':memory:').listen(8080,'127.0.0.1',()=>console.log('http://127.0.0.1:8080/'))
