const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const { tmpdir }=require('node:os')
const { join }=require('node:path')
const { BackupManager,exportBackup }=require('../dist/desktop/backup')
const { reportReview,validateReport }=require('../dist/desktop/reports')
const { Storage }=require('../dist/desktop/storage')
const recording=require('../resources/recordings.json')[0]

async function setup(t) {
  const root=await fs.mkdtemp(join(tmpdir(),'benchline-impact-'))
  const store=new Storage(join(root,'workspace'))
  const {workspace}=await store.initialize()
  const manager=new BackupManager(store)
  t.after(async()=>{
    await manager.cancel()
    await fs.rm(root,{recursive:true,force:true,maxRetries:2})
  })
  const file=join(root,'copy.benchline-backup')
  return {root,store,workspace,manager,file}
}

function run(id) {
  return {...structuredClone(recording),id,example:false}
}

test('same totals and dates still reveal missing and changed tasks and history',async t=>{
  const {store,workspace,manager,file}=await setup(t)
  const original=run('changed')
  original.samples[0].stdout.text='private-output'.repeat(24000)+'a'
  for (const item of [original,run('archived'),run('unchanged')]) await store.create(item)
  await exportBackup(store,file)
  const [first,second,third]=workspace.tasks
  first.processes[0].env=[{key:'HIDDEN',value:'private-environment'}]
  second.id='local'
  second.name='Local only'
  // Reordering JSON keys alone does not change the saved task.
  workspace.tasks[2]=Object.fromEntries(Object.entries(third).reverse())
  await store.save(workspace)
  await store.remove('archived')
  await store.create(run('local'))
  await store.remove('changed')
  original.samples[0].stdout.text='private-output'.repeat(24000)+'b'
  await store.create(original)
  const readFile=fs.readFile
  t.mock.method(fs,'readFile',(path,...args)=>{
    assert.notEqual(path,join(store.history,'changed','samples.ndjson'),'Do not load the live journal into memory')
    return readFile(path,...args)
  })
  const review=await manager.preview(file)
  assert.deepEqual(review.taskImpact,{missing:1,changed:1,added:1,missingNames:['Local only'],changedNames:[first.name]})
  assert.deepEqual(review.runImpact,{missing:1,changed:1,added:1,unavailable:0,missingIds:['local'],changedIds:['changed']})
  assert.equal(review.tasks,workspace.tasks.length)
  assert.equal(review.runs,3)
  assert.equal(review.latestSavedAt,recording.startedAt)
  assert.doesNotMatch(JSON.stringify(review),/private-|HIDDEN/)
  await manager.cancel(review.token)
  assert.deepEqual(await store.workspace(),workspace)
  assert.deepEqual(await store.list().then(list=>list.map(item=>item.id).sort()),['changed','local','unchanged'])
})

test('a single changed override matters even if the effective option still matches',async t=>{
  const {store,workspace,manager,file}=await setup(t)
  const task=workspace.tasks[0]
  task.overrides=[]
  await store.save(workspace)
  await exportBackup(store,file)
  task.overrides=['iterations']
  await store.save(workspace)
  const review=await manager.preview(file)
  assert.deepEqual(review.taskImpact,{missing:0,changed:1,added:0,missingNames:[],changedNames:[task.name]})
  assert.deepEqual(review.runImpact,{missing:0,changed:0,added:0,unavailable:0,missingIds:[],changedIds:[]})
  const previous=await manager.restore(review.token)
  assert.deepEqual((await store.workspace()).tasks[0].overrides,[])
  assert.deepEqual((await new Storage(previous).workspace()).tasks[0].overrides,['iterations'])
})

