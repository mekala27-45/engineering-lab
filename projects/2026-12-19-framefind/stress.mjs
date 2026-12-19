// Extra reports for the CLI benchmark only. Each profile changes the text
// seen by both retrieval and the screen check, keeping the same ground truth.
import {screens,failures,random,render,reports} from './demo/fixtures.mjs'
import {pairBuilder} from './demo/screening.mjs'
import {comparePolicies} from './demo/scope.mjs'

export function stressRows() {
  const rng=random(71377)
  const rows=[]
  const context=['after a workspace switch','while scrolling','at login','in split view']
  const loose=['Menu over the data','Table appears blank','Window blocks the list',
    'Bottom control covers data','Content keeps loading','Columns shifted sideways']
  for (const [i,screen] of screens.entries()) {
    const other=screens[(i+1)%screens.length]
    for (const [j,failure] of failures.entries()) {
      for (const [k,suffix] of context.entries()) {
        const body=(k<2 ? failure : loose[j])+' '+suffix
        const kind=k===1 ? (j+1)%failures.length : j
        const image=render(kind,Math.floor(rng()*2**32))
        rows.push({key:screen+' / '+failure,image,
          variants:{clean:screen+' • '+body,missing:body,
            multiple:screen+', '+other+' • '+body,incorrect:other+' • '+body}})
      }
    }
  }
  return rows
}

export function stressStudy(encode,weight,{cutoff,adjusted}) {
  const build=pairBuilder(reports('archive'),encode,weight)
  const rows=stressRows(), result={}
  for (const field of Object.keys(rows[0].variants)) {
    const pairs=rows.map(({key,image,variants})=>build({key,image,text:variants[field]}))
    result[field]=comparePolicies(pairs,cutoff,adjusted)
  }
  return result
}
