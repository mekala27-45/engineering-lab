import {test} from 'node:test'
import assert from 'node:assert/strict'
import {difference} from './demo/difference.mjs'

test('both directions count at the inclusive threshold',()=>{
  const a=[0,32,100,255], b=[32,0,131,255]
  const result=difference(a,b,32)
  assert.equal(result.changed,2)
  assert.deepEqual(result,difference(b,a,32))
  assert.equal(result.rgba.length,16)
  assert.equal(difference(a,b,33).changed,0)
  assert.equal(difference([0],[255],255).changed,1)
})

test('missing evidence has no difference score',()=>{
  assert.equal(difference(null,[1],32),null)
  assert.equal(difference([1],undefined,32),null)
  assert.throws(()=>difference([1],[2,3],1))
  assert.throws(()=>difference([1],[1],0))
})
