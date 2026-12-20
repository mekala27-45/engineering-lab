import {screens} from './fixtures.mjs'
import {scoped,screenField} from './scope.mjs'

const validTime=t=>Number.isSafeInteger(t) && t>=0
const validId=id=>typeof id==='string' && id.trim().length>0

// Event time is measured in milliseconds on the capture's own clock.
// Retain only a recognized category. Never copy unknown event payloads.
export function screenAt(events,capture,maxAge=30000) {
  if (!validTime(maxAge)) throw new RangeError('invalid freshness window')
  if (!Array.isArray(events) || !validId(capture?.session) ||
      !validId(capture?.tab) || !validTime(capture?.at)) return {state:'invalid'}
  let at=-1
  const winners=new Set()
  for (const event of events) {
    if (event?.session!==capture.session || event.tab!==capture.tab) continue
    if (!validTime(event.at)) return {state:'invalid'}
    if (event.at>capture.at || event.at<at) continue
    if (event.at>at) {
      at=event.at
      winners.clear()
    }
    winners.add(screens.includes(event.screen) ? event.screen : null)
  }
  if (at===-1) return {state:'missing'}
  const age=capture.at-at
  if (age>maxAge) return {state:'stale'}
  if (winners.has(null)) return {state:'unknown'}
  if (winners.size!==1) return {state:'conflict'}
  return {state:'fresh',screen:[...winners][0],age}
}

// A second observation can veto a suggestion, never generate or rerank one.
export function review(list,text,cutoff,events,capture,mode='require') {
  if (!['require','optional'].includes(mode)) throw new RangeError('unknown mode')
  const candidate=scoped(list,text,cutoff)
  const observation=screenAt(events,capture)
  if (candidate===null) return {id:null,reason:'baseline',observation}
  if (observation.state!=='fresh') {
    // Only missing or expired context may fall back. Ambiguity always defers.
    const fallback=mode==='optional' && ['missing','stale'].includes(observation.state)
    return {id:fallback ? candidate : null,reason:fallback ? 'fallback' : observation.state,observation}
  }
  if (observation.screen!==screenField(text,'•')) return {id:null,reason:'mismatch',observation}
  return {id:candidate,reason:'confirmed',observation}
}
