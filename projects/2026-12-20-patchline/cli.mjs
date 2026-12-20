import {sample,start} from './demo/fixture.mjs'
import {queue} from './demo/policy.mjs'
import {journal} from './journal.mjs'
import {readFileSync} from 'node:fs'

const [action='demo',file,id,actor,op,revision,request,now=start]=process.argv.slice(2)
const print=data=>console.log(JSON.stringify(data,null,2))
function run() {
  const data=sample()
  if (action==='fixture') return print(data)
  if (action==='plan') {
    const bytes=readFileSync(file)
    if (bytes.length>512000) throw new Error('snapshot too large')
    return print(queue(JSON.parse(bytes),id??start))
  }
  if (action==='demo') {
    for (const ticket of queue(data,start)) console.log(ticket.id,ticket.lane,ticket.reason)
    const j=journal(':memory:',data)
    const first={request:'r1',id:'P05',actor:'maint',op:'approve',revision:0,now:start}
    for (const cmd of [first,first,{...first,actor:'security',request:'r2',revision:1}]) {
      const {duplicate,current}=j.submit(cmd)
      console.log(cmd.id,cmd.actor,duplicate?'retry':'saved',current.status,'revision',current.revision)
    }
    return j.close()
  }
  if (!['history','record'].includes(action)||!file||!data.batches.some(b=>b.id===id))
    throw new Error('expected demo, fixture, plan FILE [UTC], history DB ID or record DB ID ACTOR OP REV REQUEST [UTC]')
  const j=journal(file,data)
  try {
    if (action==='history') print({current:j.replay(id),events:j.history(id)})
    else {
      if (!/^(0|[1-9][0-9]*)$/.test(revision)) throw new Error('invalid revision')
      print(j.submit({request,id,actor,op,revision:Number(revision),now}))
    }
  } finally { j.close() }
}
try { run() } catch(error) { console.error(error.message); process.exitCode=1 }
