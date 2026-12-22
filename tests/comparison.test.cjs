const { test } = require('node:test')
const assert = require('node:assert/strict')
const { comparisonRows } = require('../dist/shared/comparison')
const { MiB } = require('../dist/shared/stats')

function report(times = [90,100,110]) {
  const processes = ['resize','encode'].map(id => ({id,selected:true}))
  const samples = processes.flatMap(({id}) => [500,...times].map((wallMs,i) => ({
    processId:id, iteration:i || 1, warmup:i===0, errors:[], wallMs,
    rss:i*MiB, reported:{score:i}
  })))
  const options = {iterations:times.length,warmups:1,units:1}
  const measurements = [{id:'score',name:'Quality',unit:'pts'}]
  return {task:{processes,options,measurements}, iterations:times.length, state:'completed', samples}
}

function unavailable(row,reason) {
  assert.equal(row.difference,undefined)
  assert.equal(row.change,undefined)
  assert.equal(row.reason,reason)
}

test('a short successful subset stays visible without a delta or excluding its complete sibling', () => {
  const a = report(), b = report([70,80,90])
  b.samples[1].wallMs = 50.2
  b.samples[2].errors.push('exit code')
  b.samples[3].errors.push('check failed')
  b.failed = 2
  const original = structuredClone([a,b])
  const [partial,complete] = comparisonRows(a,b,'time').rows
  assert.equal(partial.before.mean,100)
  assert.equal(partial.after.mean,50.2)
  assert.equal(partial.after.count,1)
  assert.equal(partial.after.expected,3)
  unavailable(partial,'B · 2 failed iterations')
  assert.equal(complete.difference,-20)
  assert.equal(complete.change,-20)
  const [swapped,sibling] = comparisonRows(b,a,'time').rows
  unavailable(swapped,'A · 2 failed iterations')
  assert.deepEqual(swapped.before,partial.after)
  assert.equal(sibling.difference,20)
  assert.equal(sibling.change,25)
  assert.deepEqual([a,b],original)
})

test('warmup errors disqualify a process even with full measurement coverage', () => {
  const a = report(), b = report()
  b.samples[0].errors.push('warmup failed')
  const [row] = comparisonRows(a,b,'time').rows
  assert.equal(row.after.mean,100)
  assert.equal(row.after.count,3)
  unavailable(row,'B · Warmup failed')
  a.samples[1].errors.push('two','errors')
  unavailable(comparisonRows(a,b,'time').rows[0],'A · 1 failed iteration\nB · Warmup failed')
  for (const sample of b.samples) sample.errors.push('failed')
  const [none] = comparisonRows(report(),b,'time').rows
  assert.equal(none.after.count,0)
  assert.equal(none.after.mean,undefined)
  unavailable(none,'B · Warmup and iteration errors')
})

test('run state and run errors block every process even if its samples are complete', () => {
  const a = report()
  for (const [state,reason] of [['stopped','Run stopped'],['interrupted','Run interrupted'],['running','Run in progress']]) {
    const b = {...report(),state}
    b.samples.pop()
    const rows = comparisonRows(a,b,'time').rows
    for (const row of rows) unavailable(row,'B · ' + reason)
    assert.equal(rows[0].after.mean,100)
    assert.equal(rows[1].after.mean,95)
  }
  for (const row of comparisonRows({...a,error:'read error'},report(),'time').rows) unavailable(row,'A · Run error')
})

test('missing executions and missing metric values are distinct and local to their process', () => {
  const a = report(), b = report()
  b.samples[2].rss = null
  delete b.samples[3].reported.score
  for (const metric of ['memory','output:score']) {
    const [row,sibling] = comparisonRows(a,b,metric).rows
    unavailable(row,'B · Missing metric values')
    assert.equal(row.after.count,2)
    assert.equal(row.after.mean,metric === 'memory' ? 2 : 1.5)
    assert.equal(sibling.change,0)
  }
  assert.equal(comparisonRows(a,b,'time').rows[0].change,0)
  b.samples.pop()
  b.samples.shift()
  const [first,last] = comparisonRows(a,b,'time').rows
  unavailable(first,'B · Incomplete warmups')
  unavailable(last,'B · Incomplete iterations')
  assert.equal(last.after.mean,95)
})

test('a repeated record cannot stand in for a missing iteration in saved history', () => {
  const a = report(), b = report()
  b.samples[1] = b.samples[2]
  const [row,sibling] = comparisonRows(a,b,'time').rows
  unavailable(row,'B · Incomplete iterations')
  assert.equal(sibling.change,0)
})

test('processes and custom metrics must be selected on both sides, in matching units', () => {
  const a = report(), b = report()
  b.task.processes[0].selected = false
  const onlyA = comparisonRows(a,b,'time').rows[0]
  unavailable(onlyA,'Only in A')
  assert.equal(onlyA.after,undefined)
  unavailable(comparisonRows(b,a,'time').rows.find(row => row.p.id === 'resize'),'Only in B')
  b.task.measurements[0].unit = 'stars'
  const {left,right,rows} = comparisonRows(a,b,'output:score')
  assert.equal(left.unit,'pts')
  assert.equal(right.unit,'stars')
  assert.equal(rows[1].before.mean,2)
  assert.equal(rows[1].after.mean,2)
  unavailable(rows[1],'Units differ')
  b.task.measurements = []
  const oneSided = comparisonRows(a,b,'output:score')
  assert.equal(oneSided.right,undefined)
  const missing = oneSided.rows[1]
  unavailable(missing,'B · Metric not recorded')
  assert.equal(missing.after.mean,undefined)
  assert.equal(missing.after.count,0)
})

test('intentional changes use each saved iteration count, selection order and throughput scale', () => {
  const a = report([50,50]), b = report([100])
  b.task.options.units = 4
  b.task.processes.reverse()
  b.task.processes[1].name = 'New label'
  const [row] = comparisonRows(a,b,'throughput').rows
  assert.equal(row.p.name,'New label')
  assert.equal(row.before.expected,2)
  assert.equal(row.after.expected,1)
  assert.equal(row.before.mean,20)
  assert.equal(row.after.mean,40)
  assert.equal(row.difference,20)
  assert.equal(row.change,100)
})

test('zero baselines retain absolute differences and non-finite arithmetic never becomes a change', () => {
  const a = report([0]), b = report([25])
  const [zero] = comparisonRows(a,b,'time').rows
  assert.equal(zero.difference,25)
  assert.equal(zero.change,undefined)
  assert.equal(zero.reason,'Zero baseline')
  assert.equal(comparisonRows(b,a,'time').rows[0].change,-100)
  unavailable(comparisonRows(a,b,'throughput').rows[0],'A · Missing metric values')
  a.samples[1].reported.score = -8
  b.samples[1].reported.score = -6
  assert.equal(comparisonRows(a,b,'output:score').rows[0].change,25)
  a.samples[1].reported.score = -Number.MAX_VALUE
  b.samples[1].reported.score = Number.MAX_VALUE
  unavailable(comparisonRows(a,b,'output:score').rows[0],'Change out of range')
})
