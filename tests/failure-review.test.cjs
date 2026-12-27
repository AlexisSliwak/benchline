const assert = require('node:assert/strict')
const test = require('node:test')
const { failureSearch, samplePhase } = require('../dist/shared/failureReview.js')

test('failure search keeps repeated and multi-error samples in execution order', () => {
  const first = {processId:'a',iteration:3,warmup:false,errors:['Exit code 1','Invalid JSON']}
  const samples = [
    {...first,warmup:true}, {...first,errors:[]}, first, {...first,errors:['Invalid JSON again']},
    {...first,processId:'b'}, {...first,errors:['']}
  ]
  const all = failureSearch(' ')
  assert.deepEqual(all.find(samples,'','all'),[0,2,3,4,5])
  assert.equal(all.message(samples[1]),null)
  assert.deepEqual(all.find(samples,'a','warmup'),[0])
  assert.deepEqual(all.find(samples,'b','warmup'),[])
  const json = failureSearch('  jsON  ')
  assert.deepEqual(json.find(samples,'a','measured'),[2,3])
  assert.equal(json.message(first),'Invalid JSON')
  assert.equal(all.message(first),'Exit code 1')
  assert.deepEqual(failureSearch('iteration 3').find(samples,'','all'),[2,3,4,5])
  assert.equal(samplePhase(samples[0]),'Warmup 3')
  assert.deepEqual(failureSearch('.*').find(samples,'','all'),[])
})

test('live filtering does not rescan old errors as samples arrive', () => {
  let scans = 0
  const errors = []
  Object.defineProperty(errors,0,{get() { scans++; return 'Diagnostic marker' }})
  const samples = Array.from({length:20000},(_,i) => ({
    iteration:Math.floor(i/2)+1,warmup:false,processId:i%2 ? 'b' : 'a',errors
  }))
  const review = failureSearch('marker')
  const first = review.find(samples.slice(0,19999),'','all')
  assert.equal(first.length,19999)
  scans = 0
  const latest = review.find(samples,'','all')
  assert.equal(latest.length,20000)
  assert.equal(latest.at(-1),19999)
  assert.equal(scans,1,'Only the new diagnostic needs searching')
})
