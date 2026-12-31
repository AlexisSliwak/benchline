const test=require('node:test')
const assert=require('node:assert/strict')
const { readFile, writeFile, rename, readdir, rm, mkdtemp, mkdir, symlink }=require('node:fs/promises')
const { tmpdir }=require('node:os')
const { join,resolve }=require('node:path')
const { randomUUID,createHash }=require('node:crypto')
const { Storage,atomic }=require('../dist/desktop/storage')
const { BackupManager,exportBackup }=require('../dist/desktop/backup')
const { validateReport,loadReport,importReport }=require('../dist/desktop/reports')
const { Diagnostics,recovery }=require('../dist/desktop/diagnostics')
const { issueDraft,formatLog }=require('../dist/shared/feedback')
const { defaultPreferences,applyPreferences,restoreView,shortcutError,shortcutFromKey }=require('../dist/shared/preferences')
const { newTask,newProcess,newRule }=require('../dist/shared/model')
const { examples,machineInfo }=require('../dist/desktop/examples')
const { benchmark,makeRun }=require('../dist/desktop/runner')
const { fitWindow }=require('../dist/desktop/windows')
const { validateWorkspace }=require('../dist/shared/validate')

async function setup(t,withExamples=false) {
  const dir=await mkdtemp(join(tmpdir(),'benchline transfer '))
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:2}))
  const store=new Storage(join(dir,'workspace'))
  await store.initialize(withExamples ? resolve('resources') : undefined)
  return {dir,store,backups:new BackupManager(store),file:join(dir,'A backup.benchline-backup')}
}
async function measured(store) {
  const task=newTask('Binary echo')
  task.options={...task.options,iterations:2,warmups:0,keep:'all'}
  task.checks=[{...newRule('exact'),value:'Incorrect'}]
  task.processes=[{...newProcess(0),name:'large',command:process.execPath,
    args:['-e','process.stdout.write(Buffer.alloc(550001, 255))']}]
  const run=makeRun(task,machineInfo(false,'test'),'Test measurement')
  await store.create(run)
  await benchmark(run,{artifacts:store.artifacts,examples:resolve('resources')},new AbortController().signal,
    {active(){},finished:s=>store.sample(run.id,s)})
  await store.finish(run)
  assert.equal(run.failed,2)
  assert.equal(run.samples[0].artifact,true)
  return store.read(run.id)
}

test('setup reviews need only a saved configuration, even when a sample journal is unavailable',async t=>{
  const {store}=await setup(t,true)
  const [record]=await store.list()
  const {task,machine,previews}=await store.read(record.id)
  const journal=join(store.history,record.id,'samples.ndjson')
  await rename(journal,journal+'.held')
  assert.deepEqual(await store.readSetup(record.id),{task,machine,previews})
  await assert.rejects(store.readSetup('../other'),/Invalid run identifier/)
})

