const { test } = require('node:test')
const assert = require('node:assert/strict')
const { newProcess, newRule, newTask } = require('../dist/shared/model')
const { retryPlan } = require('../dist/shared/quickDiagnosis')

function fixture() {
  const task = newTask('Quick check')
  task.processes = ['off','original','same','other','tail'].map((id,i) => ({
    ...newProcess(i), id, name:'Duplicate', command:'tool', args:[id], selected:i!==0,
    checks:id==='same' ? [newRule('same')] : []
  }))
  task.preview = false
  task.options.keep = 'all'
  task.options.order = 'random'
  return task
}
const failure = processId => ({processId, errors:['Failed']})
const pass = processId => ({processId, errors:[]})
const ids = plan => plan.task.processes.map(p => p.id)

test('retry includes only selected completed failures, in task order, without changing the task', () => {
  const task = fixture()
  const before = structuredClone(task)
  const plan = retryPlan(task,[failure('tail'),pass('original'),failure('other'),failure('off'),failure('unknown')])
  assert.deepEqual(ids(plan),['other','tail'])
  assert.equal(plan.reference,undefined,'A comparison on a process outside the retry needs no reference')
  assert.equal(plan.failed,2)
  assert.deepEqual(plan.task.options,{...task.options,iterations:1,warmups:0,keep:'none'})
  assert.equal(plan.task.preview,false)
  assert.deepEqual(task,before)
  assert.equal(retryPlan(task,[]),undefined)
  assert.equal(retryPlan(task,[pass('original'),failure('off')]),undefined)
})

test('retry preserves the original first selected process for task and process comparisons', () => {
  for (const shared of [true,false]) {
    const task = fixture()
    const candidate = shared ? 'other' : 'same'
    if (shared) task.checks = [{...newRule('same'),source:'stderr'}]
    const plan = retryPlan(task,[pass('original'),pass('tail'),failure(candidate)])
    assert.deepEqual(ids(plan),['original',candidate])
    assert.deepEqual(plan.task.checks,task.checks)
    assert.deepEqual(plan.task.processes[1],task.processes.find(p => p.id===candidate))
    assert.equal(plan.reference.id,'original')
    assert.equal(plan.failed,1)
    assert.equal(plan.compares,true)
    const again = retryPlan(plan.task,[failure('original'),failure(candidate)])
    assert.deepEqual(ids(again),['original',candidate],'A failed reference must only run once')
    assert.equal(again.failed,2)
    assert.equal(again.reference.id,'original')
  }
})

test('a stopped check with only a failed reference does not imply a successful comparison', () => {
  const task = fixture()
  task.checks = [newRule('same')]
  const plan = retryPlan(task,[failure('original')])
  assert.deepEqual(ids(plan),['original'])
  assert.equal(plan.reference.id,'original')
  assert.equal(plan.compares,false)
  task.checks = []
  task.processes[1].checks = [newRule('same')]
  const noCandidate = retryPlan(task,[failure('original'),failure('tail')])
  assert.deepEqual(ids(noCandidate),['original','tail'])
  assert.equal(noCandidate.compares,false,'A rule only on the reference has no other output to check')
})
