const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const { mkdtemp, readdir, rm, stat }=fs
const { basename, dirname, join, resolve }=require('node:path')
const { tmpdir }=require('node:os')
const { Storage }=require('../dist/desktop/storage')
const { importReport }=require('../dist/desktop/reports')
const { makeRun }=require('../dist/desktop/runner')
const { machineInfo }=require('../dist/desktop/examples')
const { newProcess, newTask }=require('../dist/shared/model')
const recordings=require('../resources/recordings.json')
const examples=recordings.filter(run=>run.example)

async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'benchline-new-runs-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return new Storage(join(dir,'workspace'))
}
// Storage calls fs/promises through its module object, so a test can observe or fail single writes.
function intercept(t,name,wrap) {
  const original=fs[name]
  fs[name]=wrap(original)
  t.after(()=>{ fs[name]=original })
}
function liveRun() {
  const task=newTask('Live')
  task.processes=[{...newProcess(0),name:'node',command:process.execPath,args:['-e','']}]
  return makeRun(task,machineInfo(false,'test'),'live')
}
const diskFull=()=>Object.assign(Error('Disk full'),{code:'ENOSPC'})
const staged=async store=>(await readdir(store.root)).filter(name=>name.startsWith('.report-'))
async function assertPrivate(dir) {
  if (process.platform==='win32') return // Windows has no POSIX permission bits.
  assert.equal((await stat(dir)).mode&0o777,0o700)
  for (const name of await readdir(dir)) assert.equal((await stat(join(dir,name))).mode&0o777,0o600)
}

test('first run writes each recorded example once, flushed and private',async t=>{
  const store=await setup(t)
  const writes=[]
  intercept(t,'writeFile',write=>(path,data,options)=>{ writes.push([basename(path),options]); return write(path,data,options) })
  intercept(t,'appendFile',append=>(path,...rest)=>{ writes.push(['append '+basename(path)]); return append(path,...rest) })
  await store.initialize(resolve('resources'))
  assert.deepEqual(store.warnings,[])
  for (const run of examples) {
    assert.deepEqual(await store.read(run.id),run)
    await assertPrivate(join(store.history,run.id))
  }
  assert.deepEqual((await store.list()).map(run=>run.id).sort(),examples.map(run=>run.id).sort())
  const runFiles=writes.filter(([name])=>/^(config\.json|samples\.ndjson|info\.json)/.test(name))
  assert.equal(runFiles.length,examples.length*3)
  assert.ok(runFiles.every(([,options])=>options.flush===true && options.mode===0o600))
  assert.ok(!writes.some(([name])=>name.startsWith('append')))
  assert.deepEqual(await staged(store),[])
})

test('a failed example write leaves earlier examples complete and no partial record visible',async t=>{
  const store=await setup(t)
  const fail=original=>(path,data,...rest)=>basename(path).startsWith('config.json') && String(data).includes('File compression') ?
    Promise.reject(diskFull()) : original(path,data,...rest)
  intercept(t,'writeFile',fail)
  intercept(t,'appendFile',fail)
  await store.initialize(resolve('resources'))
  const [first]=examples
  assert.equal(examples[1].task.name,'File compression')
  assert.deepEqual(await readdir(store.history),[first.id])
  assert.deepEqual(await store.read(first.id),first)
  assert.deepEqual((await store.list()).map(run=>run.id),[first.id])
  assert.equal(store.warnings.length,1)
  assert.match(store.warnings[0],/Could not load the recorded examples/)
  assert.equal((await store.workspace()).tasks.length,4)
  assert.deepEqual(await staged(store),[])
})