test('old workspaces keep explicit options, new tasks follow defaults per field and reset preserves content',async t=>{
  const {store}=await setup(t)
  const old=examples()
  const {theme,compact,showSystem,savePreviews,defaults}=old.prefs
  old.prefs={theme,compact,showSystem,savePreviews,defaults}
  old.tasks[0].options.iterations=6
  await atomic(store.file,old)
  const initial=await store.initialize()
  const upgraded=await store.workspace()
  assert.deepEqual(initial.workspace,upgraded)
  assert.equal(upgraded.prefs.channel,'stable')
  assert.deepEqual(upgraded.prefs,defaultPreferences())
  const custom={...newTask('custom'),overrides:['delayMs'],preview:false}
  custom.options.delayMs=40
  upgraded.tasks.push(custom)
  const next=applyPreferences(upgraded,{...upgraded.prefs,channel:'nightly',defaults:{...defaults,iterations:9,delayMs:10}})
  assert.equal(next.tasks[0].options.iterations,6)
  assert.equal(next.tasks.at(-1).options.iterations,9)
  assert.equal(next.tasks.at(-1).options.delayMs,40)
  assert.equal(next.tasks.at(-1).preview,false)
  await store.save(next)
  const reset=applyPreferences(await store.workspace(),defaultPreferences())
  assert.deepEqual(reset.tasks,upgraded.tasks)
  assert.throws(()=>validateWorkspace({...reset,prefs:{...reset.prefs,channel:'other'}}))
  const malformed=structuredClone(reset)
  malformed.tasks[0].overrides=['unknown']
  assert.throws(()=>validateWorkspace(malformed),/overrides/)
  await rename(store.file,store.file+'.original')
  await mkdir(store.file)
  await assert.rejects(store.initialize(),{code:'EISDIR'})
  assert.ok(!(await readdir(store.root)).some(name=>name.includes('unreadable')))
})
test('a trial build must leave an unreadable workspace in place for the previous build',async t=>{
  const {store}=await setup(t)
  const text=JSON.stringify({...examples(),tasks:[{name:'Needs its original version'}]})
  await writeFile(store.file,text)
  await assert.rejects(store.initialize(undefined,true),/previous build/)
  assert.equal(await readFile(store.file,'utf8'),text)
  assert.ok(!(await readdir(store.root)).some(name=>name.includes('unreadable')))
})
test('shortcuts validate duplicates, reserved keys, symbols and platform modifiers',()=>{
  const {shortcuts}=defaultPreferences()
  assert.equal(shortcutError(shortcuts),undefined)
  assert.match(shortcutError({...shortcuts,create:shortcuts.search}),/same shortcut/)
  assert.match(shortcutError({...shortcuts,create:'Mod+Q'}),/reserved/)
  assert.ok(shortcutError({...shortcuts,settings:'a'}))
  assert.equal(shortcutFromKey({ctrlKey:true,code:'Comma',key:'<',shiftKey:true}),'Mod+Shift+,')
  assert.equal(shortcutFromKey({metaKey:true,code:'KeyL',key:'l'}),'Mod+L')
  assert.equal(shortcutFromKey({code:'Enter',key:'Enter'}),'')
})
test('unfinished edits restore the newest version, stay private and are cleared only after a validated save',async t=>{
  const {store}=await setup(t)
  const workspace=await store.workspace()
  const fresh=newTask('')
  const versions=['first','second','newest'].map(name=>({type:'task',task:{...fresh,name},fresh:true}))
  await Promise.all(versions.map(edit=>store.saveDraft(edit)))
  assert.deepEqual(await new Storage(store.root).draft(workspace),versions.at(-1))
  assert.throws(()=>store.save({...workspace,tasks:[fresh]},true))
  assert.deepEqual(await store.draft(workspace),versions.at(-1))
  await store.save({...workspace,tasks:[...workspace.tasks,versions.at(-1).task]},true)
  assert.equal(await store.draft(workspace),undefined)
  const dirty={type:'process',taskId:'missing',spec:newProcess(0),codes:'0, ',fresh:true}
  await store.saveDraft(dirty)
  assert.equal(await store.draft(workspace),undefined)
  assert.match(store.warnings[0],/unfinished/)
  await store.saveDraft(null)
  assert.equal(await store.draft(workspace),undefined)
})
test('editor messages omit unchanged large fields and flush full recovery copies, even after a discarded draft',async t=>{
  const {draftUpdate}=require('../dist/shared/drafts')
  const {store}=await setup(t)
  const workspace=await store.workspace()
  const task=workspace.tasks[0]
  const input={type:'text',value:'x'.repeat(3_700_000)}
  const initial={type:'task',fresh:false,task:{...task,input}}
  const changed={...initial,task:{...initial.task,name:'Renamed'}}
  const edit=draftUpdate(initial,changed)
  assert.ok(JSON.stringify(edit).length<200)
  const first=store.saveDraft(initial)
  const second=store.saveDraft(edit)
  await store.flush()
  await Promise.all([first,second])
  assert.deepEqual(await store.draft(workspace),changed)
  await store.saveDraft(null)
  assert.throws(()=>store.saveDraft(edit),/draft/i)
  const spec=task.processes[0]
  const process={type:'process',spec,taskId:task.id,fresh:false,codes:'0',taskInput:input}
  const renamed={...process,spec:{...spec,name:'Edited'},codes:'0,'}
  const reset={...renamed,taskInput:undefined}
  assert.ok(JSON.stringify(draftUpdate(process,renamed)).length<250)
  const pending=draftUpdate(process,renamed)
  const combined=draftUpdate(renamed,reset,pending)
  assert.equal(combined.spec.name,'Edited')
  assert.equal(combined.taskInput,null)
  const reverted=draftUpdate(reset,process,combined)
  assert.equal(reverted.spec.name,spec.name)
  assert.deepEqual(reverted.taskInput,input)
  await store.saveDraft(process)
  await store.saveDraft(draftUpdate(process,renamed))
  assert.deepEqual(await store.draft(workspace),renamed)
  await store.saveDraft(draftUpdate(renamed,reset))
  assert.deepEqual(await store.draft(workspace),JSON.parse(JSON.stringify(reset)))
  await store.save(workspace,true)
  assert.throws(()=>store.saveDraft(draftUpdate(process,renamed)),/draft/i)
})

