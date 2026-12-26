const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { createHash } = require('node:crypto')
const { tmpdir } = require('node:os')
const { dirname, join, relative, sep } = require('node:path')
const { BackupManager, exportBackup, externalDestination } = require('../dist/desktop/backup')
const { Storage } = require('../dist/desktop/storage')
const { runInfo } = require('../dist/shared/model')

const block = 256 * 1024

test('exports accept a different UNC share while protecting the live workspace',async t=>{
  const path=require('node:path')
  // Keep the test offline and use Windows path semantics on both host platforms.
  if (path!==path.win32) {
    t.after(()=>{path.sep=sep})
    path.sep=path.win32.sep
    for (const key of ['join','relative','dirname','basename','isAbsolute']) t.mock.method(path,key,path.win32[key])
  }
  t.mock.method(fs,'realpath',async dir=>dir)
  const store={root:'C:/Benchline/workspace'}
  await externalDestination(store,'//files/backups/benchline.json')
  await externalDestination(store,'D:/Backups/benchline.json')
  await assert.rejects(externalDestination(store,'C:/benchline/workspace/run.json'),/outside the live workspace/)
  store.root='//files/shared/workspace'
  await externalDestination(store,'//files/backups/benchline.json')
  await assert.rejects(externalDestination(store,'//files/shared/workspace/run.json'),/outside the live workspace/)
})

// Encode version 1 independently, including malformed but correctly checksummed entries.
function archive(entries) {
  const parts = [Buffer.from('Benchline workspace 1\n')]
  for (const [name,data,size=data.length] of entries) {
    const header = Buffer.alloc(10)
    header.writeUInt16LE(Buffer.byteLength(name))
    header.writeBigUInt64LE(BigInt(size),2)
    parts.push(header,Buffer.from(name),data)
  }
  const body = Buffer.concat([...parts,Buffer.alloc(2)])
  return Buffer.concat([body,createHash('sha256').update(body).digest()])
}

async function setup(t) {
  const root = await fs.mkdtemp(join(tmpdir(),'benchline-backup-'))
  t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:2}))
  const store = new Storage(join(root,'workspace'))
  await store.initialize()
  const file = join(root,'copy.benchline-backup')
  const workspace = ['workspace.json',await fs.readFile(store.file)]
  return {root,store,file,workspace,manager:new BackupManager(store)}
}

function records(run) {
  const dir = 'runs/'+run.id+'/'
  const {task,machine,previews} = run
  return [
    [dir+'info.json',Buffer.from(JSON.stringify(runInfo(run)))],
    [dir+'config.json',Buffer.from(JSON.stringify({task,machine,previews}))],
    [dir+'samples.ndjson',Buffer.from(run.samples.map(s=>JSON.stringify(s)+'\n').join(''))]
  ]
}

test('version 1 order, empty files and block boundaries round-trip across batches',async t=>{
  const {store,file,manager} = await setup(t)
  const run = structuredClone(require('../resources/recordings.json')[0])
  const outputs = []
  for (const [i,sample] of run.samples.entries()) {
    sample.artifact = true
    const size = [0,1,block-1,block,block+1,2*block+19][i] ?? 5
    const dir = 'artifacts/'+run.id+'/'+(i+1)+'/'
    outputs.push([dir+'stdout',Buffer.alloc(size,Buffer.from([0,255,i,128]))])
    if (!i) outputs.push([dir+'stderr',Buffer.from([255])])
  }
  for (const [name,data] of [...records(run),...outputs]) {
    const path = join(store.root,name)
    await fs.mkdir(dirname(path),{recursive:true})
    await fs.writeFile(path,data)
  }
  const original = []
  for (const entry of await fs.readdir(store.root,{recursive:true,withFileTypes:true})) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath,entry.name)
    original.push([relative(store.root,path).split(sep).join('/'),await fs.readFile(path)])
  }
  await fs.writeFile(join(store.root,'editor-draft.json'),'private draft')
  await exportBackup(store,file)
  assert.ok((await fs.readFile(file)).equals(archive(original)))
  await store.remove(run.id)
  const info = await manager.preview(file)
  assert.equal(info.outputs,outputs.length)
  const prior = await manager.restore(info.token)
  assert.equal(await fs.readFile(join(prior,'editor-draft.json'),'utf8'),'private draft')
  await assert.rejects(fs.stat(join(store.root,'editor-draft.json')),{code:'ENOENT'})
  assert.deepEqual(await store.read(run.id),run)
  for (const [name,data] of outputs) assert.deepEqual(await fs.readFile(join(store.root,name)),data)
})

