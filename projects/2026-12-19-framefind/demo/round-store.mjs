import {advance,readRound} from './rounds.mjs'

// Keep the revision and the choices in a single record. No async work between
// get and put: compare the revision while holding the same store transaction.
export function openRounds(factory) {
  return new Promise((resolve,reject)=>{
    const request=factory.open('framefind-review-v1',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('rounds')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      db.onversionchange=()=>db.close()
      resolve((key,round,command)=>new Promise((done,fail)=>{
        const tx=db.transaction('rounds',command?'readwrite':'readonly')
        const store=tx.objectStore('rounds')
        let result,problem
        tx.oncomplete=()=>done(result)
        tx.onabort=()=>fail(problem??tx.error??new Error('transaction aborted'))
        const get=store.get(key)
        get.onsuccess=()=>{
          try {
            result=command ? advance(round,get.result,command) :
              {state:readRound(round,get.result),conflict:false}
            if (command&&!result.conflict) store.put(result.state,key)
          } catch(error) {
            problem=error
            tx.abort()
          }
        }
      }))
    }
  })
}

// If IndexedDB cannot be opened, explicitly offer tab-only practice.
// Never silently switch stores after a failed write.
export function temporaryRounds() {
  const memory=new Map()
  return async (key,round,command)=>{
    const current=memory.get(key)
    const result=command ? advance(round,current,command) :
      {state:readRound(round,current),conflict:false}
    if (command&&!result.conflict) memory.set(key,structuredClone(result.state))
    return result
  }
}
