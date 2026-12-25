const { test } = require('node:test')
const assert = require('node:assert/strict')
const { comparisonRows } = require('../dist/shared/comparison')
const { restoreView } = require('../dist/shared/preferences')
const { MiB, summarize, statistics } = require('../dist/shared/stats')
const statisticIds = Object.keys(statistics)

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

const near = (actual,expected) => assert.ok(Math.abs(actual - expected) < 1e-9,`${actual} is not ${expected}`)
function scores(values) {
  const run = report(values)
  for (const s of run.samples) s.reported.score = s.warmup ? 9999 : values[s.iteration - 1]
  return run
}
function check(row,[before,after,difference,change]) {
  near(row.before.reading,before)
  near(row.after.reading,after)
  near(row.difference,difference)
  near(row.change,change)
  assert.equal(row.reason,'')
}

test('each statistic compares its own values, so an outlier can reverse the change', () => {
  // Out of order on purpose. B is usually faster, with one very slow iteration.
  const a = report([14,10,12,11,13]), b = report([9,62,8,11,10])
  const original = structuredClone([a,b])
  const expected = {mean:[12,20,8,800/12],median:[12,10,-2,-200/12],p95:[13.8,51.8,38,3800/13.8]}
  assert.deepEqual(statisticIds,Object.keys(expected))
  for (const statistic of statisticIds) {
    const {rows} = comparisonRows(a,b,'time',statistic)
    assert.equal(rows.length,2)
    for (const row of rows) check(row,expected[statistic])
    const [before,after,difference] = expected[statistic]
    check(comparisonRows(b,a,'time',statistic).rows[0],[after,before,-difference,-difference / after * 100])
    assert.deepEqual([rows[0].before.count,rows[0].after.expected],[5,5])
    const measured = b.samples.filter(s => s.processId === 'resize')
    assert.equal(rows[0].after.reading,summarize(measured,'time')[statistic],'Compare must show the saved statistic')
  }
  assert.deepEqual(comparisonRows(a,b,'time'),comparisonRows(a,b,'time','mean'))
  assert.deepEqual([a,b],original)
})

test('throughput statistics rank the throughput of each sample at its own scale', () => {
  const a = report([10,20,40,50,100]), b = report([10,20,40,50,100])
  b.task.options.units = 2
  for (const [statistic,value] of [['mean',41],['median',25],['p95',90]])
    check(comparisonRows(a,b,'throughput',statistic).rows[0],[value,value*2,value,100])
})

test('zero, negative and mixed baselines follow the chosen statistic', () => {
  const zeros = scores([0,0,0,0,50]), b = scores([0,0,5,10,10])
  const rows = (a,b,statistic) => comparisonRows(a,b,'output:score',statistic).rows[0]
  check(rows(zeros,b,'mean'),[10,5,-5,-50])
  check(rows(zeros,b,'p95'),[40,10,-30,-75])
  const zero = rows(zeros,b,'median')
  assert.equal(zero.before.reading,0)
  assert.equal(zero.difference,5)
  assert.equal(zero.change,undefined)
  assert.equal(zero.reason,'Zero baseline')
  // The mean is zero here, but the median is not.
  const mixed = scores([-20,-10,-4,14,20])
  assert.equal(rows(mixed,b,'mean').reason,'Zero baseline')
  check(rows(mixed,b,'median'),[-4,5,9,225])
  check(rows(scores([-8]),scores([-6]),'p95'),[-8,-6,2,25])
})