test('a stopped run with a torn last append and uncommitted output can still be backed up and restored',async t=>{
  const {store,file,manager}=await setup(t)
  const run=structuredClone(require('../resources/recordings.json')[0])
  run.samples.splice(1)
  Object.assign(run,{state:'running',endedAt:null,completed:1,failed:0})
  run.samples[0].artifact=true
  await store.create(run)
  const binary=Buffer.from([0,255,77])
  for (const name of [run.id+'/1',run.id+'/2','absent/1']) {
    const dir=join(store.artifacts,name)
    await fs.mkdir(dir,{recursive:true})
    await fs.writeFile(join(dir,'stdout'),binary)
  }
  await fs.appendFile(join(store.history,run.id,'samples.ndjson'),'{"processId":')
  await store.initialize()
  await exportBackup(store,file)
  const review=await manager.preview(file)
  assert.equal(review.outputs,1)
  await manager.restore(review.token)
  assert.deepEqual(await fs.readFile(join(store.artifacts,run.id,'1/stdout')),binary)
  assert.equal((await store.read(run.id)).state,'interrupted')
  await assert.rejects(fs.stat(join(store.artifacts,run.id,'2')),{code:'ENOENT'})
})

test('preview reads many small records together and handles short reads',async t=>{
  const {file,workspace,manager} = await setup(t)
  const run = structuredClone(require('../resources/recordings.json')[0])
  const outputs = run.samples.map((s,i)=>{
    s.artifact = true
    return ['artifacts/'+run.id+'/'+(i+1)+'/stdout',Buffer.from([i])]
  })
  const bytes = archive([workspace,...outputs,...records(run)])
  await fs.writeFile(file,bytes)
  const {open} = fs
  let reads = 0
  t.mock.method(fs,'open',async (path,...args)=>{
    const handle = await open(path,...args)
    if (path===file) {
      const read = handle.read.bind(handle)
      handle.read = (buf,start,length,position)=>{
        reads++
        assert.ok(length<=block)
        return read(buf,start,Math.min(length,4093),position)
      }
    }
    return handle
  })
  const info = await manager.preview(file)
  assert.equal(info.outputs,outputs.length)
  assert.ok(reads>1 && reads<=Math.ceil(bytes.length/4093)+2,reads+' archive reads')
})

test('rejects duplicate, oversized, missing and orphaned records without keeping a partial stage',async t=>{
  const {root,store,workspace,manager,file} = await setup(t)
  const run = structuredClone(require('../resources/recordings.json')[0])
  run.samples[0].artifact = true
  const output = ['artifacts/'+run.id+'/1/result',Buffer.alloc(0)]
  const valid = [workspace,...records(run),output]
  for (const entries of [
    [...valid,output], [...valid,workspace], valid.slice(0,-1),
    [workspace,output], [workspace,...records({...run,filesUnavailable:true}),output],
    [...valid,['view.json',Buffer.alloc(0),2n**63n]],
    [...valid,['artifacts/'+run.id+'/0/result',Buffer.alloc(0)]],
    [...valid,['runs/'+'x'.repeat(256)+'/info.json',Buffer.alloc(0)]]
  ]) {
    await fs.writeFile(file,archive(entries))
    await assert.rejects(manager.preview(file),/backup/)
    assert.deepEqual(await fs.readFile(store.file),workspace[1])
    assert.ok(!(await fs.readdir(root)).some(name=>name.startsWith('incoming-')))
  }
})

test('failed activation immediately restores the live workspace and can recover again on restart',async t=>{
  const {root,store,file,manager,workspace} = await setup(t)
  await exportBackup(store,file)
  const {token} = await manager.preview(file)
  const incoming = (await fs.readdir(root)).find(name=>name.startsWith('incoming-'))
  await fs.rm(join(root,incoming),{recursive:true})
  await assert.rejects(manager.restore(token),{code:'ENOENT'})
  assert.deepEqual(await fs.readFile(store.file),workspace[1])
  await new BackupManager(store).recover()
  assert.deepEqual((await fs.readdir(root)).sort(),['copy.benchline-backup','workspace'])
})

test('reviewing a verified backup starts flushing it and cancel drains only the current batch',async t=>{
  const {root,store,file,manager,workspace}=await setup(t)
  const run=structuredClone(require('../resources/recordings.json')[0])
  const outputs=run.samples.map((sample,i)=>{
    sample.artifact=true
    return ['artifacts/'+run.id+'/'+(i+1)+'/stdout',Buffer.from([0,255,i])]
  })
  await fs.writeFile(file,archive([workspace,...records(run),...outputs]))
  const {open}=fs
  const started=Promise.withResolvers(),release=Promise.withResolvers()
  t.after(release.resolve)
  let synced=0
  t.mock.method(fs,'open',async(path,...args)=>{
    const fd=await open(path,...args)
    if (path.includes('incoming-') && args[0]==='r+') {
      const sync=fd.sync.bind(fd)
      fd.sync=async()=>{
        started.resolve()
        await release.promise
        await sync()
        synced++
      }
    }
    return fd
  })
  const review=await manager.preview(file)
  const timer=setTimeout(()=>started.reject(Error('No sync during review')),3000)
  try { await started.promise } finally { clearTimeout(timer) }
  assert.equal(synced,0)
  assert.deepEqual(await store.list(),[])
  const canceled=manager.cancel(review.token)
  release.resolve()
  await manager.flush()
  assert.ok(synced>0 && synced<outputs.length)
  assert.deepEqual((await fs.readdir(root)).sort(),['copy.benchline-backup','workspace'])
  await canceled
  await assert.rejects(manager.restore(review.token),/expired/)
  assert.deepEqual(await fs.readFile(store.file),workspace[1])
})