test('rolling back a channel change preserves an earlier failed edit until the workspace is saved',async t=>{
  const {store}=await setup(t)
  const workspace=await store.workspace()
  const edited=structuredClone(workspace)
  edited.tasks[0].name='Pending title'
  const draft={type:'task',task:edited.tasks[0],fresh:false}
  await store.saveDraft(draft)
  await rename(store.file,store.file+'.original')
  await mkdir(store.file)
  await assert.rejects(store.save(edited,true))
  await rm(store.file,{recursive:true})
  await rename(store.file+'.original',store.file)

  edited.prefs.channel='nightly'
  await assert.rejects(store.save(edited,false,async()=>{throw Error('Could not switch channels')}),/switch channels/)
  assert.deepEqual(await store.workspace(),workspace)
  assert.deepEqual(await store.draft(workspace),draft)
  await store.save(edited,false,async()=>{})
  assert.deepEqual(await store.workspace(),edited)
  assert.equal(await store.draft(edited),undefined)
})
test('session filters stale references and clamps bounds after removing a monitor',()=>{
  const runs=[{id:'a',taskId:'t'},{id:'b',taskId:'t'}]
  const view={page:'report',target:'b',filter:'t',collapsed:true,historyQuery:'label',historyStatus:'failed',
    recent:['t','b'],comparison:{a:'a',b:'b',metric:'wall'},chart:{bars:true,metric:'wall'}}
  assert.deepEqual(restoreView(view,runs),view)
  assert.equal(restoreView({filter:'task:all'},[{id:'a',taskId:'all'}]).filter,'task:all')
  assert.equal(restoreView({filter:'task:all'},runs).filter,'all')
  assert.equal(restoreView(view,[]).page,'task')
  assert.equal(restoreView(view,[]).comparison,undefined)
  assert.equal(restoreView({historyStatus:'interrupted'},runs).historyStatus,'interrupted')
  assert.equal(restoreView({historyStatus:'unknown'},runs).historyStatus,'all')
  const tasks=[{id:'old'},{id:'new'}]
  assert.deepEqual(restoreView({pinned:['new','new',null,'deleted','old']},runs,tasks).pinned,['new','old'])
  assert.equal(restoreView({pinned:'old'},runs,tasks).pinned,undefined)
  const primary={x:0,y:25,width:1366,height:743}
  const left={x:-1920,y:0,width:1920,height:1080}
  const previous={x:-1440,y:60,width:1180,height:800,maximized:true}
  assert.deepEqual(fitWindow(previous,primary,[primary,left]),{...previous,minWidth:980,minHeight:660})
  assert.deepEqual(fitWindow(previous,primary,[primary]),{x:93,y:25,width:1180,height:743,minWidth:980,minHeight:660,maximized:true})
  const tiny=fitWindow({width:NaN},{x:0,y:0,width:720,height:540},[])
  assert.equal(tiny.minWidth,720)
  assert.equal(tiny.height,540)
  const placeholder=fitWindow(undefined,{x:0,y:0,width:1,height:1},[])
  assert.equal(placeholder.width,1440)
})
test('workspace export restores every sample, view and multi-block binary and retains the replaced workspace',async t=>{
  const {store,backups,file}=await setup(t,true)
  const run=await measured(store)
  const original=await store.workspace()
  const view=restoreView({page:'report',target:run.id,collapsed:true},[run])
  await store.saveView(view)
  const output=join(store.artifacts,run.id,'2','stdout')
  const bytes=await readFile(output)
  assert.equal(bytes.length,550001)
  await exportBackup(store,file)
  const stats=await backups.preview(file)
  assert.equal(stats.runs,5)
  assert.equal(stats.tasks,original.tasks.length)
  assert.ok(stats.outputs>=2)
  await store.remove(run.id)
  await store.save({...original,tasks:[],current:''})
  await assert.rejects(backups.restore('wrong'),/expired/)
  assert.equal((await store.list()).length,4)
  const previous=await backups.restore(stats.token)
  assert.equal((await new Storage(previous).workspace()).tasks.length,0)
  assert.deepEqual(await store.workspace(),original)
  assert.deepEqual(await store.view(),view)
  assert.deepEqual(await store.read(run.id),run)
  assert.deepEqual(await readFile(output),bytes)
  await assert.rejects(backups.restore(stats.token),/expired/)
  const preview=await backups.preview(file)
  await backups.cancel(preview.token)
  await assert.rejects(backups.restore(preview.token),/expired/)
})
test('corrupt, truncated and path-escaping backups never replace live data or leave staged files',async t=>{
  const {dir,store,backups,file}=await setup(t)
  const before=await store.workspace()
  await assert.rejects(exportBackup(store,store.file),/outside/)
  await exportBackup(store,file)
  const data=await readFile(file)
  const traversal=Buffer.from(data)
  const pos=traversal.indexOf('workspace.json')
  assert.ok(pos>0)
  traversal.write('../escape.json',pos)
  createHash('sha256').update(traversal.subarray(0,-32)).digest().copy(traversal,traversal.length-32)
  const damaged=Buffer.from(data)
  damaged[damaged.length-1]^=1
  for(const invalid of [data.subarray(0,-1),traversal,damaged,Buffer.concat([data,Buffer.from('!')])]) {
    await writeFile(file,invalid)
    await assert.rejects(backups.preview(file),/backup/)
    assert.deepEqual(await store.workspace(),before)
    assert.ok(!(await readdir(dir)).some(s=>s.startsWith('incoming-')||s==='escape.json'))
  }
  if (process.platform!=='win32') {
    await symlink(file,join(store.root,'view.json'))
    await assert.rejects(exportBackup(store,file),/link/)
  }
})
test('restoring interrupted between directory renames reinstates the intact workspace',async t=>{
  const {dir,store,backups}=await setup(t,true)
  const token=randomUUID()
  await atomic(join(dir,'restore-in-progress.json'),token)
  await rename(store.root,store.root+'-previous-'+token)
  await backups.recover()
  assert.equal((await store.list()).length,4)
  assert.match(store.warnings[0],/interrupted/)
  await backups.recover()
  assert.equal(store.warnings.length,1)
})
test('report validation distinguishes process, warmup and iteration slots regardless of record order',async t=>{
  const {store}=await setup(t,true)
  const run=await store.read((await store.list()).find(info=>info.taskId==='sort').id)
  run.samples.reverse()
  validateReport(run)
  const s=run.samples[0]
  for (const change of [{iteration:0},{iteration:1.1},{processId:'notSelected'},{warmup:'true'},
    {code:Infinity},{switches:-1},{systemMs:'0'},{errors:[0]},{stdout:{...s.stdout,sha256:'b'.repeat(63)}},
    {stderr:{...s.stdout,sha256:'0'.repeat(63)+'G'}},{file:{...s.stdout,truncated:0}}]) {
    assert.throws(()=>validateReport({...run,samples:[{...s,...change},...run.samples.slice(1)]}),/report/)
  }
  const warmup=run.samples.find(item=>item.warmup)
  const measured=run.samples.find(item=>item.processId===warmup.processId && !item.warmup && item.iteration===warmup.iteration)
  assert.ok(measured)
  assert.throws(()=>validateReport({...run,samples:run.samples.map(item=>item===measured ? warmup : item)}),/report/)
})

