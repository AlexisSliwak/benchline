const test = require('node:test')
const assert = require('node:assert/strict')
const { appendFile, mkdtemp, mkdir, readFile, writeFile, rm, readdir } = require('node:fs/promises')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { machineInfo, examples } = require('../dist/desktop/examples')
const { benchmark, makeRun } = require('../dist/desktop/runner')
const { Storage, atomic, csv } = require('../dist/desktop/storage')
const { newProcess, newTask } = require('../dist/shared/model')
const { metric, summarize } = require('../dist/shared/stats')

async function temp(t) {
  const path = await mkdtemp(join(tmpdir(),'benchline-store-'))
  t.after(()=>rm(path,{recursive:true,force:true}))
  return path
}
const runtime = {examples:resolve('resources'),artifacts:''}
test('a journal reuses one handle, recognizes a complete write after an error and rolls back a torn row',async t=>{
  const store=new Storage(await temp(t))
  await store.initialize()
  const run=makeRun(taskFixture(),machineInfo(false,'test'))
  await store.create(run)
  const fs=require('node:fs/promises')
  const {open}=fs
  let opened=0, writes=0, closed=0, synced=0
  t.mock.method(fs,'open',async(...args)=>{
    const h=await open(...args)
    if (!args[0].endsWith('samples.ndjson')) return h
    opened++
    const write=h.writeFile.bind(h), close=h.close.bind(h), sync=h.sync.bind(h)
    h.writeFile=async data=>{
      writes++
      await write(writes===3 ? data.subarray(0,17) : data)
      if (writes>=2) throw Object.assign(Error('disk full'),{code:'ENOSPC'})
    }
    h.sync=()=>{synced++;return sync()}
    h.close=()=>{closed++;return close()}
    return h
  })
  const journal=await store.journal(run.id)
  const sample={iteration:1,processId:run.task.processes[0].id,warmup:false,errors:['漢字']}
  try {
    await journal.append(sample)
    await journal.append({...sample,iteration:2})
    assert.equal(opened,1)
    assert.equal(closed,0)
    await assert.rejects(journal.append({...sample,iteration:3}),{code:'ENOSPC'})
  } finally { await journal.close() }
  // Only Windows needs a separate truncate-capable handle for the torn write.
  assert.equal(opened,process.platform==='win32' ? 2 : 1)
  assert.equal(closed,opened)
  assert.ok(synced>=1)
  const saved=await store.read(run.id)
  assert.equal(saved.error,undefined)
  assert.deepEqual(saved.samples,[sample,{...sample,iteration:2}])
})

test('a journal syncs the sixteenth row and slow samples before the next command',async t=>{
  const store=new Storage(await temp(t))
  await store.initialize()
  const run=makeRun(taskFixture(),machineInfo(false,'test'))
  await store.create(run)
  const fs=require('node:fs/promises')
  const {open}=fs
  let syncs=0, now=0
  t.mock.method(performance,'now',()=>now)
  t.mock.method(fs,'open',async(...args)=>{
    const handle=await open(...args)
    const sync=handle.sync.bind(handle)
    handle.sync=()=>{syncs++;return sync()}
    return handle
  })
  const journal=await store.journal(run.id)
  try {
    for (let iteration=1;iteration<=18;iteration++) {
      if (iteration===17) now+=10000
      await journal.append({iteration})
      await journal.checkpoint()
      assert.equal(syncs,iteration<16 ? 0 : iteration===16 ? 1 : 2)
    }
  } finally { await journal.close() }
  assert.equal(syncs,3)
})

