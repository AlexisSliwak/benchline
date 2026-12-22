const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { Storage } = require('../dist/desktop/storage')
const { comparisonRows } = require('../dist/shared/comparison')
const { processResults, MiB, summarize } = require('../dist/shared/stats')

function report() {
  const processes = ['a','b','c'].map(id => ({id, selected:true}))
  const samples = processes.flatMap(({id},i) => [500, 30-i*10, 32-i*10].map((wallMs,j) => ({
    processId:id, iteration:j || 1, warmup:j===0, errors:[], wallMs,
    rss:(20+j)*MiB, userMs:1, systemMs:2
  })))
  return {task:{processes,options:{iterations:2,warmups:1,units:1}}, iterations:2, state:'completed', samples}
}

test('time rankings and process statistics use the same saved samples and leave their order intact', () => {
  const run = report()
  const original = structuredClone(run)
  const {ranking,byId} = processResults(run)
  assert.deepEqual(ranking.map(row => [row.spec.id,row.time.mean]), [['c',11],['b',21],['a',31]])
  const c = byId.get('c')
  assert.equal(c.time.median,11)
  assert.equal(c.time.p95,11.9)
  assert.equal(c.time.min,10)
  assert.equal(c.time.max,12)
  assert.equal(c.time.sd,Math.SQRT2)
  assert.equal(c.time.cv,Math.SQRT2 / 11 * 100)
  assert.equal(c.memory,22)
  assert.equal(c.cpu,27.5)
  assert.equal(c.samples.length,3)
  assert.equal(c.measured,2)
  assert.deepEqual(run,original)
})

test('errors, missing times and incomplete series remain inspectable without winning', () => {
  const run = report()
  run.samples[0].errors.push('warmup error')
  run.samples[4].errors.push('check failed')
  run.samples[7].wallMs = null
  const {ranking,byId} = processResults(run)
  assert.deepEqual(ranking,[])
  assert.equal(byId.get('a').time.mean,31)
  assert.equal(byId.get('b').time.mean,22)
  assert.equal(byId.get('b').firstError,run.samples[4])
  assert.equal(byId.get('b').errors,1)
  assert.equal(byId.get('c').time.count,1)
  assert.ok([...byId.values()].every(row => !row.complete))
  const partial = report()
  partial.samples.pop()
  assert.deepEqual(processResults(partial).ranking.map(r=>r.spec.id),['b','a'])
  assert.equal(processResults(partial).byId.get('c').measured,1)
})

test('live and unfinished runs cannot declare winners even if a process finished early', () => {
  for (const state of ['running','stopped','interrupted']) {
    const run = {...report(),state}
    assert.deepEqual(processResults(run).ranking,[])
    assert.equal(processResults(run).byId.get('c').time.mean,11)
  }
})

test('zero and tied times are valid, and unselected processes do not enter the ranking', () => {
  const run = report()
  run.task.processes[0].selected = false
  for (const sample of run.samples) sample.wallMs = 0
  const {ranking,byId} = processResults(run)
  assert.equal(byId.has('a'),false)
  assert.deepEqual(ranking.map(r=>r.time.mean),[0,0])
  assert.equal(ranking[0].time.cv,null)
  assert.equal(byId.get('b').cpu,undefined)
})

test('a recovered journal cannot substitute a repeat for a missing iteration or warmup', async t => {
  const root = await mkdtemp(join(tmpdir(),'benchline-results-'))
  t.after(() => rm(root,{recursive:true,force:true}))
  const store = new Storage(root)
  await store.initialize()
  const run = {...report(), id:'recovered'}
  await store.create({...run,samples:[]})
  run.samples[8] = run.samples[7]
  run.samples.splice(3,1)
  for (const sample of run.samples) await store.sample(run.id,sample)
  const saved = await store.read(run.id)
  assert.equal(saved.state,'completed')
  assert.deepEqual(saved.samples,run.samples)
  const {ranking,byId} = processResults(saved)
  assert.deepEqual(ranking.map(r=>r.spec.id),['a'])
  assert.equal(byId.get('b').time.mean,21)
  assert.equal(byId.get('c').time.count,2)
  assert.equal(byId.get('c').measured,2)
  assert.deepEqual([...byId.values()].map(r=>r.complete),[true,false,false])
  const {rows} = comparisonRows(report(),saved,'time')
  assert.deepEqual(rows.map(r=>r.reason),['','B · Incomplete warmups','B · Incomplete iterations'])
  assert.equal(rows[0].difference,0)
})