test('confirmation rechecks the staged tree after the review has finished flushing',async t=>{
  const {root,store,file,manager,workspace}=await setup(t)
  await exportBackup(store,file)
  const review=await manager.preview(file)
  await manager.flush()
  const incoming=(await fs.readdir(root)).find(name=>name.startsWith('incoming-'))
  const foreign=join(root,incoming,'extra-file')
  await fs.writeFile(foreign,'unexpected')
  await assert.rejects(manager.restore(review.token),/backup/)
  assert.deepEqual(await fs.readFile(store.file),workspace[1])
  await fs.unlink(foreign)
  await manager.restore(review.token)
})

test('preview defers record flushes, but a failed sync never replaces the workspace and can be retried',async t=>{
  const {store,file,manager,workspace}=await setup(t)
  const run=structuredClone(require('../resources/recordings.json')[0])
  await fs.writeFile(file,archive([workspace,...records(run)]))
  const {writeFile,open}=fs
  const staged=[],synced=[]
  t.mock.method(fs,'writeFile',async(path,data,options)=>{
    if (path.includes('incoming-') && !options.flush) staged.push(path)
    return writeFile(path,data,options)
  })
  let fail=true
  t.mock.method(fs,'open',async(path,...args)=>{
    const fd=await open(path,...args)
    if (staged.includes(path)) {
      const sync=fd.sync.bind(fd)
      fd.sync=async()=>{
        if (fail && path.endsWith('config.json')) throw Error('Disk full')
        synced.push(path)
        return sync()
      }
    }
    return fd
  })
  const review=await manager.preview(file)
  assert.equal(staged.length,3)
  await manager.flush()
  assert.equal(synced.length,2)
  await assert.rejects(manager.restore(review.token),/Disk full/)
  assert.deepEqual(await fs.readFile(store.file),workspace[1])
  assert.deepEqual(await store.list(),[])
  fail=false
  await manager.restore(review.token)
  assert.deepEqual(new Set(synced),new Set(staged))
  assert.deepEqual(await store.read(run.id),run)
})

test('a failed staged write waits for its siblings before removing the preview',async t=>{
  const {root,file,manager,workspace,store} = await setup(t)
  await fs.writeFile(file,archive([workspace,['view.json',Buffer.from('{}')]]))
  const {rm,writeFile} = fs
  let started = 0, finished = 0, completedAtCleanup
  t.mock.method(fs,'writeFile',async (path,data,options)=>{
    assert.deepEqual(options,{flag:'wx',mode:0o600,flush:true})
    if (++started===2) throw Error('Staging failed')
    await new Promise(resolve=>setImmediate(resolve))
    await writeFile(path,data,options)
    finished++
  })
  t.mock.method(fs,'rm',(...args)=>{
    completedAtCleanup = finished
    return rm(...args)
  })
  await assert.rejects(manager.preview(file),/Staging failed/)
  assert.equal(completedAtCleanup,1)
  assert.deepEqual(await fs.readFile(store.file),workspace[1])
  assert.ok(!(await fs.readdir(root)).some(name=>name.startsWith('incoming-')))
})

test('a source growing or shrinking during export preserves the previous backup',async t=>{
  const {root,store,file} = await setup(t)
  const {open} = fs
  await exportBackup(store,file)
  const original = await fs.readFile(file)
  const changing = join(store.root,'view.json')
  const handles = []
  let delta
  t.mock.method(fs,'open',async (path,...args)=>{
    const handle = await open(path,...args)
    handles.push(handle)
    if (path===changing) {
      const stat = handle.stat.bind(handle)
      handle.stat = async ()=>{
        const before = await stat()
        await fs.truncate(path,before.size+delta)
        return before
      }
    }
    return handle
  })
  for (delta of [-1,1]) {
    for (const size of [5,block,block+1]) {
      await fs.writeFile(changing,Buffer.alloc(size))
      await assert.rejects(exportBackup(store,file),/changed during export/)
      assert.ok(handles.every(handle=>handle.fd===-1))
      assert.deepEqual(await fs.readFile(file),original)
      assert.ok(!(await fs.readdir(root)).some(name=>name.endsWith('.tmp')))
    }
  }
})

