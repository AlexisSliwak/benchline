const assert = require('node:assert/strict')
const { test } = require('node:test')
const { newTask, newProcess, newRule } = require('../dist/shared/model')
const { schedule } = require('../dist/desktop/runner')
const { selection, validStep } = require('../dist/shared/runPlan')
const { sampleTask, retryPlan } = require('../dist/shared/quickDiagnosis')

function fixture() {
  const task = newTask('Iteration')
  Object.assign(task.options,{iterations:7,warmups:3,keep:'all'})
  task.processes = ['off','reference','candidate','other'].map((id,i) => ({
    ...newProcess(i), id, name:'Name', command:'tool', selected:i>0
  }))
  return task
}

test('a single round uses the same phase, iteration, rotation and output reference as the full schedule', () => {
  for (const order of ['rotate','grouped','random']) for (const fixed of [true,false]) {
    const task=fixture()
    task.options.order=order
    if (fixed) task.checks.push(newRule('same'))
    const full=[...schedule(task)]
    const single={...task,options:{...task.options,iterations:1,warmups:0,keep:'none'}}
    for (const warmup of [true,false]) {
      const limit=warmup ? 3 : 7
      for (let iteration=1;iteration<=limit;iteration++) {
        const expected=full.filter(s=>s.iteration===iteration && s.warmup===warmup)
        const actual=[...schedule(single,selection(single),{iteration,warmup})]
        assert.equal(actual.length,3)
        if (fixed) assert.equal(actual[0].spec.id,'reference')
        if (order==='random') {
          const byName=(a,b)=>a.spec.id.localeCompare(b.spec.id)
          actual.sort(byName)
          expected.sort(byName)
        }
        assert.deepEqual(actual,expected)
      }
    }
  }
})

test('an explicit trial step is a whole number inside the selected phase of the original plan', () => {
  const {options}=fixture()
  for (const warmup of [true,false]) {
    const end=warmup ? options.warmups : options.iterations
    for (const iteration of [1,end]) assert.ok(validStep({iteration,warmup},options))
    for (const iteration of [0,-1,1.5,end+1,'1',NaN,Infinity,null,false]) assert.ok(!validStep({iteration,warmup},options))
  }
  for (const bad of [{},null,[],1,undefined,{iteration:1},{iteration:1,warmup:'true'}]) assert.ok(!validStep(bad,options))
  assert.ok(!validStep({warmup:true,iteration:1},{...options,warmups:0}))
})

test('rerunning one sample selects by saved identity and adds only a required reference', () => {
  for (const shared of [true,false]) {
    const task=fixture()
    const owner=shared ? task : task.processes[2]
    owner.checks.push(newRule('same'))
    task.preview=true
    const run={task,previews:false}
    const original=structuredClone(run)
    const trial=sampleTask(run,'candidate')
    assert.equal(trial.preview,false)
    assert.deepEqual(trial.processes.map(p=>p.id),['reference','candidate'])
    assert.deepEqual(sampleTask(run,'reference').processes.map(p=>p.id),['reference'])
    assert.deepEqual(sampleTask(run,'other').processes.map(p=>p.id),shared ? ['reference','other'] : ['other'])
    assert.equal(sampleTask(run,'off'),undefined)
    assert.equal(sampleTask(run,'unknown'),undefined)
    const step={iteration:3,warmup:true}
    const retry=retryPlan(trial,[{processId:'candidate',errors:['bad']}],step)
    assert.deepEqual(retry.task.processes,trial.processes)
    assert.ok(validStep(step,retry.task.options),'a retry must preserve the original bounds')
    assert.equal(retry.task.options.keep,'none')
    assert.deepEqual(run,original)
  }
})