test('each phase needs its own planned iterations, in any order, even for a live process', () => {
  const run = report()
  run.task.options.warmups = 2
  for (const s of run.samples.filter(s=>s.warmup)) run.samples.push({...s,iteration:2})
  run.samples.reverse()
  const ranked = () => processResults(run).ranking.map(r=>r.spec.id)
  assert.deepEqual(ranked(),['c','b','a'])
  run.samples[0].iteration = 1
  assert.deepEqual(ranked(),['b','a'])
  assert.equal(comparisonRows(report(),run,'time').rows[2].reason,'B · Incomplete warmups')
  for (const iteration of [0,1.5,3]) {
    run.samples[1].iteration = iteration
    assert.deepEqual(ranked(),['a'])
  }
  run.samples.push({...run.samples.at(-1),warmup:false,wallMs:null})
  assert.deepEqual(ranked(),[])
  run.samples.pop()
  run.state = 'running'
  const live = processResults(run)
  assert.equal(live.byId.get('a').complete,true)
  assert.equal(live.byId.get('c').complete,false)
  assert.deepEqual(live.ranking,[])
})

test('peak memory and average CPU use independent finite readings from successful measurements', () => {
  const run = report()
  const [warmup,a1,a2,,b1,b2,,c1,c2] = run.samples
  Object.assign(warmup,{rss:999*MiB,userMs:9999})
  Object.assign(a1,{wallMs:null,rss:40*MiB})
  Object.assign(a2,{wallMs:2,rss:null,userMs:5,systemMs:0})
  Object.assign(b1,{wallMs:NaN,rss:Infinity})
  Object.assign(b2,{wallMs:0,rss:0})
  Object.assign(c1,{userMs:null,rss:null})
  Object.assign(c2,{systemMs:Infinity,rss:NaN})
  const {byId,ranking} = processResults(run)
  assert.deepEqual(ranking.map(r=>r.spec.id),['c'])
  assert.deepEqual([...byId.values()].map(r=>[r.memory,r.cpu]),[[40,250],[0,undefined],[undefined,undefined]])
  assert.equal(byId.get('b').time.mean,0)
  c1.userMs = c1.systemMs = 0
  Object.assign(c2,{errors:['failed','exit'],rss:99*MiB,systemMs:1})
  const result = processResults(run).byId.get('c')
  assert.equal(result.cpu,0)
  assert.equal(result.memory,undefined)
  assert.equal(result.errors,1)
  assert.equal(result.firstError,c2)
})

test('shuffled samples retain exact time statistics and the mean of individual CPU percentages', () => {
  const run = report()
  run.task.options.warmups = 0
  run.iterations = run.task.options.iterations = 1000
  run.samples = Array.from({length:run.iterations},(_,i) => ({
    ...run.samples[1], iteration:i+1, wallMs:1+(i*97%997)/100, userMs:i%7, systemMs:0.125
  })).reverse()
  const {byId,ranking} = processResults(run)
  const a = byId.get('a')
  assert.deepEqual(a.time,summarize(run.samples,'time'))
  assert.equal(a.time.mean,5.96797)
  assert.ok(Math.abs(a.cpu - summarize(run.samples,'cpu').mean) < 1e-10)
  assert.equal(ranking[0].time,a.time)
  assert.deepEqual(a.samples,run.samples)
  assert.equal(byId.get('b').time,null)
  assert.equal(byId.get('b').complete,false)
  assert.deepEqual(processResults({...run,error:'read error'}).ranking,[])
})

test('unavailable means and a failed sibling leave complete processes eligible', () => {
  const run = report()
  run.samples[1].wallMs = run.samples[2].wallMs = Number.MAX_VALUE
  run.samples[3].errors.push('warmup failed')
  const {ranking,byId} = processResults(run)
  assert.deepEqual(ranking.map(r=>r.spec.id),['c'])
  assert.equal(byId.get('a').time.count,2)
  assert.equal(byId.get('a').complete,false)
  assert.equal(byId.get('b').firstError,run.samples[3])
  assert.deepEqual(comparisonRows(report(),run,'time').rows.map(r=>r.reason),
    ['B · Mean unavailable','B · Warmup failed',''])
})
