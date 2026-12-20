import test from 'node:test'
import assert from 'node:assert/strict'
import {compareScreens} from './demo/pixel.mjs'

test('inclusive threshold handles both directions and the last pixel without mutating inputs', () => {
  const a = new Uint8Array(3072).fill(90)
  const b = a.slice()
  b[0] += 31
  b[1] += 32
  b[3071] -= 32
  const {pixels, changed} = compareScreens(a, b, 32)
  assert.equal(changed, 2)
  assert.deepEqual([...pixels.slice(0, 8)], [121, 121, 121, 255, 255, 107, 82, 255])
  assert.deepEqual([...pixels.slice(-4)], [255, 107, 82, 255])
  assert.equal(compareScreens(b, a, 32).changed, 2)
  assert.equal(compareScreens(a, b, 33).changed, 0)
  assert.equal(compareScreens(a, a, 1).changed, 0)
  assert.equal(a[1], 90)
  assert.equal(b[1], 122)
})

test('extreme changes and malformed frame inputs', () => {
  const a = new Uint8Array(3072)
  const b = new Uint8Array(3072).fill(255)
  assert.equal(compareScreens(a, b, 255).changed, 3072)
  for (const limit of [0, -1, NaN, 256, 0.5]) assert.throws(() => compareScreens(a, b, limit))
  for (const bad of [null, [], a.slice(1), new Float32Array(3072)]) {
    assert.throws(() => compareScreens(bad, b, 32))
    assert.throws(() => compareScreens(a, bad, 32))
  }
})
