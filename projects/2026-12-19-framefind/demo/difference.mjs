import {compareScreens} from './pixel.mjs'

// Summarize the same coral marks used by the archive viewer. The remaining
// pixels are grayscale, so red and green differ only for a marked pixel.
export function difference(a,b,cutoff) {
  if (!a || !b) return null
  const {pixels,changed}=compareScreens(a,b,cutoff)
  const counts=[0,0,0,0]
  for (let i=0;i<a.length;i++) {
    if (pixels[4*i]!==pixels[4*i+1]) counts[(i>=1536?2:0)+(i%64>=32?1:0)]++
  }
  const max=Math.max(...counts)
  const regions=['top left','top right','bottom left','bottom right']
  const leaders=regions.filter((_,i)=>counts[i]===max)
  const summary=!changed?'':leaders.length===1
    ? ' Highest count in the '+leaders[0]+' quadrant ('+max+').'
    : ' '+leaders.length+' quadrants tie at '+max+' changed pixels each.'
  return {rgba:pixels,changed,total:a.length,summary}
}