test('canceling a backup or its review leaves the old archive and live workspace untouched',async t=>{
  const {root,store,file,manager,workspace}=await setup(t)
  const old=Buffer.from('Previous copy')
  await fs.writeFile(file,old)
  const exportStop=new AbortController()
  const original=fs.open
  t.mock.method(fs,'open',async(path,...args)=>{
    const handle=await original(path,...args)
    if (path===store.file) exportStop.abort()
    return handle
  })
  await assert.rejects(exportBackup(store,file,exportStop.signal),{name:'AbortError'})
  assert.deepEqual(await fs.readFile(file),old)
  assert.deepEqual(await fs.readFile(store.file),workspace[1])
  await exportBackup(store,file)
  const readStop=new AbortController()
  t.mock.method(fs,'writeFile',async()=>readStop.abort())
  await assert.rejects(manager.preview(file,readStop.signal),{name:'AbortError'})
  assert.deepEqual(await fs.readFile(store.file),workspace[1])
  assert.deepEqual((await fs.readdir(root)).sort(),['copy.benchline-backup','workspace'])
})

test('a failed text export leaves the old destination intact and can be retried safely',async t=>{
  const {root,store,file}=await setup(t)
  const {atomicText}=require('../dist/desktop/storage')
  await fs.writeFile(file,'previous report')
  const write=fs.writeFile
  t.mock.method(fs,'writeFile',async(path,...args)=>{
    await write(path,...args)
    throw Object.assign(Error('disk full'),{code:'ENOSPC'})
  },{times:1})
  await assert.rejects(atomicText(file,'partial'),{code:'ENOSPC'})
  assert.equal(await fs.readFile(file,'utf8'),'previous report')
  assert.deepEqual((await fs.readdir(root)).sort(),['copy.benchline-backup','workspace'])
  await atomicText(file,'new report')
  assert.equal(await fs.readFile(file,'utf8'),'new report')
  const linked=join(root,'report.json')
  const before=await fs.readFile(store.file)
  await fs.link(store.file,linked)
  await atomicText(linked,'safe export')
  assert.deepEqual(await fs.readFile(store.file),before)
  assert.equal(await fs.readFile(linked,'utf8'),'safe export')
})

test('canceling after an export flush still preserves the previous file and allows retry',async t=>{
  const {root,file}=await setup(t)
  const {atomicText}=require('../dist/desktop/storage')
  const stop=new AbortController()
  await fs.writeFile(file,'previous report')
  const write=fs.writeFile
  t.mock.method(fs,'writeFile',async(...args)=>{
    await write(...args)
    stop.abort()
  },{times:1})
  await assert.rejects(atomicText(file,'new report',stop.signal),{name:'AbortError'})
  assert.equal(await fs.readFile(file,'utf8'),'previous report')
  assert.deepEqual((await fs.readdir(root)).sort(),['copy.benchline-backup','workspace'])
  await atomicText(file,'new report')
  assert.equal(await fs.readFile(file,'utf8'),'new report')
})

test('a preference activation failure rolls back the restored workspace and keeps the review retryable',async t=>{
  const {store,file,manager}=await setup(t)
  const archived=await store.workspace()
  archived.prefs.channel='nightly'
  archived.tasks[0].name='From the backup'
  await store.save(archived)
  await exportBackup(store,file)
  const current=structuredClone(archived)
  current.prefs.channel='stable'
  current.tasks[0].name='Still here'
  await store.save(current)
  const {token}=await manager.preview(file)
  await assert.rejects(manager.restore(token,async()=>{throw Error('Could not remove the postponed download.')}),/postponed download/)
  assert.deepEqual(await store.workspace(),current)
  const previous=await manager.restore(token,async value=>assert.deepEqual(value,archived))
  assert.deepEqual(await store.workspace(),archived)
  assert.deepEqual(await new Storage(previous).workspace(),current)
})

test('cleanup after a committed restore cannot report failure and invite a duplicate restore',async t=>{
  const {root,store,file,manager}=await setup(t)
  await exportBackup(store,file)
  const {token}=await manager.preview(file)
  const remove=fs.rm
  t.mock.method(fs,'rm',async(path,...options)=>{
    if (path===join(root,'restore-in-progress.json')) throw Object.assign(Error('file busy'),{code:'EBUSY'})
    return remove(path,...options)
  })
  const previous=await manager.restore(token)
  assert.equal(previous,store.root+'-previous-'+token)
  assert.match(store.warnings.join(' '),/restored/i)
  await assert.rejects(manager.restore(token),/expired/)
})
