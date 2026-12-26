import {test} from 'node:test'
import assert from 'node:assert/strict'
import {difference} from './demo/difference.mjs'

test('describe the quadrant with the highest count and retain ties',()=>{
  const a=new Uint8Array(3072), b=a.slice()
  b[31]=32
  b[32]=31
  b[1536]=32
  b[3071]=33
  const result=difference(a,b,32)
  assert.equal(result.changed,3)
  assert.match(result.summary,/3 quadrants tie/)
  assert.match(difference(b,a,33).summary,/bottom right/)
  assert.equal(difference(a,b,34).summary,'')
  assert.equal(result.rgba.length,4*3072)
})

test('missing evidence has no difference score',()=>{
  assert.equal(difference(null,[1],32),null)
  assert.equal(difference([1],undefined,32),null)
})
