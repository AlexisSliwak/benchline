const assert=require('node:assert/strict')
const test=require('node:test')
const {newTask,newProcess,newRule}=require('../dist/shared/model')
const {schedule}=require('../dist/desktop/runner')
const {restoreView}=require('../dist/shared/preferences')
const {selection,executionAt,planCounts}=require('../dist/shared/runPlan')
const {estimatedWork,processResults}=require('../dist/shared/stats')

test('the plan matches every scheduled position, including warmup resets and fixed references',()=>{
  for (const order of ['rotate','grouped','random']) for (const count of [1,2,4]) for (const same of ['none','shared','first','last']) {
    const task=newTask('check plan')
    Object.assign(task.options,{order,warmups:3,iterations:5,delayMs:10})
    task.processes=Array.from({length:count+1},(_,i)=>({...newProcess(i),name:String(i),selected:i>0}))
    const owner=same==='first' ? task.processes[1] : same==='last' ? task.processes.at(-1) : task
    if (same!=='none') owner.checks.push(newRule('same'))
    const plan=selection(task)
    const rows=[...schedule(task)]
    assert.equal(rows.length,8*count)
    for (const [i,{spec,warmup,iteration}] of rows.entries()) {
      const step=executionAt(task.options,plan,i+1)
      assert.equal(step.warmup,warmup)
      assert.equal(step.iteration,iteration)
      const shuffled=order==='random' && (plan.fixed ? i%count!==0 && count>2 : count>1)
      if (shuffled) assert.equal(step.spec,undefined,'never predict an undrawn shuffle')
      else assert.equal(step.spec,spec)
    }
    for (const bad of [0,-1,.3,NaN,Infinity,rows.length+1]) assert.equal(executionAt(task.options,plan,bad),undefined)
    assert.deepEqual(planCounts(task.options,count),{measured:5*count,warmups:3*count,total:8*count,delayMs:(8*count-1)*10})
  }
})

test('plan totals respect zero selections and the final allowed execution',()=>{
  const task=newTask('limits')
  Object.assign(task.options,{iterations:10000,warmups:0,delayMs:3600000})
  assert.equal(executionAt(task.options,selection(task),1),undefined)
  assert.deepEqual(planCounts(task.options,0),{measured:0,warmups:0,total:0,delayMs:0})
  task.processes=[newProcess(0),newProcess(1)]
  assert.equal(executionAt(task.options,selection(task),20000).iteration,10000)
  assert.equal(planCounts(task.options,2).delayMs,71996400000)
})

test('sidebar sort is bounded, optional and independent of saved task order',()=>{
  for (const taskSort of ['name','recent','processes']) assert.equal(restoreView({taskSort},[]).taskSort,taskSort)
  for (const taskSort of [null,true,{},['name'],'constructor','__proto__','newest']) assert.equal(restoreView({taskSort},[]).taskSort,undefined)
})

test('live estimates weight each unfinished process and leave warmups, failures and unobserved commands out',()=>{
  const task=newTask('estimate')
  task.processes=[newProcess(0),newProcess(1)]
  Object.assign(task.options,{iterations:3,warmups:1,delayMs:25})
  const run={task,state:'running',iterations:3,processes:2,total:8,completed:0,failed:0,samples:[]}
  const work=()=>estimatedWork(run,processResults(run))
  function push(process,iteration,wallMs,warmup=false) {
    run.samples.push({processId:task.processes[process].id,iteration,wallMs,warmup,errors:[]})
    run.completed++
    return work()
  }
  assert.equal(push(0,1,3000,true),undefined)
  assert.equal(push(1,1,2000,true),undefined)
  assert.equal(push(0,1,100),undefined)
  assert.equal(push(1,1,300),2*100+2*300+3*25)
  assert.equal(push(0,2,200),150+2*300+2*25)
  run.pausedMs=9999
  assert.equal(work(),800)
  run.samples.at(-1).errors=['failed']
  assert.equal(work(),undefined)
  run.samples.at(-1).errors=[]
  run.failed=1
  assert.equal(work(),undefined)
  run.failed=0
  run.state='stopped'
  assert.equal(work(),undefined)
  run.state='running'
  assert.equal(push(1,2,null),undefined)
  run.samples.at(-1).wallMs=100
  assert.equal(push(1,3,200),150,'No delay follows the final execution')
  assert.equal(push(0,3,300),undefined)
})
