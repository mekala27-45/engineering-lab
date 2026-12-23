export const labels={uninterrupted:'Uninterrupted',verified:'Verified resume',model_only:'Model-only resume'}

export function nearest(trace,step){
  return trace.reduce((best,row)=>Math.abs(row.step-step)<Math.abs(best.step-step)?row:best,trace[0])
}

export function pathPoints(trace,width=760,height=270){
  const losses=trace.map(row=>row.loss)
  const low=Math.min(...losses)-.015, high=Math.max(...losses)+.015
  return trace.map(row=>({x:50+(row.step-1)/239*width,y:25+(high-row.loss)/(high-low)*height,step:row.step,loss:row.loss}))
}

export function svgPath(points){
  return points.map((point,index)=>(index?'L':'M')+point.x.toFixed(2)+' '+point.y.toFixed(2)).join(' ')
}

export function faultMessage(name){
  return {
    'missing-shard':'rank-001.json is absent; manifest file set does not match',
    'changed-byte':'rank-001.json digest differs from the committed SHA-256',
    'extra-file':'uncommitted file is outside the manifest file set',
    'partial-save':'staging directory has no committed manifest'
  }[name]
}
