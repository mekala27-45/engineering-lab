import test from 'node:test'
import assert from 'node:assert/strict'
import {reports} from './demo/fixtures.mjs'
import {challenges} from './demo/market.mjs'
import {sampleFromHash, sampleLink} from './demo/sample.mjs'

test('the same synthetic report and image survive a round trip between both archives', () => {
  const small = reports('test')
  for (const count of [3000, 30000]) {
    const large = challenges(count)
    for (const report of small) {
      const toLarge = sampleLink('scale', report.id)
      const id = sampleFromHash(toLarge.slice(toLarge.indexOf('#')))
      const other = large.find(c => c.id === id)
      assert.equal(other.attachment, report.attachment)
      assert.deepEqual(other.image, report.image)
      assert.ok(other.text.endsWith(' / ' + report.text))
      const back = sampleLink('index', other.id)
      assert.equal(sampleFromHash(back.slice(back.indexOf('#'))), report.id)
    }
  }
})

test('every comparison opens the original sample, without edits or settings', () => {
  for (const [index, report] of reports('test').entries()) {
    for (const page of ['policies', 'replay']) {
      const link = sampleLink(page, report.id)
      assert.equal(link, './' + page + '.html#report=' + (101 + index))
      assert.equal(sampleFromHash(link.slice(link.indexOf('#'))), report.id)
    }
  }
})

test('invalid fragments cannot select a report or supply an external destination', () => {
  for (const hash of ['', '#report=100', '#report=281', '#report=00101', '#report=1e2',
    '#report=104&query=test', '#report=104.0', '#report=104#report=105', '#report=%31%30%34']) {
    assert.equal(sampleFromHash(hash), null)
  }
  for (const id of [100, 281, '101', 101.5, NaN]) assert.throws(() => sampleLink('index', id))
  assert.throws(() => sampleLink('../other', 104))
})