test('no statistic makes an ineligible process comparable or hides its sample count', () => {
  const first = run => run.samples.filter(s => s.processId === 'resize')
  const cases = {
    'B · Warmup failed': run => { first(run)[0].errors.push('failed') },
    'B · 1 failed iteration': run => { first(run)[1].errors.push('failed') },
    'B · Warmup and iteration errors': run => { for (const s of first(run).slice(0,2)) s.errors.push('failed') },
    'B · Incomplete warmups': run => { run.samples.shift() },
    'B · Incomplete iterations': run => { run.samples.splice(3,1) },
    'B · Missing metric values': run => { first(run)[2].wallMs = null },
    'B · Run stopped': run => { run.state = 'stopped' },
    'B · Run interrupted': run => { run.state = 'interrupted' },
    'B · Run in progress': run => { run.state = 'running' },
    'B · Run error': run => { run.error = 'read error' },
  }
  for (const statistic of statisticIds) {
    for (const [reason,change] of Object.entries(cases)) {
      const b = report()
      change(b)
      const [row] = comparisonRows(report(),b,'time',statistic).rows
      unavailable(row,reason)
      const summary = summarize(first(b),'time')
      assert.equal(row.after.reading,summary[statistic])
      assert.equal(row.after.count,summary.count)
      assert.equal(row.after.expected,3)
    }
    const units = report(), dropped = report(), removed = report()
    units.task.measurements[0].unit = 'stars'
    unavailable(comparisonRows(report(),units,'output:score',statistic).rows[0],'Units differ')
    dropped.task.measurements = []
    const [missing] = comparisonRows(report(),dropped,'output:score',statistic).rows
    unavailable(missing,'B · Metric not recorded')
    assert.equal(missing.after.reading,undefined)
    removed.task.processes[0].selected = false
    unavailable(comparisonRows(report(),removed,'time',statistic).rows[0],'Only in A')
    const failed = report()
    for (const s of first(failed)) s.errors.push('failed')
    const [none] = comparisonRows(report(),failed,'time',statistic).rows
    unavailable(none,'B · Warmup and iteration errors')
    assert.equal(none.after.reading,undefined)
    assert.equal(none.after.count,0)
  }
})

test('a statistic that overflows is unavailable by name without blocking the others', () => {
  const max = Number.MAX_VALUE
  const rows = (values,statistic) => comparisonRows(scores([1,1]),scores(values),'output:score',statistic).rows[0]
  unavailable(rows([max,max],'mean'),'B · Mean unavailable')
  assert.equal(rows([max,max],'median').after.reading,max)
  assert.equal(rows([max,max],'median').difference,max)
  // Interpolating between opposite extremes overflows, while their mean is zero.
  assert.equal(rows([-max,max],'mean').change,-100)
  unavailable(rows([-max,max],'median'),'B · Median unavailable')
  unavailable(rows([-max,max],'p95'),'B · 95th percentile unavailable')
  // An incomplete process keeps that reason even when its mean overflows too.
  const short = scores([max,max,max])
  short.samples.splice(3,1)
  for (const statistic of statisticIds)
    unavailable(comparisonRows(scores([1,1,1]),short,'output:score',statistic).rows[0],'B · Incomplete iterations')
})

test('a saved view keeps a known statistic and drops anything else without losing its pair', () => {
  const runs = [{id:'a',taskId:'t'},{id:'b',taskId:'t'}]
  const pair = {a:'a',b:'b',metric:'output:score'}
  const restore = comparison => restoreView(JSON.parse(JSON.stringify({page:'compare',comparison})),runs)
  for (const statistic of statisticIds) assert.deepEqual(restore({...pair,statistic}).comparison,{...pair,statistic})
  assert.deepEqual(restore(pair).comparison,pair)
  for (const statistic of ['p99','Median','','toString','__proto__',null,0,95,true,['median'],{median:1}]) {
    const view = restore({...pair,statistic})
    assert.deepEqual(view.comparison,pair,JSON.stringify(statistic))
    assert.equal(view.page,'compare')
  }
  const stale = restore({...pair,a:'gone',statistic:'median'})
  assert.equal(stale.comparison,undefined)
  assert.equal(stale.page,'history')
  assert.deepEqual(statistics,{mean:'Mean',median:'Median',p95:'95th percentile'})
})
