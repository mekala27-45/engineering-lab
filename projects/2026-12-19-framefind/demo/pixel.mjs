// The visual inspection layer operates on unpooled bytes. It never changes
// a search vector, ticket score or label.
export function compareScreens(a, b, threshold) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) ||
      a.length !== 3072 || b.length !== a.length) throw new TypeError('expected two 64 by 48 screens')
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 255) {
    throw new RangeError('invalid intensity threshold')
  }
  const pixels = new Uint8ClampedArray(4 * a.length)
  let changed = 0
  for (let i = 0; i < a.length; i++) {
    const mark = Math.abs(a[i] - b[i]) >= threshold
    if (mark) changed++
    pixels.set(mark ? [255, 107, 82, 255] : [b[i], b[i], b[i], 255], 4 * i)
  }
  return {changed, pixels}
}
