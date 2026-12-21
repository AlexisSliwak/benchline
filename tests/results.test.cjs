const { test } = require('node:test')
const assert = require('node:assert/strict')
const { processResults, MiB } = require('../dist/shared/stats')

function report() {
  const processes = ['a','b','c'].map(id => ({id, selected:true}))
  const samples = processes.flatMap(({id},i) => [500, 30-i*10, 32-i*10].map((wallMs,j) => ({
    processId:id, iteration:j || 1, warmup:j===0, errors:[], wallMs,
    rss:(20+j)*MiB, userMs:1, systemMs:2
  })))
  return {task:{processes}, iterations:2, state:'completed', samples}
}

test('time rankings and process statistics use the same saved samples and leave their order intact', () => {
  const run = report()
  const original = structuredClone(run)
  const {ranking,byId} = processResults(run)
  assert.deepEqual(ranking.map(row => [row.spec.id,row.time.mean]), [['c',11],['b',21],['a',31]])
  const c = byId.get('c')
  assert.equal(c.time.median,11)
  assert.equal(c.time.p95,11.9)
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
