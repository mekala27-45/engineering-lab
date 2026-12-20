import {screens,failures,random,render} from './fixtures.mjs'

// Choose the simulated app screen before creating any report variants.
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
        rows.push({key:screen+' / '+failure,image,active:screen,other,
          variants:{clean:screen+' • '+body,missing:body,
            multiple:screen+', '+other+' • '+body,incorrect:other+' • '+body}})
      }
    }
  }
  return rows
}

export const capture={session:'sample',tab:'A',at:60000}
export const scenarios=['observed','missing','expired','conflict','misreported']
export function timeline({active,other},scenario) {
  const transition=(at,screen)=>({...capture,at,screen})
  const noise=[
    transition(62000,other),
    {...transition(59999,other),tab:'B'},
    {...transition(59999,other),session:'previous'}
  ]
  switch (scenario) {
    case 'observed': return [...noise,transition(55000,active),transition(32000,other)]
    case 'missing': return noise
    case 'expired': return [...noise,transition(29999,active)]
    case 'conflict': return [...noise,transition(55000,active),transition(55000,other)]
    case 'misreported': return [...noise,transition(55000,other)]
    default: throw new RangeError('unknown scenario')
  }
}
