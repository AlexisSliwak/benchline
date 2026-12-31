const test = require('node:test')
const assert = require('node:assert/strict')
const { groupByInput } = require('../dist/shared/stats')

const cycle = (key, rows, separator = '\n') => ({ key, value: rows.join(separator), cycle: true })
const sample = (processId, iteration, more = {}) => ({ processId, iteration, warmup: false, errors: [], ...more })
const iterations = row => Object.fromEntries([...row.processes].map(([id, list]) => [id, list.map(s => s.iteration)]))

// Independent model of the expected rows: one per distinct tuple of exact strings, in encounter order.
// Each value is identified by the first row that holds it.
function reference(variables, samples) {
  const lists = variables.filter(v => v.cycle).map(v => v.value.split(/\r?\n/))
  const rows = new Map()
  for (const s of samples) {
    if (s.warmup) continue
    const values = lists.map(list => list[(s.iteration - 1) % list.length])
    const key = values.map((value, i) => lists[i].indexOf(value)).join()
    if (!rows.has(key)) rows.set(key, { values, processes: new Map() })
    const { processes } = rows.get(key)
    processes.set(s.processId, [...processes.get(s.processId) ?? [], s])
  }
  return [...rows.values()]
}
function check(variables, samples) {
  const result = groupByInput(variables, samples)
  assert.deepEqual(result.names, variables.filter(v => v.cycle).map(v => v.key))
  const expected = reference(variables, samples)
  assert.deepEqual(result.rows.map(r => r.values), expected.map(r => r.values))
  result.rows.forEach((row, i) => {
    assert.deepEqual([...row.processes.keys()], [...expected[i].processes.keys()])
    for (const [id, list] of expected[i].processes) {
      const actual = row.processes.get(id)
      assert.equal(actual.length, list.length)
      list.forEach((s, j) => assert.equal(actual[j], s))
    }
  })
  return result.rows
}

test('input tuples stay distinct when their joined or escaped text would match', () => {
  const variables = [cycle('a', ['x,y', 'x', '"', '\\"', '0', '1', '0']), cycle('b', ['z', 'y,z', '\\', '', '1', '11', '0'])]
  const rows = check(variables, [1, 2, 3, 4, 5, 6, 7, 8].map(i => sample('p', i)))
  assert.deepEqual(rows.map(r => r.values), [['x,y', 'z'], ['x', 'y,z'], ['"', '\\'], ['\\"', ''], ['0', '1'], ['1', '11'], ['0', '0']])
  assert.deepEqual(iterations(rows[0]), { p: [1, 8] })
})

test('short and long values never share a key, at or across the length boundary', () => {
  const [x63, x64, y64] = ['x'.repeat(63), 'x'.repeat(64), 'y'.repeat(64)]
  const variables = [cycle('a', ['0', x64, y64, x63, x64]), cycle('b', [x64, '0'])]
  const rows = check(variables, Array.from({ length: 10 }, (_, i) => sample('p', i + 1)))
  assert.deepEqual(rows.map(r => r.values), [['0', x64], [x64, '0'], [y64, x64], [x63, '0'], [x64, x64], ['0', '0'], [y64, '0'], [x63, x64]])
  assert.deepEqual(rows.map(iterations).map(r => r.p), [[1], [2, 10], [3], [4], [5, 7], [6], [8], [9]])
})

test('a repeated tuple joins one row across different cycle periods and duplicate values', () => {
  const variables = [cycle('a', ['p', 'q']), { key: 'fixed', value: 'same' }, cycle('b', ['r', 's', 'r'])]
  const samples = Array.from({ length: 12 }, (_, i) => ['one', 'two'].map(p => sample(p, i + 1))).flat()
  const rows = check(variables, samples)
  assert.deepEqual(rows.map(r => r.values), [['p', 'r'], ['q', 's'], ['q', 'r'], ['p', 's']])
  assert.deepEqual(rows.map(iterations), [
    { one: [1, 3, 7, 9], two: [1, 3, 7, 9] }, { one: [2, 8], two: [2, 8] },
    { one: [4, 6, 10, 12], two: [4, 6, 10, 12] }, { one: [5, 11], two: [5, 11] }])
})

