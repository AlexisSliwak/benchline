const { test } = require('node:test')
const assert = require('node:assert/strict')
const { relativeTime } = require('../dist/shared/relativeTime')

const plain = ratio => ({bound:'',ratio})

test('a ratio divides by the baseline, so faster stays below one and slower above it', () => {
  assert.deepEqual(relativeTime(10,20),plain(.5))
  assert.deepEqual(relativeTime(40,20),plain(2))
  assert.deepEqual(relativeTime(20,20),plain(1))
  assert.deepEqual(relativeTime(0,20),plain(0))
})

test('only an exact tie can read 1.00 at two decimals', () => {
  const format = new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
  const text = (mean,baseline) => {
    const {bound,ratio} = relativeTime(mean,baseline)
    return bound + format.format(ratio)
  }
  for (const baseline of [.003,1,55.8,1e6]) {
    assert.equal(text(baseline,baseline),'1.00')
    for (const share of [Number.EPSILON,1e-9,.001,.0049,.005,.0051,.01]) {
      const slower = text(baseline * (1 + share),baseline), faster = text(baseline * (1 - share),baseline)
      assert.match(slower,/^(<1\.01|1\.01)$/,`${baseline} +${share}`)
      assert.match(faster,/^(>0\.99|0\.99)$/,`${baseline} -${share}`)
    }
  }
  assert.equal(text(100.4,100),'<1.01')
  assert.equal(text(99.6,100),'>0.99')
  assert.equal(text(101,100),'1.01')
  assert.equal(text(99,100),'0.99')
})

test('a zero baseline or an overflowing ratio has no value', () => {
  for (const mean of [0,1,Number.MAX_VALUE]) assert.equal(relativeTime(mean,0),undefined)
  assert.equal(relativeTime(1e300,1e-300),undefined)
  assert.deepEqual(relativeTime(Number.MAX_VALUE,Number.MAX_VALUE),plain(1))
  assert.deepEqual(relativeTime(Number.MIN_VALUE,Number.MIN_VALUE),plain(1))
})
