const assert = require('node:assert/strict')
const { test } = require('node:test')
const { retryComparison, failureGroups } = require('../dist/shared/quickDiagnosis')
const { failureSearch } = require('../dist/shared/failureReview')

const sample = (processId, ...errors) => ({processId,errors,iteration:1,warmup:false})
const entries = groups => groups.map(({message,indices}) => [message,indices])

test('the latest retry compares only completed pairs by identity and leaves missing results unresolved', () => {
  const original = [sample('a','first'),sample('b'),sample('c','third'),sample('d','fourth'),sample('e')]
  const retry = [sample('b','new'),sample('e'),sample('c','different'),sample('a')]
  const before = structuredClone({original,retry})
  const {groups,pairs} = retryComparison(original,retry)
  assert.deepEqual(groups,{recovered:new Set(['a']),persistent:new Set(['c']),regressed:new Set(['b']),missing:new Set(['d'])})
  assert.equal(pairs.get('a').original,original[0])
  assert.equal(pairs.get('a').retry,retry[3])
  assert.equal(pairs.get('b').original,original[1])
  assert.equal(pairs.get('d'),undefined)
  assert.equal(pairs.get('e').retry,retry[1],'A passing output reference can still be compared')
  assert.deepEqual(retryComparison(original,[]).groups,
    {recovered:new Set(),persistent:new Set(),regressed:new Set(),missing:new Set(['a','c','d'])})
  assert.deepEqual(retryComparison(original,[sample('c'),sample('other','unknown')]).groups,
    {recovered:new Set(['c']),persistent:new Set(),regressed:new Set(),missing:new Set(['a','d'])},
    'A narrower retry must not carry forward earlier recoveries')
  assert.deepEqual({original,retry},before)
})

test('group full errors in first-seen order, at most once per execution, across phase and process filters', () => {
  const prefix = 'x'.repeat(300)
  const samples = [
    {...sample('a','Rejected','Malformed JSON','Rejected'),warmup:true},sample('b'),
    sample('a','Malformed JSON',prefix+'1'),sample('b','Rejected',prefix+'2'),
    sample('b',''),sample('b','rejected'),sample('a','Rejected')
  ]
  const groups = (query='',id='',phase='all') =>
    entries(failureGroups(query)(samples,failureSearch(query).find(samples,id,phase)))
  assert.deepEqual(groups(),[
    ['Rejected',[0,3,6]],['Malformed JSON',[0,2]],[prefix+'1',[2]],[prefix+'2',[3]],['',[4]],['rejected',[5]]
  ])
  assert.deepEqual(groups('  jSoN '),[['Malformed JSON',[0,2]]])
  assert.deepEqual(groups('warmup 1'),[['Rejected',[0]],['Malformed JSON',[0]]])
  assert.deepEqual(groups('reject','b','measured'),[['Rejected',[3]],['rejected',[5]]])
  assert.equal(groups('.*').length,0)
})

test('appending live failures keeps prior grouping stable and avoids rereading old diagnostics', () => {
  let reads = 0
  const errors = []
  Object.defineProperty(errors,0,{get() { reads++; return 'shared message' }})
  const group = failureGroups('message')
  const samples = Array.from({length:20000},(_,i) => ({processId:'a',iteration:i+1,warmup:false,errors}))
  const indices = samples.map((_,i) => i)
  const previous = group(samples.slice(0,-1),indices.slice(0,-1))
  reads = 0
  assert.equal(group(samples,indices)[0].indices.length,20000)
  assert.equal(previous[0].message,'shared message')
  assert.equal(previous[0].indices.length,19999)
  assert.equal(reads,1)
})

test('live grouping shares untouched groups and resets when filters or samples replace the prefix', () => {
  const group = failureGroups('')
  const samples = [sample('a','first'),sample('b','second'),sample('a','first','third')]
  const original = group(samples,[0,1])
  const appended = group(samples,[0,1,2])
  assert.equal(original[1],appended[1])
  assert.deepEqual(original[0].indices,[0])
  assert.deepEqual(appended[0].indices,[0,2])
  assert.equal(group(samples.concat(sample('a')),[0,1,2]),appended,'Passing samples leave all groups untouched')
  assert.deepEqual(entries(group(samples,[0,2])),[['first',[0,2]],['third',[2]]])
  assert.deepEqual(entries(group(samples,[1])),[['second',[1]]])
  assert.deepEqual(entries(group([samples[0],sample('b','replaced')],[1])),[['replaced',[1]]])
})
