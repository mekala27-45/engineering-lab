import {screens} from './fixtures.mjs'
import {fitCutoff,measure,suggest} from './screening.mjs'

// The field before the separator is the only screen declaration. A symptom
// mentioning another screen must never supply or override that field.
export function screenField(text,separator) {
  if (typeof text!=='string') return null
  const parts=text.split(separator)
  if (parts.length!==2 || !parts[1].trim()) return null
  const value=parts[0].trim().toLowerCase()
  return screens.find(s=>s.toLowerCase()===value) ?? null
}

export function agrees(list,text) {
  const requested=screenField(text,'•')
  return requested!==null && requested===screenField(list[0]?.text,'/')
}

// Never promote a runner-up. Check the original winner against the
// runner-up's score even if they belong to different screens.
export function scoped(list,text,cutoff) {
  return agrees(list,text) ? suggest(list,cutoff) : null
}

export function comparePolicies(pairs,base,adjusted) {
  return {
    scoreOnly:measure(pairs,list=>suggest(list,base)),
    sameCutoff:measure(pairs,(list,text)=>scoped(list,text,base)),
    refitted:measure(pairs,(list,text)=>scoped(list,text,adjusted))
  }
}

export function scopeStudy({summary,validation,test}) {
  const {budget,cutoff}=summary
  // Count blocked suggestions as zero, keeping the original denominator.
  const eligible=validation.map(({absent,text})=>agrees(absent,text) ? absent : [])
  const adjusted=fitCutoff(eligible,budget)
  return {cutoff,adjusted,budget,
    validation:comparePolicies(validation,cutoff,adjusted),
    replay:comparePolicies(test,cutoff,adjusted)}
}
