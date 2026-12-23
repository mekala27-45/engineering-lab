// Counterfoil quantities, amounts and revisions are integers. Check their
// source spelling before a rounded or underflowed Number reaches the audit.
function exactInteger(token) {
  const n = Number(token)
  if (!Number.isSafeInteger(n)) return false
  if (!/[.eE]/.test(token)) return true
  const [coefficient, exponent = '0'] = token.split(/[eE]/)
  const [whole, fraction = ''] = coefficient.split('.')
  if (n === 0) return !/[1-9]/.test(coefficient)
  const digits = whole + fraction
  const places = fraction.length - Number(exponent)
  if (places > digits.length) return false
  // Scaling down is exact only if every discarded digit is zero.
  for (let i = 0; i < places; i++) {
    if (digits[digits.length - 1 - i] !== '0') return false
  }
  return true
}

export function parseDocument(text) {
  if (typeof text !== 'string') throw new TypeError('Expected JSON text')
  // The native decoder owns all syntax checks. A second pass over valid
  // tokens retains duplicate names and numeric spellings lost by decoding.
  const document = JSON.parse(text)
  const objects = []
  const number = /[-+0-9.eE]+/y
  for (let i = 0; i < text.length;) {
    const start = i
    const ch = text[i++]
    if (ch === '{') objects.push(new Set())
    else if (ch === '}') objects.pop()
    else if (ch === '"') {
      while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      const end = ++i
      while (i < text.length && /\s/.test(text[i])) i++
      if (text[i] === ':') {
        const name = JSON.parse(text.slice(start, end))
        const keys = objects.at(-1)
        if (keys.has(name)) throw new Error('Duplicate JSON field')
        keys.add(name)
      }
    } else if (ch === '-' || (ch >= '0' && ch <= '9')) {
      number.lastIndex = start
      const token = number.exec(text)[0]
      if (!exactInteger(token)) throw new Error('Expected an exact safe integer')
      i = number.lastIndex
    }
  }
  return document
}