test('line endings, empty rows and unusual Unicode keep exact values', () => {
  const variables = [
    { key: 'ends', value: 'one\r\n\r\ntwo\rthree\n\n\r', cycle: true },
    cycle('text', ['é', 'e\u0301', '\uD83D', '😀', '\u2028', ' ', '\t'], '\r\n')
  ]
  const rows = check(variables, Array.from({ length: 35 }, (_, i) => sample('p', i + 1)))
  assert.deepEqual(rows.slice(0, 7).map(r => r.values), [
    ['one', 'é'], ['', 'e\u0301'], ['two\rthree', '\uD83D'], ['', '😀'], ['\r', '\u2028'], ['one', ' '], ['', '\t']])
  assert.equal(rows.length, 28)
})

test('rows follow encounter order and keep unordered, sparse, warmup and failed samples apart', () => {
  const variables = [cycle('size', ['small', 'large', 'small', 'huge'])]
  const failed = sample('b', 3, { errors: ['Expected 0'] })
  const samples = [
    sample('b', 5), sample('a', 4, { warmup: true }), sample('a', 2), failed, sample('a', 1), sample('a', 5),
    sample('b', 2), sample('b', 9), sample('a', 1, { warmup: true }), sample('a', 3)
  ]
  const rows = check(variables, samples)
  assert.deepEqual(rows.map(r => r.values), [['small'], ['large']])
  assert.deepEqual(rows.map(iterations), [{ b: [5, 3, 9], a: [1, 5, 3] }, { a: [2], b: [2] }])
  assert.equal(rows[0].processes.get('b')[1], failed)
})

test('long alternating values keep their full text alongside many short values', () => {
  const long = ['x'.repeat(30000) + 'a', 'x'.repeat(30000) + 'b']
  const short = Array.from({ length: 999 }, (_, i) => 'n' + i)
  const variables = [cycle('long', long), cycle('short', short)]
  const samples = Array.from({ length: 4000 }, (_, i) => ['a', 'b'].map(p => sample(p, i + 1))).flat()
  const rows = check(variables, samples)
  assert.equal(rows.length, 1998)
  assert.equal(rows[0].values[0], long[0])
  assert.equal(rows[1].values[0], long[1])
  assert.deepEqual(iterations(rows[0]).a, [1, 1999, 3997])
})

test('tasks without cycling values form one group and separate calls share nothing', () => {
  const samples = [sample('a', 2), sample('a', 1, { warmup: true }), sample('b', 1)]
  for (const variables of [[], [{ key: 'fixed', value: 'a\nb' }]]) {
    const rows = check(variables, samples)
    assert.deepEqual(rows.map(r => r.values), [[]])
    assert.deepEqual(iterations(rows[0]), { a: [2], b: [1] })
  }
  check([cycle('v', ['b', 'a'])], samples)
  check([cycle('v', ['a', 'b'])], samples)
  assert.deepEqual(groupByInput([cycle('v', ['x'])], []).rows, [])
})

test('sparse and out-of-order samples keep their actual list positions across repeated cycles', () => {
  const lists = [cycle('a',['A','B','','C']),cycle('b',['1','2','1'],'\r\n')]
  const samples = [9999,4,3,12,1,1,2,10,13,6,7,8,25,15,11,14].map((i,n)=>sample(n%2 ? 'a':'b',i))
  samples.unshift(sample('a',1,{warmup:true}))
  const rows = check(lists,samples)
  assert.deepEqual(rows[0].values,['','1'])
  assert.deepEqual(iterations(rows[0]),{b:[9999,3,7],a:[15]})
  // Do not fold the last position into the first when the list exceeds the scan limit.
  const large = cycle('large',Array.from({length:10000},(_,i)=>String(i)))
  assert.equal(check([large],[sample('p',1),sample('p',3),sample('p',10000)]).length,3)
})

test('randomized tasks match the exact tuple model', () => {
  const tokens = ['', 'a', 'a,b', ',', '"', '\\', '\r', 'é', 'e\u0301', '😀', '1', '11', '[]', 'a\rb', 'L'.repeat(63), 'L'.repeat(64), 'L'.repeat(64) + '"', '0'.repeat(80)]
  let seed = 7
  const pick = n => (seed = seed * 16807 % 2147483647) % n
  for (let trial = 0; trial < 300; trial++) {
    const variables = Array.from({ length: pick(4) }, (_, i) => ({
      key: 'v' + i, cycle: pick(5) > 0,
      value: Array.from({ length: 1 + pick(6) }, () => tokens[pick(tokens.length)]).join(pick(2) ? '\n' : '\r\n')
    }))
    const samples = Array.from({ length: pick(40) }, () =>
      sample('p' + pick(3), 1 + pick(30), { warmup: !pick(6), errors: pick(5) ? [] : ['failed'] }))
    check(variables, samples)
  }
})
