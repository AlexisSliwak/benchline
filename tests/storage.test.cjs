const test = require('node:test')
const assert = require('node:assert/strict')
const { appendFile, mkdtemp, mkdir, readFile, writeFile, rm, readdir } = require('node:fs/promises')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { machineInfo, examples } = require('../dist/desktop/examples')
const { benchmark, makeRun } = require('../dist/desktop/runner')
const { Storage, csv } = require('../dist/desktop/storage')
const { newProcess, newTask } = require('../dist/shared/model')
const { metric, summarize } = require('../dist/shared/stats')

async function temp(t) {
  const path = await mkdtemp(join(tmpdir(),'benchline-store-'))
  t.after(()=>rm(path,{recursive:true,force:true}))
  return path
}
const runtime = {examples:resolve('resources'),artifacts:''}
function taskFixture() {
  const task = newTask('Frame rate')
  task.options = {...task.options,iterations:3,warmups:1}
  task.processes=[{ ...newProcess(0),command:process.execPath,name:'demo',args:['-e',
    `const n=+process.argv[1];console.log(JSON.stringify({stats:{fps:30+n}}));console.error('delta='+(-n*2))`,'{{iteration}}'] }]
  task.measurements=[
    {id:randomUUID(),name:'FPS',unit:'fps',source:'stdout',format:'pointer',selector:'/stats/fps',min:'30',max:'32'},
    {id:randomUUID(),name:'Delta',unit:'dB',source:'stderr',format:'regex',selector:'delta=(-?[0-9.]+)',min:'',max:''}]
  return task
}
test('reported metrics, bounds, snapshots, examples and CSV round trip', async t=>{
  const root = await temp(t)
  const store = new Storage(root)
  await store.initialize(runtime.examples)
  assert.deepEqual(store.warnings,[])
  assert.equal((await store.list()).length,4)
  const task = taskFixture()
  const run = makeRun(task,machineInfo(false,'test'),'incremental')
  task.name = 'edited name'
  await store.create(run)
  await benchmark(run,runtime,new AbortController().signal,{active(){},async finished(s){await store.sample(run.id,s)}})
  await store.finish(run)
  assert.equal(run.failed,1)
  assert.match(run.samples.at(-1).errors[0],/at most 32/)
  assert.equal(run.name,'Frame rate')
  assert.equal(run.task.name,'Frame rate')
  const [fps,volume] = run.task.measurements.map(v=>'output:'+v.id)
  assert.equal(metric(run.samples[0],volume),-2)
  assert.equal(summarize(run.samples,volume).mean,-3)
  assert.equal(summarize(run.samples,fps).mean,31.5)
  const restored = await store.read(run.id)
  assert.deepEqual(JSON.parse(JSON.stringify(run)),restored)
  assert.match(csv(restored),/"FPS \(fps\)","Delta \(dB\)"/)
  assert.match(csv(restored),/,32,-4\r\n/)
  await store.initialize(runtime.examples)
  assert.equal((await store.list()).length,5)
  const path = join(store.artifacts,run.id,'1')
  await mkdir(path,{recursive:true})
  await writeFile(join(path,'stdout'),'keep')
  await store.remove(run.id)
  assert.equal((await store.list()).length,4)
  assert.deepEqual(await readdir(store.artifacts),[])
  await assert.rejects(store.read('../workspace'),/Invalid run/)
  await assert.rejects(store.remove('..'),/Invalid run/)
})

test('unclean termination recovers complete records and skips a torn line',async t=>{
  const root = await temp(t)
  const store = new Storage(root)
  await store.initialize()
  const run = makeRun(taskFixture(),machineInfo(false,'test'))
  await store.create(run)
  const controller = new AbortController()
  await benchmark(run,runtime,controller.signal,{active(){}, async finished(s){
    await store.sample(run.id,s)
    controller.abort()
  }})
  // A power loss may leave a partial final append and a running header.
  await appendFile(join(store.history,run.id,'samples.ndjson'),'{"iteration":2,"pro')
  const next = new Storage(root)
  await next.initialize()
  const result = await next.read(run.id)
  assert.equal(result.completed,1)
  assert.equal(result.samples[0].stdout.text,run.samples[0].stdout.text)
  assert.equal(result.state,'interrupted')
  assert.match(result.error,/damaged/)
  assert.equal((await next.list())[0].state,'interrupted')
})

test('save order is stable, broken workspace preserved and formula-like CSV cells protected',async t=>{
  const root=await temp(t)
  const store=new Storage(root)
  await store.initialize()
  const changes=Array.from({length:10},(_,i)=>({...examples(),current:'x'+i}))
  const saves = changes.map(w=>store.save(w))
  assert.equal(store.saving,true)
  await store.flush()
  assert.equal(store.saving,false)
  await Promise.all(saves)
  assert.equal((await store.workspace()).current,'x9')
  const broken='{ "tasks": [oops'
  await writeFile(store.file,broken)
  const next=new Storage(root)
  await next.initialize()
  assert.equal(next.warnings.length,1)
  const backup=(await readdir(root)).find(f=>f.startsWith('workspace.json.unreadable'))
  assert.equal(await readFile(join(root,backup),'utf8'),broken)
  assert.equal((await next.workspace()).tasks.length,4)
  const task=taskFixture()
  task.name='=SUM(1,2)'
  task.processes[0].name='-one\ntwo"three'
  const run=makeRun(task,machineInfo(false,'test'),'@someone')
  await benchmark(run,runtime,new AbortController().signal,{active(){},async finished(){}})
  const output=csv(run)
  assert.match(output,/"'=SUM\(1,2\)"/)
  assert.match(output,/"'@someone"/)
  assert.match(output,/"'-one\ntwo""three"/)
})
