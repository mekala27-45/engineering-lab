// Plain WebVTT excerpts only. The UI renders all input through textContent.
const stamp = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/
function millis(s) {
  const m = stamp.exec(s)
  if (!m) throw Error('Expected a timestamp like 00:02.500')
  const t = (+m[1] || 0) * 3600000 + +m[2]*60000 + +m[3]*1000 + +m[4]
  if (t > 86400000) throw Error('Use a clip under 24 hours')
  return t
}
export function parse(input) {
  if (input.length > 150000) throw Error('Use an excerpt under 150,000 characters')
  const [header,...blocks] = input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/)
  if (header.trim() !== 'WEBVTT') throw Error('Start with WEBVTT and a blank line')
  const cues = [], tokens = []
  for (const block of blocks) {
    const lines = block.split('\n')
    if (!lines[0].includes('-->')) lines.shift()
    const parts = lines.shift()?.trim().split(/[ \t]+-->[ \t]+/)
    const id = cues.length
    if (parts?.length !== 2) throw Error('Check timing in cue '+(id+1))
    const [start,end] = parts.map(millis)
    if (end <= start || start < (cues.at(-1)?.start ?? 0)) throw Error('Check cue order and duration at '+(id+1))
    const text = lines.join(' ').trim()
    if (!text || /[<>]|&(?:#\d+|#x[0-9a-f]+|\w+);/i.test(text)) throw Error('Use plain text without tags or entities at cue '+(id+1))
    cues.push({start,end,text})
    const words = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}\p{M}]+)*/gu) || []
    for (const word of words) tokens.push({word:word.replaceAll('’',"'"),id,start})
    if (tokens.length > 1600 || cues.length > 400) throw Error('Limit each track to 1,600 words and 400 cues')
  }
  if (!tokens.length) throw Error('Include at least one spoken word')
  return {cues,tokens}
}

// The default stays independent of timestamps. The optional comparison
// chooses the most exact matches, then the smallest total absolute lag,
// among alignments with the same minimum edit cost.
export function align(a,b,nearest=false) {
  const width = b.length+1, path = new Uint8Array(width*(a.length+1))
  let prev = Uint16Array.from({length:width},(_,j)=>j), next = new Uint16Array(width)
  let hits = new Uint16Array(width), nextHits = new Uint16Array(width)
  // 1,600 matches over a day can exceed a 32-bit millisecond sum.
  let lag = new Float64Array(width), nextLag = new Float64Array(width)
  for (let i=1;i<=a.length;i++) {
    next[0]=i
    for (let j=1;j<width;j++) {
      const sub=prev[j-1]+Number(a[i-1].word!==b[j-1].word)
      const del=prev[j]+1, add=next[j-1]+1
      next[j]=Math.min(sub,del,add)
      const cell = i*width+j
      if (!nearest) {
        path[cell]=next[j]===sub?0:next[j]===del?1:2
        continue
      }
      const same = a[i-1].word === b[j-1].word
      let step = 0
      let best = sub === next[j] ? hits[j-1] + Number(same) : -1
      let cost = lag[j-1] + (same ? Math.abs(a[i-1].start-b[j-1].start) : 0)
      if (del === next[j] && (hits[j] > best || (hits[j] === best && lag[j] < cost))) {
        step = 1
        best = hits[j]
        cost = lag[j]
      }
      if (add === next[j] && (nextHits[j-1] > best ||
          (nextHits[j-1] === best && nextLag[j-1] < cost))) {
        step = 2
        best = nextHits[j-1]
        cost = nextLag[j-1]
      }
      path[cell] = step
      nextHits[j] = best
      nextLag[j] = cost
    }
    ;[prev,next]=[next,prev]
    ;[hits,nextHits]=[nextHits,hits]
    ;[lag,nextLag]=[nextLag,lag]
  }
  const rows=[]
  let i=a.length,j=b.length
  while (i || j) {
    const step=!i?2:!j?1:path[i*width+j]
    const ref=step===2?null:a[--i], hyp=step===1?null:b[--j]
    const op=!ref?'extra':!hyp?'missing':ref.word===hyp.word?'match':'changed'
    rows.push({ref,hyp,op,lag:op==='match'?hyp.start-ref.start:null})
  }
  return rows.reverse()
}

// Compare literal numeric sequences independently of word tokenization.
// A positional mismatch is a review prompt, not an extra word edit.
function quantities(cues) {
  const values=[]
  const pattern=/(?:[+\-−][ \t]?)?(?:[$€£][ \t]?)?\d+(?:[.,]\d+)*(?:[ \t]?[%‰])?/gu
  for (const [id,cue] of cues.entries()) {
    for (const m of cue.text.matchAll(pattern)) {
      const value=m[0].replace(/[\t ]/g,'').replace('−','-')
      values.push({value,id,start:cue.start})
    }
  }
  return values
}

export function numberReview(a,b) {
  const left=quantities(a),right=quantities(b)
  const index=left.findIndex((x,i)=>x.value!==right[i]?.value)
  if(index<0 && left.length===right.length) return null
  const i=index<0?left.length:index
  return {position:i+1,reference:left[i]??null,candidate:right[i]??null}
}

export function audit(reference,candidate,nearest=false) {
  const a=parse(reference),b=parse(candidate)
  const rows=align(a.tokens,b.tokens,nearest)
  const counts={match:0,changed:0,missing:0,extra:0}
  for(const r of rows) counts[r.op]++
  const lags=rows.filter(r=>r.op==='match').map(r=>r.lag).sort((x,y)=>x-y)
  const k=lags.length>>1
  const median=lags.length?(lags[k]+lags[(lags.length-1)>>1])/2:null
  return {a,b,rows,counts,median,numbers:numberReview(a.cues,b.cues),wer:(counts.changed+counts.missing+counts.extra)/a.tokens.length}
}
export function flagged(rows,tolerance) {
  return rows.filter(r=>r.op!=='match'||Math.abs(r.lag)>tolerance)
}