test('a failed write settles every parallel write before cleanup and keeps the previous record',async t=>{
  const store=await setup(t)
  await store.initialize()
  const run=liveRun()
  await store.create(run)
  const previous=await store.read(run.id)
  const events=[]
  intercept(t,'writeFile',write=>async(path,data,options)=>{
    const name=basename(path)
    if (name==='config.json') { events.push('failed '+name); throw diskFull() }
    await new Promise(done=>setTimeout(done,30))
    try { return await write(path,data,options) } finally { events.push('wrote '+name) }
  })
  intercept(t,'rm',remove=>(...args)=>{ events.push('cleanup'); return remove(...args) })
  await assert.rejects(store.create(liveRun()),/Disk full/)
  assert.deepEqual(events.slice(0,1),['failed config.json'])
  assert.deepEqual(events.slice(1,3).sort(),['wrote info.json','wrote samples.ndjson'])
  assert.deepEqual(events.slice(3),['cleanup'])
  assert.deepEqual(await readdir(store.history),[run.id])
  assert.deepEqual(await store.read(run.id),previous)
  assert.deepEqual(await staged(store),[])
})

test('live records start empty, accept samples and never replace an existing run',async t=>{
  const store=await setup(t)
  await store.initialize()
  const run=liveRun()
  const info=await store.create(run)
  assert.deepEqual(await store.list(),[info])
  assert.equal(info.state,'running')
  assert.deepEqual(await store.read(run.id),JSON.parse(JSON.stringify(run)))
  await assertPrivate(join(store.history,run.id))
  const sample={processId:run.task.processes[0].id,iteration:1,warmup:true,startedAt:run.startedAt,errors:[]}
  await store.sample(run.id,sample)
  const previous=await store.read(run.id)
  assert.deepEqual(previous.samples,[sample])
  await assert.rejects(store.create({...run,label:'replacement'}))
  assert.deepEqual(await store.read(run.id),previous)
  await assert.rejects(store.create({...run,id:'../escape'}),/Invalid run/)
  assert.deepEqual(await readdir(store.history),[run.id])
  assert.ok(!(await readdir(dirname(store.root))).includes('escape'))
  assert.deepEqual(await staged(store),[])
})

test('a briefly locked Windows folder installs after a short retry while lasting failures stop',async t=>{
  const store=await setup(t)
  await store.initialize()
  const platform=Object.getOwnPropertyDescriptor(process,'platform')
  t.after(()=>Object.defineProperty(process,'platform',platform))
  const on=name=>Object.defineProperty(process,'platform',{...platform,value:name})
  let failures=0, code='EPERM', attempts=0
  intercept(t,'rename',rename=>(from,to)=>{
    if (!to.startsWith(store.history)) return rename(from,to)
    attempts++
    return failures-- > 0 ? Promise.reject(Object.assign(Error('Locked'),{code})) : rename(from,to)
  })
  const attempt=async(name,count,error='EPERM')=>{
    on(name); failures=count; code=error; attempts=0
    const run=liveRun()
    const result=await store.create(run).then(()=>run.id,error=>error)
    assert.deepEqual(await staged(store),[])
    return result
  }
  const installed=await attempt('win32',2)
  assert.equal(attempts,3)
  assert.deepEqual((await store.read(installed)).samples,[])
  for (const [name,count,error,tries] of [['win32',Infinity,'EPERM',8],['win32',1,'ENOSPC',1],['linux',1,'EPERM',1]]) {
    const failed=await attempt(name,count,error)
    assert.equal(failed.code,error)
    assert.equal(attempts,tries)
  }
  assert.deepEqual(await readdir(store.history),[installed])
})

test('imports validate before writing and install an identical private copy under a fresh ID',async t=>{
  const store=await setup(t)
  await store.initialize(resolve('resources'))
  const report=await store.read(examples[0].id)
  const before=(await readdir(store.root)).sort()
  await assert.rejects(importReport(store,{...report,failed:report.failed+1}),/report/)
  assert.deepEqual((await readdir(store.root)).sort(),before)
  const info=await importReport(store,report)
  assert.notEqual(info.id,report.id)
  assert.deepEqual(await store.read(info.id),{...report,id:info.id})
  assert.deepEqual((await store.list()).find(run=>run.id===info.id),info)
  assert.deepEqual(await store.read(report.id),report)
  await assertPrivate(join(store.history,info.id))
  assert.deepEqual(await staged(store),[])
})