test('review counts whole collections but sends only a short list of current names and history IDs',async t=>{
  const {store,workspace,manager,file}=await setup(t)
  await store.save({...workspace,tasks:[],current:''})
  await exportBackup(store,file)
  const tasks=Array.from({length:1000},(_,i)=>({...workspace.tasks[0],id:'id'+i,name:'T\n\u202e'+i+'x'.repeat(110)}))
  await store.save({...workspace,tasks,current:tasks[0].id})
  for (let i=0;i<8;i++) await store.create({...run('id'+i),name:'private-run-title',label:'private-label'})
  const review=await manager.preview(file)
  assert.equal(review.taskImpact.missing,1000)
  assert.equal(review.runImpact.missing,8)
  assert.equal(review.taskImpact.missingNames.length,3)
  assert.equal(review.runImpact.missingIds.length,3)
  assert.doesNotMatch(review.taskImpact.missingNames.join(''),/[\n\u202e]/)
  assert.doesNotMatch(JSON.stringify(review),/private-|command|env|checks/)
  assert.ok(JSON.stringify(review).length<2048)
})

test('unavailable comparisons never masquerade as missing or identical data',async t=>{
  const {store,manager,file}=await setup(t)
  await store.create(run('unavailable'))
  await exportBackup(store,file)
  await fs.rm(join(store.history,'unavailable','config.json'))
  await fs.writeFile(store.file,'invalid')
  const partial=await manager.preview(file)
  assert.equal(partial.taskImpact,null)
  assert.deepEqual(partial.runImpact,{missing:0,changed:0,added:0,unavailable:1,missingIds:[],changedIds:[]})
  await fs.rename(store.history,store.history+'-unavailable')
  const unknown=await manager.preview(file)
  assert.equal(unknown.runImpact,null)
  assert.equal(unknown.runs,1)
})

test('a linked run or history directory cannot lead a comparison outside the workspace',async t=>{
  const {root,store,manager,file}=await setup(t)
  await store.create(run('linked'))
  await exportBackup(store,file)
  const live=join(store.history,'linked')
  const external=join(root,'external')
  await fs.rename(live,external)
  const type=process.platform==='win32'?'junction':'dir'
  await fs.symlink(external,live,type)
  let followed=false
  const open=fs.open
  t.mock.method(fs,'open',(path,...args)=>{
    if (path.startsWith(live)) followed=true
    return open(path,...args)
  })
  const partial=await manager.preview(file)
  assert.deepEqual(partial.runImpact,{missing:0,changed:0,added:0,unavailable:1,missingIds:[],changedIds:[]})
  await fs.rename(store.history,store.history+'-moved')
  await fs.symlink(store.history+'-moved',store.history,type)
  const unknown=await manager.preview(file)
  assert.equal(unknown.runImpact,null)
  assert.equal(followed,false)
})

test('cancel during comparison discards the stage and leaves live files intact',async t=>{
  const {root,store,manager,file}=await setup(t)
  const original=run('local')
  await store.create(original)
  await exportBackup(store,file)
  const controller=new AbortController()
  const open=fs.open
  t.mock.method(fs,'open',async(path,...args)=>{
    if (path===join(store.history,'local','samples.ndjson')) controller.abort()
    return open(path,...args)
  })
  await assert.rejects(manager.preview(file,controller.signal),{name:'AbortError'})
  assert.deepEqual(await store.read(original.id),original)
  assert.deepEqual((await fs.readdir(root)).sort(),['copy.benchline-backup','workspace'])
})

test('report review counts actual warmups, failures, saved previews and references without exposing content',()=>{
  const report=run('private-id')
  Object.assign(report,{state:'stopped',name:'\nTitle\u202e',completed:2,failed:2,label:'private-label',filesUnavailable:true})
  report.samples.splice(2)
  const [warmup,measurement]=report.samples
  warmup.artifact=true
  warmup.stdout.text='private-output'
  warmup.stderr.text='private-error'
  warmup.errors=['private-check']
  measurement.warmup=false
  measurement.stdout.text=''
  measurement.stderr=null
  measurement.errors=['private-check']
  validateReport(report)
  const review=reportReview('token',report)
  assert.equal(review.name,'Title')
  assert.equal(review.warmupSamples,1)
  assert.equal(review.failedWarmups,1)
  assert.equal(review.previewSamples,1)
  assert.equal(review.retainedSamples,1)
  assert.equal(review.failures,2)
  assert.doesNotMatch(JSON.stringify(review),/private-/)
  assert.equal(report.samples[0].stdout.text,'private-output')
})
