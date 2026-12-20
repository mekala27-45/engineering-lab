import {DatabaseSync} from 'node:sqlite'
import {check,queue,compile,classify} from './demo/policy.mjs'
import {initial,transition} from './demo/review.mjs'

// Each database is bound to one immutable registry and graph snapshot.
// A changed dependency or advisory requires a fresh review database.
export function journal(file,input) {
  const snapshot=JSON.stringify(input)
  const data=JSON.parse(snapshot)
  const context=compile(data)
  const batches=new Map(data.batches.map(b=>[b.id,b]))
  queue(data,'2000-01-01T00:00:00Z') // Validate the whole snapshot once.
  function lookup(id,now) {
    check(batches.has(id),'unknown batch')
    return classify(context,batches.get(id),now)
  }
  const db=new DatabaseSync(file)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS source (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events (
      request TEXT PRIMARY KEY, batch TEXT NOT NULL, revision INTEGER NOT NULL,
      command TEXT NOT NULL, result TEXT NOT NULL, UNIQUE(batch,revision)
    ) STRICT;`)
  db.prepare('INSERT OR IGNORE INTO source VALUES (1,?)').run(snapshot)
  if (db.prepare('SELECT body FROM source').get().body!==snapshot) {
    db.close()
    throw new Error('snapshot mismatch')
  }
  const log=db.prepare('SELECT * FROM events WHERE batch=? ORDER BY revision')
  function replay(id) {
    let state=initial()
    for (const row of log.all(id)) {
      const cmd=JSON.parse(row.command)
      check(cmd.id===id&&row.revision===state.revision+1,'broken history')
      const ticket=lookup(id,cmd.now)
      state=transition(ticket,state,cmd)
      check(JSON.stringify(state)===row.result,'replay mismatch')
    }
    return state
  }
  function submit({request,id,actor,op,revision,now},beforeCommit=()=>{}) {
    check(typeof request==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(request),'invalid request')
    check(typeof id==='string'&&typeof actor==='string'&&typeof op==='string'&&
      typeof now==='string'&&Number.isSafeInteger(revision),'invalid command')
    const command=JSON.stringify({id,actor,op,revision,now})
    db.exec('BEGIN IMMEDIATE')
    try {
      const old=db.prepare('SELECT * FROM events WHERE request=?').get(request)
      if (old) {
        check(old.command===command,'request reused')
        const current=replay(id)
        db.exec('COMMIT')
        return {duplicate:true,recorded:old.revision,current}
      }
      const ticket=lookup(id,now)
      const current=transition(ticket,replay(id),{actor,op,revision,now})
      db.prepare('INSERT INTO events VALUES(?,?,?,?,?)').run(request,id,current.revision,command,JSON.stringify(current))
      beforeCommit()
      db.exec('COMMIT')
      return {duplicate:false,recorded:current.revision,current}
    } catch(error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return {submit,replay,history:id=>log.all(id),close:()=>db.close()}
}
