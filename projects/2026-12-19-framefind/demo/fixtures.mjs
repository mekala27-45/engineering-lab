// The renderer produces the actual bytes consumed by both the model and the UI.
export const screens = ['Billing', 'Inventory', 'Orders', 'Shipping', 'Returns']
export const failures = [
  'Side menu covers first column', 'Empty table after refresh',
  'Dialog stuck over results', 'Footer hides last row',
  'Loading bars never finish', 'Rows squeezed to the left'
]
export function random(seed) {
  let state = seed >>> 0
  return () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296)
}
export function render(kind, seed) {
  if (!Number.isInteger(kind) || !failures[kind]) throw new RangeError('unknown symptom')
  const rng = random(seed)
  const int = n => Math.floor(rng() * n)
  const ink = 20 + int(55), accent = 80 + int(70)
  const p = new Uint8Array(64 * 48).fill(236 + int(20))
  function rect(x,y,w,h,tone) {
    for (let row=y; row<Math.min(48,y+h); row++) {
      p.fill(tone, row*64+x, row*64+Math.min(64,x+w))
    }
  }
  const left = 9 + int(5), top = 11 + int(4)
  rect(0,0,left-2,48,ink)
  rect(2,2,3,3,240)
  for (let y=9; y<42; y+=6) rect(2,y,left-6,2,145+int(100))
  rect(left,3,10+int(13),3,ink)
  rect(49,2,12,5,accent)
  rect(left,top-3,61-left,2,189)
  if (kind !== 1) {
    for (let y=top+1; y<46; y+=6) {
      rect(left,y,3,3,accent)
      const gap = kind === 5 ? 7 : 14
      for (let i=0;i<3;i++) {
        const width = 3 + int(gap-4)
        rect(left+5+gap*i,y,width,2,kind === 4 ? 207+int(17) : ink+int(80))
      }
      rect(left,y+4,61-left,1,221)
    }
  }
  if (kind === 0) {
    rect(0,0,21+int(6),48,ink)
    for (let y=4; y<43; y+=7) rect(3,y,9+int(8),2,224)
  }
  if (kind === 2) {
    const x = 15+int(5), y = 10+int(7)
    for (let i=0;i<p.length;i++) p[i] *= 0.58
    rect(x,y,32,21,255)
    rect(x+3,y+3,15,2,ink)
    rect(x+3,y+8,26,1,accent)
    rect(x+18,y+14,11,4,ink)
  }
  if (kind === 3) {
    const y = 35+int(5)
    rect(0,y,64,48-y,ink)
    rect(5,y+3,22,2,220)
    rect(50,y+2,10,5,240)
  }
  return p
}

const paraphrase = ['Navigation overlaps data','No entries on reload','Popup will not close',
  'Bottom entry cut off','Placeholders stay forever','Cells bunched up']
const vague = ['Layout problem','Cannot see items','View broken','List looks wrong']
const variants = ['on a tablet','when switching tabs','in compact view','after changing filters',
  'on mobile','in landscape','at full zoom','after signing in','in the preview','after sorting',
  'when returning','at narrow widths']
export function reports(split) {
  // Separate random streams and phrase sets. Every screen has every symptom.
  const rounds = {archive:1, validation:6, test:6}[split]
  if (!Number.isInteger(rounds)) throw new RangeError('unknown split')
  const rng = random({archive:31,validation:427,test:863}[split])
  const rows = []
  for (let n=0; n<rounds; n++) {
    for (const screen of screens) {
      for (let k=0; k<failures.length; k++) {
        const key = screen+' / '+failures[k]
        let text = key, attachment = 'correct'
        if (split !== 'archive') {
          const issue = [failures[k],paraphrase[k],vague[Math.floor(rng()*4)]][n%3]
          text = screen+' • '+issue+' '+variants[n+(split==='test'?6:0)]
          const chance = rng()
          attachment = chance<0.12 ? 'missing' : chance<0.27 ? 'stale' : 'correct'
        }
        const kind = attachment==='stale' ? (k+1+Math.floor(rng()*5))%6 : k
        const image = attachment==='missing' ? null : render(kind,Math.floor(rng()*2**32))
        rows.push({text,key,image,attachment,description:image ? failures[kind] : 'No attachment'})
      }
    }
  }
  // Break ties by a stable ticket order independent of the query.
  for (let i=rows.length-1;i>0;i--) {
    const j=Math.floor(rng()*(i+1))
    ;[rows[i],rows[j]]=[rows[j],rows[i]]
  }
  return rows.map((r,i)=>({...r,id:101+i}))
}
