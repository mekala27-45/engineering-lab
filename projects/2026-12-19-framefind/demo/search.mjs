import {reports} from './fixtures.mjs'
import {pool,train} from './encoder.mjs'

const tokens = s => s.toLowerCase().match(/[a-z0-9]+/g) ?? []
export function cosine(a,b) {
  if (a.length!==b.length) throw new RangeError('unequal dimensions')
  let dot=0, aa=0, bb=0
  for (let i=0;i<a.length;i++) {
    dot+=a[i]*b[i]
    aa+=a[i]**2
    bb+=b[i]**2
  }
  return aa && bb ? dot/Math.sqrt(aa*bb) : 0
}
export function index(records,encode) {
  const docs=records.map(row=>new Set(tokens(row.text)))
  const vocab=[...new Set(docs.flatMap(d=>[...d]))]
  const idf=vocab.map(t=>1+Math.log((1+docs.length)/(1+docs.filter(d=>d.has(t)).length)))
  const vector=terms=>vocab.map((t,i)=>terms.has(t)?idf[i]:0)
  const archive=records.map(({id,text,image},i)=>({id,text,image,words:vector(docs[i]),visual:encode(pool(image))}))
  // Only these two fields cross the retrieval boundary.
  return ({text,image})=>{
    if (typeof text!=='string' || text.length>250) throw new TypeError('invalid query')
    const words=vector(new Set(tokens(text))), visual=image ? encode(pool(image)) : null
    if (!words.some(Boolean) && !visual) return []
    return archive.map(d=>({id:d.id,text:d.text,image:d.image,
      lexical:cosine(words,d.words), visual:visual ? cosine(visual,d.visual) : null}))
  }
}
export function rank(scores,w) {
  if (!Number.isFinite(w) || w<0 || w>1) throw new RangeError('invalid image weight')
  return scores.map(d=>({...d,score:d.visual===null ? d.lexical : (1-w)*d.lexical+w*d.visual}))
    .sort((a,b)=>b.score-a.score || a.id-b.id)
}
function evaluate(rows,w) {
  const ranks=rows.map(({scores,key})=>rank(scores,w).findIndex(d=>d.text===key)+1)
  if (ranks.includes(0)) throw new Error('missing target')
  return {weight:w,first:ranks.filter(r=>r===1).length,three:ranks.filter(r=>r<=3).length,
    mrr:Number((ranks.reduce((s,r)=>s+1/r,0)/rows.length).toFixed(5))}
}
export function run() {
  const model=train(), archive=reports('archive')
  const validation=reports('validation'), test=reports('test')
  function compare(encode) {
    const search=index(archive,encode)
    const prepare=rows=>rows.map(q=>({...q,scores:search(q)}))
    const dev=prepare(validation)
    const grid=Array.from({length:11},(_,i)=>evaluate(dev,i/10))
    const best=grid.reduce((a,b)=>b.mrr>a.mrr ? b : a)
    const cases=prepare(test)
    return {search,cases,grid,result:evaluate(cases,best.weight)}
  }
  const raw=compare(x=>x), learned=compare(model.encode)
  const {cases,result}=learned
  const groups={}
  for (const type of ['correct','stale','missing']) {
    const subset=cases.filter(c=>c.attachment===type)
    groups[type]={n:subset.length,text:evaluate(subset,0).first,hybrid:evaluate(subset,result.weight).first}
  }
  const report={n:test.length,text:evaluate(cases,0),raw:raw.result,hybrid:result,groups,
    grid:learned.grid,rawGrid:raw.grid,loss:model.losses.map(n=>Number(n.toFixed(5)))}
  return {report,cases,search:learned.search,model}
}
