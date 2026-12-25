const test = require('node:test')
const assert = require('node:assert/strict')
const { numberRange } = require('../dist/shared/numberRange')
const { defaults, variableReader } = require('../dist/shared/model')
const { optionsError, variablesError } = require('../dist/shared/validate')

const add = (start, end, by) => numberRange({ start, end, by, multiply: false })
const multiply = (start, end, by) => numberRange({ start, end, by, multiply: true })
const list = result => {
  assert.deepEqual(Object.keys(result), ['values'], JSON.stringify(result).slice(0, 200))
  return result.values.join(' ')
}
const rejected = (result, message) => {
  assert.deepEqual(Object.keys(result), ['error'], JSON.stringify(result).slice(0, 200))
  assert.match(result.error, message)
}

test('steps include the end only when they land on it', () => {
  assert.equal(list(add('1', '5', '1')), '1 2 3 4 5')
  assert.equal(list(add('1', '10', '4')), '1 5 9')
  assert.equal(list(add('1', '10', '20')), '1')
  assert.equal(list(add('-4', '4', '4')), '-4 0 4')
  assert.equal(list(add('7', '7', '3')), '7')
})

test('a lower end counts down with either sign on the step', () => {
  assert.equal(list(add('10', '1', '4')), '10 6 2')
  assert.equal(list(add('10', '1', '-4')), '10 6 2')
  assert.equal(list(add('1', '-1', '0.5')), '1 0.5 0 -0.5 -1')
})

test('decimal steps stay exact at any scale', () => {
  assert.equal(list(add('0', '0.5', '0.1')), '0 0.1 0.2 0.3 0.4 0.5')
  assert.equal(list(add('1.50', '2', '.25')), '1.5 1.75 2')
  assert.equal(list(add('0.001', '1', '0.5')), '0.001 0.501')
  assert.equal(list(add('9007199254740992', '9007199254740994', '1')), '9007199254740992 9007199254740993 9007199254740994')
  assert.equal(list(add('0.' + '0'.repeat(97) + '1', '0.' + '0'.repeat(97) + '3', '0.' + '0'.repeat(97) + '1')),
    [1, 2, 3].map(n => '0.' + '0'.repeat(97) + n).join(' '))
  // Hundredths counted as whole numbers give an independent answer.
  for (let start = -30; start <= 30; start += 7) for (let end = -30; end <= 30; end += 6) for (const by of [1, 5, 10, 25, 170]) {
    const expected = []
    if (start <= end) for (let n = start; n <= end; n += by) expected.push(String(n / 100))
    else for (let n = start; n >= end; n -= by) expected.push(String(n / 100))
    assert.equal(list(add((start / 100).toFixed(2), String(end / 100), String(by / 100))), expected.join(' '))
  }
})

test('factors double, scale and shrink without rounding', () => {
  assert.equal(list(multiply('1024', '65536', '2')), '1024 2048 4096 8192 16384 32768 65536')
  assert.equal(list(multiply('1', '5000', '10')), '1 10 100 1000')
  assert.equal(list(multiply('1', '5', '1.5')), '1 1.5 2.25 3.375')
  assert.equal(list(multiply('0.1', '0.8', '2')), '0.1 0.2 0.4 0.8')
  assert.equal(list(multiply('8', '1', '0.5')), '8 4 2 1')
  assert.equal(list(multiply('1000', '1', '0.10')), '1000 100 10 1')
  assert.equal(list(multiply('3', '3', '0.5')), '3')
  assert.equal(list(multiply('1', String(2n ** 70n), '2')), Array.from({ length: 71 }, (_, i) => 2n ** BigInt(i)).join(' '))
})

test('accepted spellings are normalized to plain numbers', () => {
  assert.equal(list(add(' +007 ', '9.', '1.0')), '7 8 9')
  assert.equal(list(add('-0', '0.0', '1')), '0')
  assert.equal(list(add('-.0', '.2', '.10')), '0 0.1 0.2')
  assert.deepEqual(multiply('1', '9'.repeat(99), '2.' + '0'.repeat(98)), multiply('1', '9'.repeat(99), '2'))
})

test('each unreadable field is named and never returns a partial list', () => {
  for (const text of ['', ' ', '.', '-', 'ten', '1e6', '1,000', '1 000', '1_000', '0x10', '1.2.3', '--1', 'Infinity', 'NaN',
    '１', '1\n2', '1\0', '{{size}}', '1'.repeat(101), '1'.repeat(1e6) + 'x']) {
    rejected(add(text, '9', '1'), /^Enter the start /)
    rejected(add('1', text, '1'), /^Enter the end /)
    rejected(add('1', '9', text), /^Enter the step /)
    rejected(multiply('1', '9', text), /^Enter the factor /)
  }
  assert.doesNotMatch(add('secret', '9', '1').error, /secret/)
})

test('ranges that cannot reach the end are rejected', () => {
  for (const zero of ['0', '-0', '0.00']) {
    rejected(add('1', '5', zero), /other than 0/)
    rejected(add('5', '5', zero), /other than 0/)
  }
  rejected(add('1', '5', '-1'), /above 0 to count up/)
  for (const factor of ['0', '1', '1.00', '-2']) rejected(multiply('1', '8', factor), /other than 1/)
  for (const [start, end] of [['0', '8'], ['-1', '8'], ['8', '0'], ['-8', '-1']]) rejected(multiply(start, end, '2'), /above 0 to multiply/)
  rejected(multiply('1', '8', '0.5'), /above 1 to count up/)
  rejected(multiply('8', '1', '2'), /below 1 to count down/)
})

test('lists stop at the most values a task can measure and save', () => {
  const longest = add('1', '10000', '1').values
  assert.equal(longest.length, 10000)
  assert.equal(optionsError({ ...defaults, iterations: longest.length }), undefined)
  assert.ok(optionsError({ ...defaults, iterations: longest.length + 1 }))
  rejected(add('0', '10000', '1'), /too long/)

  const widest = add('999993454', '1000000006', '1').values.join('\n')
  const saved = value => variablesError([{ key: 'size', value, cycle: true }])
  assert.equal(widest.length, 65536)
  assert.equal(saved(widest), undefined)
  assert.ok(saved(widest + '0'))
  rejected(add('999993454', '1000000007', '1'), /too long/)

  const most = '9'.repeat(100)
  rejected(add('0', most, '1'), /too long/)
  rejected(add('-' + most.slice(1), most, '0.' + '0'.repeat(97) + '1'), /too long/)
  rejected(multiply('1', most, '1.' + '0'.repeat(97) + '1'), /too long/)
  rejected(multiply(most, '0.' + '0'.repeat(97) + '1', '0.' + '9'.repeat(98)), /too long/)
})

test('generated lines cycle like typed ones and restart for warmups', () => {
  const read = variableReader({ key: 'size', value: multiply('1', '4', '2').values.join('\n'), cycle: true })
  assert.deepEqual([1, 2, 3, 4, 1].map(read), ['1', '2', '4', '1', '1'])
})
