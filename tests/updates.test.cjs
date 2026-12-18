const test=require('node:test')
const assert=require('node:assert/strict')
const { generateKeyPairSync, sign }=require('node:crypto')
const { gzipSync }=require('node:zlib')
const { mkdtemp,readFile,rm,writeFile }=require('node:fs/promises')
const { join }=require('node:path')
const { tmpdir }=require('node:os')
const { Installation,Releases,assetName,chooseRelease,channelFor,compareVersions,verifyBundle }=require('../dist/desktop/releases')
const { repository }=require('../dist/shared/services')
const { Updater }=require('../dist/desktop/updates')
const { defaultPreferences }=require('../dist/shared/preferences')

const target={platform:'linux',arch:'x64',engine:'45.1.0'}
const stable={version:'1.1.0',channel:'stable'}
const nightly={version:'1.1.1-nightly.20261218.1',channel:'nightly'}
const {publicKey,privateKey}=generateKeyPairSync('ed25519')
const entries=['dist/desktop/main.js','dist/desktop/preload.js','dist/ui/index.html','probe']
function bundle(build,extra={},key=privateKey) {
  const files=entries.map(path=>({path,data:Buffer.from('test '+path).toString('base64')}))
  const bytes=gzipSync(JSON.stringify({...target,...build,repo:repository,format:1,files,...extra}))
  return Buffer.concat([sign(null,bytes,key),bytes])
}
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'benchline-update-'))
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:2}))
  const installation=async()=>{
    const instance=new Installation(dir,publicKey,target,stable)
    await instance.load()
    return instance
  }
  const install=await installation()
  const source=new Releases(target,dir)
  const records=[]
  const log={record:event=>records.push(event)}
  const alerts=[]
  const controller=new Updater(defaultPreferences(),stable,source,install,log,
    (state,alert)=>{if(alert) alerts.push(state)},true)
  return {dir,install,installation,source,records,alerts,controller}
}
function row(build,extra={}) {
  return {draft:false,prerelease:build.channel==='nightly',tag_name:'v'+build.version,
    assets:[{name:assetName(build.version,target)}],...extra}
}
test('release selection requires a published tag, the right channel and a matching platform asset',()=>{
  const rows=[row(stable),row(nightly),row({version:'1.3.1',channel:'stable'}),row({version:'2.0.0',channel:'stable'},{draft:true}),
    row({version:'1.5.1',channel:'stable'},{prerelease:true}),row({version:'1.6.1-beta.1',channel:'stable'}),row(stable,{assets:[]})]
  assert.equal(chooseRelease(rows,'stable',target).version,'1.3.1')
  assert.equal(chooseRelease(rows.reverse(),'nightly',target).version,nightly.version)
  assert.equal(chooseRelease([row(nightly)],'stable',target),undefined)
  assert.equal(chooseRelease(rows,'stable',{...target,arch:'arm64'}),undefined)
  assert.equal(channelFor('../../v1.0.0'),undefined)
  assert.ok(compareVersions('1.11.0','1.2.0')>0)
  assert.ok(compareVersions('1.1.1',nightly.version)>0)
  assert.ok(compareVersions('1.1.1-nightly.20261218.12',nightly.version)>0)
})
test('signed payloads bind repository, runtime, version, channel, platform, files and key',()=>{
  const valid=bundle(nightly)
  const check=bytes=>verifyBundle(bytes,publicKey,target,nightly)
  assert.equal(check(valid).version,nightly.version)
  const bad=Buffer.from(valid)
  bad[bad.length-2]^=1
  const files=check(valid).files
  for(const invalid of [Buffer.from('invalid'),bad,bundle(nightly,{repo:'another/project'}),bundle(stable),
    bundle(nightly,{channel:'stable'}),bundle(nightly,{platform:'win32'}),bundle(nightly,{files:files.slice(1)}),
    bundle(nightly,{files:[...files,{path:'dist/ui/assets/..',data:''}]}),
    bundle(nightly,{files:[...files,{path:'../../x.js',data:''}]}),bundle(nightly,{files:[...files,...files]}),
    bundle(nightly,{},generateKeyPairSync('ed25519').privateKey)]) assert.throws(()=>check(invalid),{code:'EINTEGRITY'})
  assert.throws(()=>check(bundle(nightly,{engine:'99.0.0'})),{code:'ERUNTIME'})
})
test('unconfirmed trial rolls back, confirmed images are reverified and swapping channels preserves version floors',async t=>{
  const {dir,install,installation}=await setup(t)
  await install.stage(bundle(nightly),nightly)
  const trial=await (await installation()).activate('nightly')
  assert.equal(await readFile(join(trial.root,'dist/desktop/main.js'),'utf8'),'test dist/desktop/main.js')
  assert.equal(await (await installation()).activate('nightly'),undefined)
  await install.stage(bundle(nightly),nightly)
  await (await install.activate('nightly')).confirm()
  const next=await installation()
  assert.deepEqual((await next.activate('nightly')).build,nightly)
  const older={...nightly,version:'1.1.1-nightly.20261217.9'}
  await assert.rejects(next.stage(bundle(older),older),/older/)
  await next.stage(bundle(stable),stable)
  const switching=await next.activate('stable')
  assert.deepEqual(switching.build,stable)
  assert.deepEqual((await (await installation()).activate('stable')).build,nightly)
  await switching.confirm()
  assert.deepEqual((await (await installation()).activate('stable')).build,stable)
  const pointer=JSON.parse(await readFile(join(dir,'installed.json'),'utf8'))
  await writeFile(join(dir,pointer.active.hash+'.blupdate'),bundle(nightly))
  await assert.rejects((await installation()).activate('stable'),{code:'EINTEGRITY'})
})
test('manual checks and notifications are independent, ready changes require restart, channel changes clear stale installs',async t=>{
  const {controller,dir,install,alerts,records}=await setup(t)
  for(const build of [nightly,stable]) await writeFile(join(dir,assetName(build.version,target)),bundle(build))
  const prefs={channel:'nightly',autoCheck:false,notifyUpdates:true}
  assert.equal((await controller.check()).phase,'current')
  await controller.configure(prefs)
  assert.equal((await controller.check(true)).phase,'idle')
  assert.equal((await controller.check()).phase,'available')
  assert.equal(alerts.length,0)
  await controller.configure({...prefs,autoCheck:true,notifyUpdates:false})
  assert.equal((await controller.check(true)).phase,'available')
  assert.equal(alerts.length,0)
  await controller.configure({...prefs,autoCheck:true})
  await controller.check(true)
  await controller.check(true)
  assert.equal(alerts.length,1)
  assert.equal((await controller.download()).phase,'ready')
  assert.deepEqual(controller.state.running,stable)
  assert.equal(install.pending.channel,'nightly')
  assert.ok(records.includes('staged'))
  await controller.configure(defaultPreferences())
  assert.equal(install.pending,undefined)
  assert.equal(controller.state.phase,'idle')
  await assert.rejects(controller.download(),/Check/)
})
test('switching while a check is in flight cannot surface the wrong release',async t=>{
  const {source,controller}=await setup(t)
  let respond
  source.latest=()=>new Promise(resolve=>{respond=resolve})
  const old=controller.check()
  assert.equal(controller.state.phase,'checking')
  await controller.configure({...defaultPreferences(),channel:'nightly'})
  respond({...stable,version:'9.0.0'})
  await old
  assert.equal(controller.state.phase,'idle')
  assert.equal(controller.state.selected,'nightly')
  assert.equal(controller.state.candidate,undefined)
})
test('offline, empty channel, failed signature and mismatching release digest offer safe retries',async t=>{
  const {dir,controller,source,install}=await setup(t)
  await controller.configure({...defaultPreferences(),channel:'nightly'})
  assert.match((await controller.check()).error,/No Nightly/)
  const latest=source.latest
  source.latest=async()=>{throw Error('sensitive-error')}
  assert.match((await controller.check()).error,/connection/)
  source.latest=latest
  const name=assetName(nightly.version,target)
  await writeFile(join(dir,name),'invalid')
  assert.equal((await controller.check()).phase,'available')
  assert.match((await controller.download()).error,/verified/)
  assert.equal(install.pending,undefined)
  await writeFile(join(dir,name),bundle(nightly))
  await assert.rejects(source.bytes({...nightly,name,digest:'sha256:000'},new AbortController().signal),{code:'EINTEGRITY'})
  assert.equal((await controller.check()).phase,'available')
  assert.equal((await controller.download()).phase,'ready')
})
