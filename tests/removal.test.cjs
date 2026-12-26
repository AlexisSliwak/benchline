const test=require('node:test')
const assert=require('node:assert/strict')
const {mkdtemp,mkdir,readFile,writeFile,rm,symlink,stat}=require('node:fs/promises')
const {tmpdir}=require('node:os')
const {dirname,join}=require('node:path')
const {identifyProfile,removeProfile,pruneImages}=require('../dist/desktop/removal')

async function setup(t) {
  const root=await mkdtemp(join(tmpdir(),'benchline removal '))
  t.after(()=>rm(root,{force:true,recursive:true,maxRetries:2}))
  const roaming=join(root,'Roaming')
  const local=join(root,'Local')
  const exe=join(local,'Programs','Benchline','Benchline.exe')
  const profile=join(roaming,'Benchline')
  const write=async(name)=>{
    const path=join(profile,name)
    await mkdir(dirname(path),{recursive:true})
    await writeFile(path,name)
  }
  const retained=async name=>assert.equal(await readFile(join(profile,name),'utf8'),name)
  const absent=async name=>assert.rejects(stat(join(profile,name)),{code:'ENOENT'})
  await mkdir(profile,{recursive:true})
  return {profile,exe,roaming,local,write,retained,absent}
}

test('Windows removal keeps local data by default and only deletes recognized files when requested',async t=>{
  const {profile,exe,roaming,local,write,retained,absent}=await setup(t)
  const data=['workspace/workspace.json','workspace/editor-draft.json','workspace/view.json',
    'workspace/runs/bench-10/config.json','workspace/runs/bench-10/samples.ndjson','workspace/runs/bench-10/info.json',
    'workspace/artifacts/bench-10/1/stdout','workspace/artifacts/bench-10/2/result','Cache/Cache_Data/data_1',
    'workspace-previous-cb518318-e7de-4149-931b-6538322d8afa/workspace.json','diagnostic-events.json','window.json',
    'DIPS-wal','declarative_performance_observer.db','declarative_performance_observer.db-journal','ShaderCache/data_0',
    'DevToolsActivePort','GrShaderCache/index','Extension State/MANIFEST-000002',
    'GPUPersistentCache/DawnGraphiteCache/id/cache.db','workspace/.report-cb518318-e7de-4149-931b-6538322d8afa/config.json']
  const builds=['releases/installed.json','releases/'+'a'.repeat(64)+'.blupdate',
    'releases/image-w8O8xA/probe.exe','releases/image-w8O8xA/dist/ui/index.html',
    'releases/cb518318-e7de-4149-931b-6538322d8afa.tmp']
  const other=['manual.benchline-backup','workspace/notes.txt','workspace/runs/bench-10/other.txt',
    'workspace/artifacts/bench-10/1/private.dat','releases/example.blupdate','../external/1/stdout']
  for (const name of [...data,...builds,...other]) await write(name)
  await mkdir(join(profile,'workspace','local-project'))
  await symlink(join(roaming,'external'),join(profile,'workspace','artifacts','external'),process.platform==='win32'?'junction':'dir')
  await identifyProfile(profile,roaming,exe,local)
  await removeProfile(roaming,exe,false)
  for (const name of builds) await absent(name)
  for (const name of [...data,...other]) await retained(name)
  await removeProfile(roaming,exe,true)
  for (const name of [...data,'.benchline-install']) await absent(name)
  for (const name of other) await retained(name)
  assert.ok((await stat(join(profile,'workspace','local-project'))).isDirectory())
})

test('a custom profile, a portable copy or a different installation cannot authorize removal',async t=>{
  const {profile,exe,roaming,local,write,retained,absent}=await setup(t)
  await write('workspace/workspace.json')
  const other=join(local,'portable','Benchline.exe')
  await identifyProfile(profile,roaming,other,local)
  await identifyProfile(join(profile,'workspace'),roaming,exe,local)
  await absent('.benchline-install')
  await absent('workspace/.benchline-install')
  await assert.rejects(removeProfile(roaming,exe,true),{code:'ENOENT'})
  await identifyProfile(profile,roaming,exe,local)
  await assert.rejects(removeProfile(roaming,other,true),/Unrecognized/)
  await retained('workspace/workspace.json')
  await removeProfile(roaming,exe,true)
  await absent('.')
})

test('startup removes abandoned app images without touching releases, other files or links',async t=>{
  const {profile,roaming,write,retained,absent}=await setup(t)
  const removed=['releases/image-123abc/probe','releases/image-123abc/dist/ui/assets/script.js','releases/image-QWERTY/probe.exe']
  const kept=['releases/image-123abc/notes.txt','releases/image-other/probe','releases/installed.json',
    'releases/'+'c'.repeat(64)+'.blupdate','../external/probe','../external/desktop/main.js']
  for (const file of [...kept,...removed]) await write(file)
  const link=path=>symlink(join(roaming,'external'),join(profile,'releases',path),process.platform==='win32'?'junction':'dir')
  await link('image-456def')
  await link('image-QWERTY/dist')
  await pruneImages(join(profile,'releases'))
  for (const file of removed) await absent(file)
  for (const file of kept) await retained(file)
})
