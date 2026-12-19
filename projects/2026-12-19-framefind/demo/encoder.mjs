import {random,render} from './fixtures.mjs'

export function pool(image) {
  if (!(image instanceof Uint8Array) || image.length!==3072) throw new TypeError('expected 64×48 grayscale')
  const x = new Float64Array(192)
  for (let i=0;i<image.length;i++) {
    const cell=(i>>8)*16 + ((i%64)>>2)
    x[cell]+=(1-image[i]/255)/16
  }
  return x
}

const hidden=16, classes=6
function layer(inputs,outputs,rng) {
  return Array.from({length:outputs},()=>Float64Array.from({length:inputs+1},
    ()=> (rng()-0.5)*Math.sqrt(12/inputs)))
}
function forward(weights,x) {
  return weights.map(row=>{
    let v=row[x.length]
    for (let i=0;i<x.length;i++) v+=x[i]*row[i]
    return v
  })
}
function update(weights,x,gradient,rate) {
  for (let j=0;j<gradient.length;j++) {
    const row=weights[j], step=rate*gradient[j]
    for (let i=0;i<x.length;i++) row[i]-=step*x[i]
    row[x.length]-=step
  }
}

export function train() {
  const rng=random(1701), a=layer(192,hidden,rng), b=layer(hidden,classes,rng)
  const data=Array.from({length:480},(_,i)=>({
    label:i%classes, x:pool(render(i%classes,Math.floor(rng()*2**32)))
  }))
  const encode=x=>forward(a,x).map(v=>Math.max(0,v))
  const losses=[]
  for (let epoch=0;epoch<16;epoch++) {
    let loss=0
    for (let i=data.length-1;i>=0;i--) {
      const j=Math.floor(rng()*(i+1))
      ;[data[i],data[j]]=[data[j],data[i]]
      const {x,label}=data[i], h=encode(x), logits=forward(b,h)
      const max=Math.max(...logits), exp=logits.map(v=>Math.exp(v-max))
      const total=exp.reduce((s,v)=>s+v,0)
      loss-=Math.log(exp[label]/total)
      const g=exp.map((v,k)=>v/total-Number(k===label))
      const back=h.map((v,k)=>v>0 ? g.reduce((s,d,c)=>s+b[c][k]*d,0) : 0)
      const rate=0.035/(1+epoch/10)
      update(b,h,g,rate)
      update(a,x,back,rate)
    }
    losses.push(loss/data.length)
  }
  return {encode,losses,data}
}
