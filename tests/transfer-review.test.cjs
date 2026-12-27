const test=require('node:test')
const assert=require('node:assert/strict')
const { mkdtemp,rm }=require('node:fs/promises')
const { tmpdir }=require('node:os')
const { join }=require('node:path')
const { BackupManager,exportBackup }=require('../dist/desktop/backup')
const { reportReview,validateReport }=require('../dist/desktop/reports')
const { Storage }=require('../dist/desktop/storage')
const example=require('../resources/recordings.json')[0]

test('backup review counts imported runs without outputs and ignores newer examples when dating saved runs',async t=>{
  const root=await mkdtemp(join(tmpdir(),'benchline-review-'))
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:2}))
  const store=new Storage(join(root,'workspace'))
  const {workspace}=await store.initialize()
  workspace.prefs.channel='nightly'
  await store.save(workspace)
  const manager=new BackupManager(store)
  const file=join(root,'copy.benchline-backup')
  for (const [run,latestSavedAt] of [
    [example,null],
    [{...example,id:'epoch',example:false,startedAt:0},0],
    [{...example,id:'imported',example:false,startedAt:99,filesUnavailable:true},99],
    [{...example,id:'earlier',example:false,startedAt:12},99]
  ]) {
    await store.create(run)
    await exportBackup(store,file)
    const review=await manager.preview(file)
    assert.equal(review.runs,(await store.list()).length)
    assert.equal(review.examples,1)
    assert.equal(review.latestSavedAt,latestSavedAt)
    assert.equal(review.channel,'nightly')
    await manager.cancel(review.token)
  }
})

test('report review keeps private errors and unbounded text out of the renderer',()=>{
  const run={...example,name:'x'.repeat(4096),error:'private path',label:'private note'}
  validateReport(run)
  assert.deepEqual(reportReview('review',run),{
    token:'review',name:'x'.repeat(120)+'…',taskId:run.taskId,startedAt:run.startedAt,example:true,
    state:'interrupted',samples:run.completed,total:run.total,failures:run.failed,
    processes:run.processes,iterations:run.iterations,warmupSamples:6,failedWarmups:0,previewSamples:66,retainedSamples:0
  })
  assert.equal(run.name.length,4096)
  assert.equal(reportReview('review',{...run,state:'stopped'}).state,'stopped')
})