test('reports import as independent immutable snapshots, flag missing binaries, and reject malformed samples',async t=>{
  const {dir,store}=await setup(t)
  const run=await measured(store)
  const path=join(dir,'report.json')
  await atomic(path,run)
  const valid=await loadReport(path)
  const info=await importReport(store,valid)
  assert.notEqual(info.id,run.id)
  assert.deepEqual(await store.read(info.id),{...run,id:info.id,filesUnavailable:true})
  assert.deepEqual(await store.read(run.id),run)
  for (const change of [{failed:0},{samples:[run.samples[0],run.samples[0]]},{id:'../test'},
    {state:'running'},{machine:{}},{task:{...run.task,options:{}}}]) {
    assert.throws(()=>validateReport({...run,...change}),/report/)
  }
  assert.equal((await store.list()).length,2)
})
test('diagnostics retain only whitelisted events and offer useful recovery, feedback is opt-in and redacted',async t=>{
  const {dir}=await setup(t)
  const secret='never-send-example-value'
  const file=join(dir,'diagnostic-events.json')
  await atomic(file,[{at:Date.now(),event:secret,reason:'ok'},{at:123456,event:'opened',reason:'ok',path:secret}])
  const log=new Diagnostics(dir)
  await log.initialize()
  assert.equal(log.entries().length,1)
  log.record('transfer',Object.assign(Error(secret),{code:'EACCES',path:secret}))
  log.record('write',{code:secret})
  log.record(secret)
  await log.flush()
  assert.ok(!(await readFile(file,'utf8')).includes(secret))
  const text=formatLog(log.entries())
  assert.match(text,/Permission denied/)
  assert.ok(!text.includes(secret))
  assert.match(recovery({code:'ENOSPC'},'save'),/Free some space/)
  const input={kind:'bug',title:'Cannot save password='+secret,details:'Authorization: Bearer '+secret,includeLogs:false}
  const build={version:'1.2.3',channel:'stable'}
  const draft=issueDraft(input,build,'linux',log.entries())
  assert.ok(!draft.url.includes(secret))
  assert.ok(!draft.body.includes('diagnostics'))
  assert.equal(new URL(draft.url).pathname,'/AlexisSliwak/benchline/issues/new')
  assert.match(issueDraft({...input,kind:'suggestion',includeLogs:true},build,'linux',log.entries()).body,/Permission denied/)
  assert.equal(issueDraft({...input,details:'界'.repeat(500)},build,'linux',[]).tooLong,true)
  assert.throws(()=>issueDraft({...input,title:''},build,'linux',[]))
})

