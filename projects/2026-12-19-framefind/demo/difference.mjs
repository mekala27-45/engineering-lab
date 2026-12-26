// Intensity is measured in the same 8-bit units drawn on the two canvases.
export function difference(a,b,cutoff) {
  if (!a || !b) return null
  if (a.length!==b.length || !a.length) throw Error('Mismatched frames')
  if (!Number.isInteger(cutoff) || cutoff<1 || cutoff>255) throw RangeError('Invalid threshold')
  const rgba=new Uint8ClampedArray(a.length*4)
  let changed=0
  for (let i=0;i<a.length;i++) {
    const d=Math.abs(a[i]-b[i])
    if (d>=cutoff) changed++
    rgba.set(d>=cutoff ? [255,190-Math.floor(d/2),95,255] : [14,28,38,255],4*i)
  }
  return {rgba,changed,total:a.length}
}
