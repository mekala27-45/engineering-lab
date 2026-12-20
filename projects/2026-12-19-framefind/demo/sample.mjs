// The link carries only a fixed synthetic test ID. Never serialize an edit.
export function sampleFromHash(hash) {
  const match = /^#report=([1-9][0-9]{2})$/.exec(hash)
  const id = match && Number(match[1])
  return id >= 101 && id <= 280 ? id : null
}

export function sampleLink(view, id) {
  if (!['index', 'scale', 'policies', 'replay'].includes(view) || !Number.isInteger(id) || id < 101 || id > 280) {
    throw new RangeError('unknown demo or sample')
  }
  return './' + view + '.html#report=' + id
}