test('diagnostic filters include recovery warnings and classify events from trusted identifiers',async t=>{
  const {dir}=await setup(t)
  const file=join(dir,'diagnostic-events.json')
  await atomic(file,[
    {at:1,event:'opened',reason:'ok',problem:true},
    {at:2,event:'recovered',reason:'ok',problem:false},
    {at:3,event:'stopped',reason:'ok'},
    {at:4,event:'renderer',reason:'ok'},
    {at:5,event:'checking',reason:'offline'}
  ])
  const log=new Diagnostics(dir)
  await log.initialize()
  const entries=log.entries()
  assert.deepEqual(entries.filter(row=>row.problem).map(row=>row.at),[5,4,2])
  assert.equal(formatLog(entries).includes('problem'),false)
})

test('a newer workspace is never quarantined or replaced with examples by an older app',async t=>{
  const {store}=await setup(t)
  const data={...await store.workspace(),format:2}
  await atomic(store.file,data)
  await assert.rejects(store.initialize(),/newer|compatible/i)
  assert.deepEqual(JSON.parse(await readFile(store.file,'utf8')),data)
  assert.ok(!(await readdir(store.root)).some(name=>name.includes('unreadable')))
})

test('restoring a workspace cannot turn on this computer’s background checks or downloads',async t=>{
  const {store,file,backups}=await setup(t)
  const saved=await store.workspace()
  const allowed={...saved.prefs,updateChoice:true,autoCheck:true,autoDownload:true}
  await store.save({...saved,prefs:allowed})
  await exportBackup(store,file)
  const declined={...saved.prefs,theme:'light',updateChoice:true,autoCheck:false,autoDownload:false}
  await store.save({...saved,prefs:declined})
  const {token}=await backups.preview(file)
  await backups.restore(token)
  const {prefs}=await store.workspace()
  assert.equal(prefs.theme,allowed.theme)
  assert.equal(prefs.autoCheck,false)
  assert.equal(prefs.autoDownload,false)
  assert.equal(prefs.updateChoice,true)
})