test('stop while committing a completed row keeps both that row and its retained files',async t=>{
  const store=new Storage(await temp(t))
  await store.initialize()
  const task=taskFixture()
  task.options.keep='all'
  const run=makeRun(task,machineInfo(false,'test'))
  const controller=new AbortController()
  await store.create(run)
  const journal=await store.journal(run.id)
  try {
    await benchmark(run,{...runtime,artifacts:store.artifacts},controller.signal,{
      active(){},async persist(sample){controller.abort();await journal.append(sample)},
      async finished(){assert.equal(run.completed,1)}
    })
  } finally { await journal.close() }
  await store.finish(run)
  assert.equal(run.state,'stopped')
  assert.equal(run.completed,1)
  assert.deepEqual((await store.read(run.id)).samples,JSON.parse(JSON.stringify(run.samples)))
  assert.match(await readFile(join(store.artifacts,run.id,'1/stdout'),'utf8'),/fps/)
})
test('missing output metrics with object property names are unavailable after reload and export as blank',()=>{
  const run=structuredClone(require('../resources/recordings.json')[0])
  run.task.measurements=['toString','valueOf','constructor','__proto__'].map(id=>({id,name:id,unit:''}))
  for (const s of run.samples) s.reported={}
  for (const {id} of run.task.measurements) assert.equal(metric(run.samples[0],'output:'+id),null)
  run.samples[1].reported=JSON.parse('{"constructor":1,"__proto__":2}')
  const [,first,second]=csv(run).split('\r\n')
  assert.ok(first.endsWith(',"","","",""'))
  assert.ok(second.endsWith(',"","",1,2'))
  assert.equal(metric({wallMs:Number.MIN_VALUE,userMs:1,systemMs:2},'cpu'),null)
  assert.equal(metric({wallMs:Number.MIN_VALUE},'throughput'),null)
  assert.equal(metric({userMs:Number.MAX_VALUE,systemMs:Number.MAX_VALUE},'cpuTime'),null)
})

test('only the latest queued view snapshot is written and invalid views do not cancel it',async t=>{
  const store=new Storage(await temp(t))
  await store.initialize()
  const fs=require('node:fs/promises')
  const {writeFile}=fs
  let writes=0
  t.mock.method(fs,'writeFile',(...args)=>{writes++;return writeFile(...args)})
  const views=Array.from({length:100},(_,i)=>store.saveView({page:'history',historyQuery:String(i)}))
  assert.throws(()=>store.saveView({historyQuery:'x'.repeat(16385)}),/Invalid/)
  await Promise.all(views)
  assert.equal(writes,1)
  assert.equal((await store.view()).historyQuery,'99')
})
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

test('deletion rolls back before commit and retries locked cleanup without deleting personal files',async t=>{
  const root=await temp(t)
  const store=new Storage(root)
  await store.initialize()
  const run=makeRun(taskFixture(),machineInfo(false,'test'))
  await store.create(run)
  const outputs=join(store.artifacts,run.id)
  await mkdir(join(outputs,'1'),{recursive:true})
  await writeFile(join(outputs,'1','stdout'),'saved')
  await writeFile(join(outputs,'1','notes.txt'),'private')
  const fs=require('node:fs/promises')
  const {rename,unlink}=fs
  const locked=()=>{ throw Object.assign(Error('locked'),{code:'EBUSY'}) }
  const move=t.mock.method(fs,'rename',(from,to)=>from===outputs ? locked() : rename(from,to))
  await assert.rejects(store.remove(run.id),{code:'EBUSY'})
  move.mock.restore()
  assert.equal((await store.read(run.id)).id,run.id)
  assert.equal(await readFile(join(outputs,'1','stdout'),'utf8'),'saved')
  const remove=t.mock.method(fs,'unlink',file=>file.endsWith('stdout') ? locked() : unlink(file))
  assert.match(await store.remove(run.id),/restart|next time/i)
  remove.mock.restore()
  assert.deepEqual(await store.list(),[])
  const stage=(await readdir(root)).find(name=>name.startsWith('.deleted-'))
  const path=join(root,stage,'outputs','1')
  assert.equal(await readFile(join(path,'stdout'),'utf8'),'saved')
  await new Storage(root).initialize()
  assert.deepEqual(await readdir(path),['notes.txt'])
  assert.equal(await readFile(join(path,'notes.txt'),'utf8'),'private')
})

test('history preserves ties across batches, skips unsafe entries and warns once per broken record', async t => {
  const store = new Storage(await temp(t))
  const empty = await store.initialize()
  assert.deepEqual(empty, {workspace: await store.workspace(), history: []})
  const record = async (id, contents) => {
    const dir = join(store.history, id)
    await mkdir(dir)
    if (contents !== undefined) await writeFile(join(dir, 'info.json'), contents)
  }
  for (let i = 0; i < 70; i++) {
    const id = 'tie-' + i
    await record(id, JSON.stringify({id, startedAt: 2, state: 'completed'}))
  }
  await record('example', JSON.stringify({id: 'example', startedAt: 4, example: true}))
  await record('new', JSON.stringify({id: 'new', startedAt: 3}))
  await record('old', JSON.stringify({id: 'old', startedAt: 1}))
  await record('broken', '{')
  await record('missing')
  await record('mismatch', JSON.stringify({id: 'new'}))
  await record('unsafe.name')
  await writeFile(join(store.history, 'file'), '')

  const names = (await readdir(store.history, {withFileTypes: true})).map(entry => entry.name)
  const ties = names.filter(name => name.startsWith('tie-'))
  const broken = names.filter(name => ['broken', 'missing', 'mismatch'].includes(name))
  const first = await store.list()
  assert.deepEqual(first.map(run => run.id), ['new', ...ties, 'old', 'example'])
  assert.deepEqual(await store.list(), first)
  assert.deepEqual(store.warnings.map(w => w.split('.')[0]), broken.map(id => 'Cannot read run ' + id))
  assert.ok(store.warnings.includes('Cannot read run mismatch. Invalid history record.'))
})

