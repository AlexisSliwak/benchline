const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { setImmediate: nextTurn } = require('node:timers/promises')
const { newTask, newProcess, newRule } = require('../dist/shared/model')
const { RunPause } = require('../dist/desktop/pause')
const { makeRun, benchmark } = require('../dist/desktop/runner')
const { machineInfo } = require('../dist/desktop/examples')

function fixture() {
  const task=newTask('Paused run')
  task.options={...task.options,iterations:1,warmups:1}
  task.checks=[newRule('same')]
  task.processes=['Reference','Other'].map((name,i)=>({
    ...newProcess(i),name,command:process.execPath,args:['-e','console.log("value")']
  }))
  const run=makeRun(task,machineInfo(false,'test'))
  const controller=new AbortController()
  const events=[]
  const pause=new RunPause(run,controller.signal,value=>events.push(value?.phase ?? null))
  return {events,run,pause,controller}
}

test('pause requests are idempotent, cancellable, and ignored on the last launch',async()=>{
  const {pause,run,events}=fixture()
  pause.request(true)
  pause.request(true)
  assert.equal(pause.waiting,undefined)
  pause.resume()
  pause.betweenExecutions()
  assert.equal(run.pausedMs,undefined)
  pause.request(false)
  const first=pause.waiting
  assert.ok(first)
  pause.request(false)
  assert.equal(first,pause.waiting)
  pause.resume()
  await first
  pause.resume()
  assert.ok(Number.isSafeInteger(run.pausedMs))
  run.completed=run.total-1
  pause.request(true)
  assert.equal(pause.state,null)
  assert.deepEqual(events,['pending',null,'paused',null])
})

test('cancelling before the first launch releases the pause without starting a process',async()=>{
  const {run,controller,pause}=fixture()
  pause.request(false)
  let launches=0
  const result=benchmark(run,{},controller.signal,{pause,active(){launches++},async finished(){}})
  await nextTurn()
  assert.equal(launches,0)
  controller.abort()
  await result
  assert.equal(pause.state,null)
  assert.equal(run.state,'stopped')
  assert.equal(launches,0)
  assert.equal(run.completed,0)
})

test('a new pause during resume still blocks the next launch and preserves a failed warmup',async()=>{
  const {run,controller,pause}=fixture()
  run.task.processes[1].args=['-e','console.log(process.argv[1]==="warmup" ? "different" : "value")','{{phase}}']
  let launches=0
  const parked=new EventTarget()
  const ready=once(parked,'parked')
  const result=benchmark(run,{home:process.cwd(),examples:process.cwd(),artifacts:process.cwd()},controller.signal,{
    pause,
    active(){
      if (++launches===2) pause.request(true)
    },
    async finished(){
      pause.betweenExecutions()
      if (pause.waiting) parked.dispatchEvent(new Event('parked'))
    }
  })
  await Promise.race([ready,result])
  assert.equal(pause.state?.phase,'paused',run.error)
  assert.equal(run.completed,2)
  assert.equal(run.failed,1)
  pause.resume()
  pause.request(false)
  await nextTurn()
  assert.equal(launches,2)
  pause.resume()
  await result
  assert.equal(run.completed,4)
  assert.equal(run.state,'completed')
  assert.deepEqual(run.samples.map(s=>[s.warmup,!!s.errors.length]),[[true,false],[true,true],[false,false],[false,false]])
})
