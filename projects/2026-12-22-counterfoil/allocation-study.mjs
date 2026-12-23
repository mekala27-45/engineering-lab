import assert from 'node:assert/strict'
import {audit} from './demo/engine.mjs'

// Independent oracle. Enumerate every nonnegative triple with the right
// total and score it by squared error in tenths of a cent. No sorting.
const sum = xs => xs.reduce((a,b) => a+b, 0)
const stats = {groups:1000, valid:0, invalid:0, groupFlags:0, detected:0, falseAlerts:0,
  tiedGroups:0, lineRoundingFalseAlerts:0}
for (let i=0; i<stats.groups; i++) {
  const tenths = [...String(i).padStart(3,'0')].map(x=>10+Number(x))
  const budget = Math.floor((sum(tenths)+5)/10)
  const cases = []
  for (let a=0; a<=budget; a++) for (let b=0; b<=budget-a; b++) {
    const cents = [a,b,budget-a-b]
    const loss = sum(cents.map((n,j)=>(10*n-tenths[j])**2))
    cases.push({cents,loss})
  }
  const minimum = Math.min(...cases.map(c=>c.loss))
  const legal = cases.filter(c=>c.loss===minimum)
  if (legal.length>1) stats.tiedGroups++
  // 500 Swift input tokens cost one tenth of a cent.
  const team='Test', model='swift'
  const usage = [{id:'req', team, model, day:'2026-12-01', rev:1, input:sum(tenths)*500,
    cached:0, output:0, void:false}]
  for (const {cents,loss} of cases) {
    const lines = cents.map((amount,j)=>({id:'l'+j, team, model, meter:'input',
      period:0, tokens:tenths[j]*500, cents:amount}))
    const doc = {invoice:'test',currency:'USD',usage,lines}
    stats.groupFlags += audit(doc).totals.exceptions
    const result = audit({...doc,allocation:'largest-remainder'})
    const {parts,moved} = result.rows[0].allocation
    const distance = c => sum(c.cents.map((x,k)=>Math.abs(x-cents[k])))/2
    assert.equal(moved,Math.min(...legal.map(distance)))
    assert.ok(legal.some(c=>c.cents.every((x,k)=>parts[k].target===x)))
    if (loss===minimum) {
      stats.valid++
      stats.falseAlerts += result.totals.exceptions
      if (tenths.some((n,j)=>Math.round(n/10)!==cents[j])) stats.lineRoundingFalseAlerts++
    } else {
      stats.invalid++
      stats.detected += result.totals.exceptions
    }
  }
}
assert.equal(stats.groupFlags,0)
assert.equal(stats.falseAlerts,0)
assert.equal(stats.detected,stats.invalid)
console.log(JSON.stringify(stats,null,2))