test('unclean termination recovers complete records and skips a torn line',async t=>{
  const root = await temp(t)
  const store = new Storage(root)
  await store.initialize()
  const run = makeRun(taskFixture(),machineInfo(false,'test'))
  await store.create(run)
  assert.equal((await store.list())[0].state,'running')
  const controller = new AbortController()
  await benchmark(run,runtime,controller.signal,{active(){}, async finished(s){
    await store.sample(run.id,s)
    controller.abort()
  }})
  // A power loss may leave a partial final append and a running header.
  await appendFile(join(store.history,run.id,'samples.ndjson'),'{"iteration":2,"pro')
  const next = new Storage(root)
  const {workspace, history} = await next.initialize()
  const result = await next.read(run.id)
  assert.equal(result.completed,1)
  assert.equal(result.samples[0].stdout.text,run.samples[0].stdout.text)
  assert.equal(result.state,'interrupted')
  assert.match(result.error,/damaged/)
  const saved = await next.list()
  assert.equal(saved[0].state,'interrupted')
  assert.deepEqual(history,saved)
  assert.deepEqual(workspace,await next.workspace())
})

test('compact reports keep only valid journal rows in their original order', async t => {
  const store = new Storage(await temp(t))
  await store.initialize()
  const run = makeRun(taskFixture(),machineInfo(false,'test'))
  await store.create(run)
  const path = join(store.history,run.id,'samples.ndjson')
  const sample = {processId:run.task.processes[0].id,iteration:1,warmup:true,errors:[]}
  const first = JSON.stringify(sample)
  const second = JSON.stringify({...sample,warmup:false,errors:['é 🙂\nline two, "quoted"']})
  const compare = async () => {
    const full = await store.read(run.id)
    const compact = await store.read(run.id,true)
    assert.equal(typeof compact.samples,'string')
    assert.deepEqual({...compact,samples:JSON.parse(compact.samples)},full)
    return compact
  }
  assert.deepEqual((await store.read(run.id,true)).samples,[])
  await writeFile(path,first+'\r\n\n{"bad":"omit"}\nnot json\n'+second+'\n{"partial":')
  const saved = await compare()
  assert.equal(saved.state,'interrupted')
  assert.match(saved.error,/damaged/)
  assert.equal(saved.completed,2)
  assert.equal(saved.failed,1)
  assert.deepEqual(JSON.parse(saved.samples),[sample,JSON.parse(second)])
  assert.doesNotMatch(saved.samples,/omit|partial/)
  await writeFile(path,first.padEnd(1024))
  await compare()
  await appendFile(path,' ')
  assert.deepEqual(await store.read(run.id,true),await store.read(run.id))
  await writeFile(path,(first.padEnd(1023)+'\n').repeat(16*1024+1))
  const large = await store.read(run.id,true)
  assert.ok(Array.isArray(large.samples))
  assert.equal(large.samples.length,16*1024+1)
})

test('large imported journals write in bounded chunks and decode split Unicode and incomplete rows',async t=>{
  const store=new Storage(await temp(t))
  await store.initialize()
  const run=makeRun(taskFixture(),machineInfo(false,'test'))
  const fs=require('node:fs/promises')
  const sizes=[]
  t.mock.method(fs,'writeFile',(path,data,options)=>{
    if (!path.endsWith('samples.ndjson')) return writeFile(path,data,options)
    function* monitor() {
      for (const chunk of typeof data==='string' ? [data] : data) {
        sizes.push(chunk.length)
        yield chunk
      }
    }
    return writeFile(path,monitor(),options)
  })
  const base={processId:run.task.processes[0].id,iteration:1,warmup:false,errors:[]}
  run.samples=Array.from({length:640},(_,i)=>({...base,iteration:i+1,errors:['λ'.repeat(2000)]}))
  run.completed=run.failed=run.samples.length
  await store.create(run)
  assert.ok(sizes.length>1 && Math.max(...sizes)<300*1024,'The journal must not be one large string')
  assert.deepEqual(await store.read(run.id),run)
  const file=join(store.history,run.id,'samples.ndjson')
  const prefix=JSON.stringify(base).padEnd(512*1024-2)
  const record={...base,iteration:2,errors:['😀 café\nsecond line']}
  const json=JSON.stringify(record)
  const before=json.slice(0,json.indexOf('😀'))
  const split=prefix.slice(0,prefix.length-before.length)+'\n'+json
  const huge={...base,iteration:3,errors:['é'.repeat(600000)]}
  await writeFile(file,split+'\r\nbad line\n'+JSON.stringify(huge)+'\n'+JSON.stringify(base))
  const saved=await store.read(run.id)
  assert.deepEqual(saved.samples,[base,record,huge,base])
  assert.equal(saved.state,'interrupted')
  assert.equal(saved.failed,2)
  assert.equal(saved.completed,4)
  const batches=[]
  const streamed=await store.read(run.id,text=>{
    assert.doesNotMatch(text,/bad line/)
    batches.push(JSON.parse(text))
  })
  assert.ok(batches.length>=2,'Completed rows should arrive before the rest of the journal')
  const tail=typeof streamed.samples==='string' ? JSON.parse(streamed.samples) : streamed.samples
  assert.deepEqual({...streamed,samples:batches.flat().concat(tail)},saved)
  await assert.rejects(store.read(run.id,()=>{throw Error('Transfer failed')}),/Transfer failed/)
  assert.deepEqual(await store.read(run.id),saved)
  const c=new AbortController()
  c.abort()
  await assert.rejects(store.read(run.id,false,c.signal),{name:'AbortError'})
})

test('a failed recovery warns and leaves the original header in the first session', async t => {
  const store = new Storage(await temp(t))
  await store.initialize()
  const run = makeRun(taskFixture(), machineInfo(false, 'test'))
  await store.create(run)
  const next = new Storage(store.root)
  next.finish = async () => { throw Error('Disk full') }
  const {workspace, history} = await next.initialize()
  assert.deepEqual(next.warnings, ['Could not recover Frame rate. Disk full'])
  assert.equal(history[0].state, 'running')
  assert.deepEqual(history, await next.list())
  assert.deepEqual(workspace, await next.workspace())
  await next.remove(run.id)
  assert.deepEqual(await next.list(), [])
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
  const recovered=await next.initialize()
  assert.equal(next.warnings.length,1)
  const backup=(await readdir(root)).find(f=>f.startsWith('workspace.json.unreadable'))
  assert.equal(await readFile(join(root,backup),'utf8'),broken)
  assert.equal((await next.workspace()).tasks.length,4)
  assert.deepEqual(recovered.workspace,await next.workspace())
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

test('startup returns the workspace it validated and later reads use the disk', async t => {
  const store = new Storage(await temp(t))
  const fresh = await store.initialize(runtime.examples)
  assert.deepEqual(fresh, {workspace: await store.workspace(), history: await store.list()})
  assert.equal(fresh.history.length, 4)
  // A saved workspace from an older version is returned upgraded, exactly as later reads see it.
  const legacy = {...fresh.workspace, current: 'json', prefs: {...fresh.workspace.prefs}}
  delete legacy.prefs.channel
  await atomic(store.file, legacy)
  const next = new Storage(store.root)
  const {workspace} = await next.initialize(runtime.examples)
  assert.equal(workspace.current, 'json')
  assert.equal(workspace.prefs.channel, 'stable')
  assert.deepEqual(workspace, await next.workspace())
  await atomic(next.file, {...workspace, current: 'search'})
  assert.equal((await next.workspace()).current, 'search')
  assert.equal(workspace.current, 'json')
  // Invalid contents are quarantined and the replacement examples are returned instead.
  await atomic(next.file, {...workspace, current: 7})
  const recovered = new Storage(store.root)
  const replaced = await recovered.initialize(runtime.examples)
  assert.equal(recovered.warnings.length, 1)
  assert.equal(replaced.workspace.current, 'sort')
  assert.deepEqual(replaced.workspace, await recovered.workspace())
  assert.equal(replaced.history.length, 4)
})
