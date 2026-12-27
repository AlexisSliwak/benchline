const test=require('node:test')
const assert=require('node:assert/strict')
const { generateKeyPairSync, sign }=require('node:crypto')
const { gzipSync }=require('node:zlib')
const { mkdir,mkdtemp,readFile,rm,writeFile }=require('node:fs/promises')
const { join }=require('node:path')
const { tmpdir }=require('node:os')
const { Installation,Releases,assetName,chooseRelease,channelFor,compareVersions,verifyBundle }=require('../dist/desktop/releases')
const { repository }=require('../dist/shared/services')
const { Updater }=require('../dist/desktop/updates')
const { defaultPreferences, upgradeWorkspace }=require('../dist/shared/preferences')

const target={platform:'linux',arch:'x64',engine:'45.1.0'}
const stable={version:'0.1.0',channel:'stable'}
const optedIn={...defaultPreferences(),updateChoice:true,autoCheck:true}
const nightly={version:'0.1.1-nightly.20261218.1',channel:'nightly'}
const withdrawnStable={version:'1.1.0',channel:'stable'}
const withdrawnNightly={version:'1.1.1-nightly.20261218.1',channel:'nightly'}
const {publicKey,privateKey}=generateKeyPairSync('ed25519')
const entries=['dist/desktop/main.js','dist/desktop/preload.js','dist/ui/index.html','probe']
function bundle(build,extra={},key=privateKey) {
  const files=entries.map(path=>({path,data:Buffer.from('test '+path).toString('base64')}))
  const bytes=gzipSync(JSON.stringify({...target,...build,repo:repository,format:1,files,...extra}))
  return Buffer.concat([sign(null,bytes,key),bytes])
}
async function setup(t,packaged=true) {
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
  const controller=new Updater(optedIn,stable,source,install,log,
    (state,alert)=>{if(alert) alerts.push(state)},packaged)
  return {dir,install,installation,source,records,alerts,controller}
}
function row(build,extra={}) {
  return {draft:false,prerelease:build.channel==='nightly',tag_name:'v'+build.version,
    assets:[{name:assetName(build.version,target)}],...extra}
}
test('the manifest, lockfile and generated Nightly use the same 0.x release line',async()=>{
  const manifest=require('../package.json')
  const lock=require('../package-lock.json')
  const {nightlyVersion}=await import('../scripts/release.mjs')
  assert.match(manifest.version,/^0\.\d+\.\d+$/)
  assert.equal(lock.version,manifest.version)
  assert.equal(lock.packages[''].version,manifest.version)
  assert.equal(channelFor(manifest.version),'stable')
  const [major,minor,patch]=manifest.version.split('.')
  const generated=nightlyVersion(manifest.version,'')
  assert.ok(generated.startsWith(major+'.'+minor+'.'+(+patch+1)+'-nightly.'))
  assert.equal(channelFor(generated),'nightly')
  assert.equal(nightlyVersion(stable.version,nightly.version),nightly.version)
  assert.throws(()=>nightlyVersion(stable.version,withdrawnNightly.version),/Nightly/)
})
test('withdrawn releases cannot win a mixed feed or be reinstalled even with a valid signature',async t=>{
  const {install,source,dir}=await setup(t)
  for (const [build,old] of [[stable,withdrawnStable],[nightly,withdrawnNightly]]) {
    const channel=build.channel
    assert.equal(chooseRelease([row(old)],channel,target),undefined)
    assert.equal(chooseRelease([row(build),row(old)],channel,target).version,build.version)
    for (const item of [build,old]) await writeFile(join(dir,assetName(item.version,target)),bundle(item))
    assert.equal((await source.latest(channel,new AbortController().signal)).version,build.version)
    await assert.rejects(install.stage(bundle(old),old),{code:'EINTEGRITY'})
  }
})
test('the corrected portable loader discards old active and pending pointers without losing valid version floors',async t=>{
  const {dir,installation}=await setup(t)
  const path=join(dir,'installed.json')
  const old={active:{...withdrawnStable,hash:'a'.repeat(64)},pending:{...withdrawnNightly,hash:'b'.repeat(64)},
    highest:{stable:withdrawnStable.version,nightly:withdrawnNightly.version}}
  await writeFile(path,JSON.stringify(old))
  const migrated=await installation()
  assert.equal(migrated.pending,undefined)
  assert.equal(await migrated.activate('nightly'),undefined)
  const state=JSON.parse(await readFile(path,'utf8'))
  assert.ok(!state.active && !state.pending && !state.highest?.stable && !state.highest?.nightly)
  await migrated.stage(bundle(nightly),nightly)
  await migrated.requestRestart(nightly.channel)
  await (await migrated.activate('nightly')).confirm()
  const mixed=JSON.parse(await readFile(path,'utf8'))
  mixed.highest.stable=withdrawnStable.version
  mixed.pending=old.active
  await writeFile(path,JSON.stringify(mixed))
  const restored=await installation()
  assert.deepEqual((await restored.activate('stable')).build,nightly)
  const older={...nightly,version:'0.1.1-nightly.20261217.1'}
  await assert.rejects(restored.stage(bundle(older),older),/older/)
  await restored.stage(bundle(stable),stable)
  await restored.requestRestart(stable.channel)
  assert.deepEqual((await restored.activate('stable')).build,stable)
})
test('release selection requires a published tag, the right channel and a matching platform asset',()=>{
  const rows=[row(stable),row(nightly),row({version:'1.3.1',channel:'stable'}),row({version:'2.0.0',channel:'stable'},{draft:true}),
    row({version:'1.5.1',channel:'stable'},{prerelease:true}),row({version:'1.6.1-beta.1',channel:'stable'}),row(stable,{assets:[]})]
  assert.equal(chooseRelease(rows,'stable',target).version,'1.3.1')
  assert.equal(chooseRelease(rows.reverse(),'nightly',target).version,nightly.version)
  assert.equal(chooseRelease([row(nightly)],'stable',target),undefined)
  assert.equal(chooseRelease(rows,'stable',{...target,arch:'arm64'}),undefined)
  assert.equal(channelFor('../../v1.0.0'),undefined)
  assert.ok(compareVersions('1.11.0','1.2.0')>0)
  assert.ok(compareVersions('0.1.1',nightly.version)>0)
  assert.ok(compareVersions('0.1.1-nightly.20261218.12',nightly.version)>0)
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
  assert.throws(()=>check(bundle(nightly,{engine:'99.0.0'})),{code:'ERUNTIME',message:/installer/i})
})
test('installing a newer app supersedes old cross-channel images but preserves deliberate channel switches',async t=>{
  const {dir,install}=await setup(t)
  await install.stage(bundle(nightly),nightly)
  await install.requestRestart(nightly.channel)
  await (await install.activate('nightly')).confirm()
  const next={channel:'stable',version:'0.1.1'}
  const replaced=async()=>{
    const result=new Installation(dir,publicKey,target,next)
    await result.load()
    return result
  }
  const upgraded=await replaced()
  assert.equal(await upgraded.activate('nightly'),undefined)
  const older={...nightly,version:'0.1.1-nightly.20261217.1'}
  await assert.rejects(upgraded.stage(bundle(older),older),/older/)
  await upgraded.stage(bundle(nightly),nightly)
  await upgraded.requestRestart(nightly.channel)
  const trial=await (await replaced()).activate('nightly')
  assert.deepEqual(trial.build,nightly)
  await trial.confirm()
  assert.deepEqual((await (await replaced()).activate('nightly')).build,nightly)
})
test('unconfirmed trial rolls back, confirmed images are reverified and swapping channels preserves version floors',async t=>{
  const {dir,install,installation}=await setup(t)
  await install.stage(bundle(nightly),nightly)
  await install.requestRestart(nightly.channel)
  const trial=await (await installation()).activate('nightly')
  assert.equal(await readFile(join(trial.root,'dist/desktop/main.js'),'utf8'),'test dist/desktop/main.js')
  assert.equal(await (await installation()).activate('nightly'),undefined)
  await install.stage(bundle(nightly),nightly)
  await install.requestRestart(nightly.channel)
  await (await install.activate('nightly')).confirm()
  const next=await installation()
  assert.deepEqual((await next.activate('nightly')).build,nightly)
  const older={...nightly,version:'0.1.1-nightly.20261217.9'}
  await assert.rejects(next.stage(bundle(older),older),/older/)
  await next.stage(bundle(stable),stable)
  await next.requestRestart(stable.channel)
  const switching=await next.activate('stable')
  assert.deepEqual(switching.build,stable)
  assert.deepEqual((await (await installation()).activate('stable')).build,nightly)
  await switching.confirm()
  assert.deepEqual((await (await installation()).activate('stable')).build,stable)
  const pointer=JSON.parse(await readFile(join(dir,'installed.json'),'utf8'))
  await writeFile(join(dir,pointer.active.hash+'.blupdate'),bundle(nightly))
  await assert.rejects((await installation()).activate('stable'),{code:'EINTEGRITY'})
})
test('scheduled checks retry when busy, repeat six hours after a check and stop on close',async t=>{
  const {controller,source,alerts,records}=await setup(t)
  t.mock.timers.enable({apis:['setTimeout']})
  const interval=6*60*60*1000
  let idle=false
  let version='0.1.1'
  source.latest=async()=>({...stable,version})
  controller.startChecks(()=>idle)
  t.mock.timers.tick(12000)
  t.mock.timers.tick(60000)
  assert.deepEqual(records,[])
  idle=true
  t.mock.timers.tick(60000)
  await Promise.resolve()
  assert.equal(controller.state.candidate.version,version)
  assert.equal(alerts.length,1)
  t.mock.timers.tick(interval-1)
  await controller.configure(optedIn)
  assert.deepEqual(records,['checking','available'])
  t.mock.timers.tick(1)
  await Promise.resolve()
  assert.deepEqual(records,['checking','available','checking','available'])
  assert.equal(alerts.length,1)
  version='0.1.2'
  idle=false
  t.mock.timers.tick(interval)
  assert.equal(controller.state.candidate.version,'0.1.1')
  idle=true
  t.mock.timers.tick(60000)
  await Promise.resolve()
  assert.deepEqual(alerts.map(s=>s.candidate.version),['0.1.1','0.1.2'])
  controller.cancel()
  t.mock.timers.tick(interval)
  assert.equal(records.filter(event=>event==='checking').length,3)
})
test('an in-flight manual check covers a scheduled check and starts a fresh interval',async t=>{
  const {controller,source,records}=await setup(t)
  t.mock.timers.enable({apis:['setTimeout']})
  let complete
  source.latest=()=>new Promise(resolve=>{complete=resolve})
  controller.startChecks(()=>true)
  const manual=controller.check()
  t.mock.timers.tick(12000)
  assert.deepEqual(records,['checking'])
  complete(stable)
  await manual
  source.latest=async()=>stable
  t.mock.timers.tick(6*60*60*1000-1)
  assert.deepEqual(records,['checking','current'])
  t.mock.timers.tick(1)
  await Promise.resolve()
  assert.deepEqual(records,['checking','current','checking','current'])
})

test('an automatic result waits for idle and a closed channel preview before downloading',async t=>{
  const {controller,source}=await setup(t)
  t.mock.timers.enable({apis:['setTimeout']})
  await controller.configure({...optedIn,autoDownload:true})
  let idle=true,downloads=0,requests=0,complete
  const next={...stable,version:'0.1.1'}
  source.latest=channel=>{
    requests++
    if (channel==='nightly') return Promise.resolve(nightly)
    return new Promise(resolve=>{complete=()=>resolve(next)})
  }
  source.bytes=async()=>{downloads++;return bundle(next)}
  controller.startChecks(()=>idle)
  const check=controller.check(true)
  idle=false
  complete()
  await check
  await controller.flush()
  assert.equal(downloads,0)
  assert.equal(controller.state.phase,'available')
  idle=true
  t.mock.timers.tick(60000)
  assert.equal(requests,2)
  const preview=await controller.previewChannel('nightly')
  assert.equal(preview.phase,'available')
  complete()
  await Promise.resolve()
  await controller.flush()
  assert.equal(downloads,0)
  t.mock.timers.tick(60000)
  assert.equal(requests,3,'a finished preview still owns the update controls')
  controller.cancelPreview()
  t.mock.timers.tick(60000)
  assert.equal(requests,4)
  complete()
  await Promise.resolve()
  await controller.flush()
  assert.equal(downloads,1)
  assert.equal(controller.state.phase,'ready')
})

test('a benchmark suspends background work without cancelling an explicitly requested download',async t=>{
  const {controller,source}=await setup(t)
  const next={...stable,version:'0.1.1'}
  source.latest=async()=>next
  let signal,complete
  source.bytes=(_candidate,s)=>new Promise((resolve,reject)=>{
    signal=s
    s.addEventListener('abort',()=>reject(s.reason),{once:true})
    complete=()=>resolve(bundle(next))
  })
  await controller.configure({...optedIn,autoDownload:true})
  await controller.check(true)
  await controller.pauseAutomaticDownload()
  assert.ok(signal.aborted)
  assert.equal(controller.state.phase,'available')
  const manual=controller.download()
  await controller.pauseAutomaticDownload()
  assert.ok(!signal.aborted)
  complete()
  await manual
  assert.equal(controller.state.phase,'ready')
})
test('automatic checks follow saved preferences, recover from errors and leave staged releases alone',async t=>{
  const {controller,source,alerts,records}=await setup(t)
  t.mock.timers.enable({apis:['setTimeout']})
  const interval=6*60*60*1000
  const prefs={...optedIn,channel:'nightly',notifyUpdates:false}
  await controller.configure(prefs)
  controller.startChecks(()=>true)
  t.mock.timers.tick(11999)
  assert.deepEqual(records,[])
  await controller.configure({...prefs,autoCheck:false})
  t.mock.timers.tick(interval)
  assert.deepEqual(records,[])
  source.latest=async()=>{throw Error('offline')}
  await controller.configure(prefs)
  t.mock.timers.tick(12000)
  await Promise.resolve()
  assert.equal(controller.state.phase,'error')
  source.latest=async()=>nightly
  t.mock.timers.tick(interval)
  await Promise.resolve()
  assert.equal(controller.state.phase,'available')
  assert.deepEqual(alerts,[])
  source.bytes=async()=>bundle(nightly)
  await controller.download()
  t.mock.timers.tick(interval)
  await Promise.resolve()
  assert.equal(controller.state.phase,'ready')
  assert.equal(records.filter(event=>event==='checking').length,3)
})
test('development builds only check on request',async t=>{
  const {controller,records,source}=await setup(t,false)
  t.mock.timers.enable({apis:['setTimeout']})
  source.latest=async()=>stable
  controller.startChecks(()=>true)
  t.mock.timers.tick(7*60*60*1000)
  assert.deepEqual(records,[])
  assert.equal((await controller.check()).phase,'current')
})
test('manual checks and notifications are independent, ready changes require restart, channel changes clear stale installs',async t=>{
  const {controller,dir,install,alerts,records}=await setup(t)
  for(const build of [nightly,stable]) await writeFile(join(dir,assetName(build.version,target)),bundle(build))
  const prefs={...optedIn,channel:'nightly',autoCheck:false,notifyUpdates:true}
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
  assert.equal(install.downloaded.channel,'nightly')
  assert.equal(install.pending,undefined)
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
test('a channel preview works without scheduled checks and Save reuses the exact release for Install',async t=>{
  const {controller,dir,alerts,records,install}=await setup(t)
  const prefs={...defaultPreferences(),autoCheck:false}
  await controller.configure(prefs)
  const initial=controller.state
  await writeFile(join(dir,assetName(nightly.version,target)),bundle(nightly))
  const preview=await controller.previewChannel('nightly')
  assert.equal(preview.phase,'available')
  assert.deepEqual(preview.candidate,nightly)
  assert.deepEqual(preview.running,stable)
  assert.equal(controller.state,initial)
  await assert.rejects(controller.download(),/Check/)
  assert.equal(install.pending,undefined)
  await controller.configure({...prefs,channel:'nightly'})
  assert.deepEqual(controller.state,preview)
  assert.equal((await controller.download()).phase,'ready')
  assert.equal(records.filter(event=>event==='checking').length,1)
  assert.deepEqual(alerts,[])

  const ready=controller.state
  const pending=install.downloaded
  const empty=await controller.previewChannel('stable')
  assert.equal(empty.phase,'error')
  assert.match(empty.error,/No Stable/)
  assert.equal(empty.candidate,undefined)
  await writeFile(join(dir,assetName(stable.version,target)),bundle(stable))
  assert.equal((await controller.previewChannel('stable')).phase,'current')
  controller.cancelPreview()
  assert.equal(controller.state,ready)
  assert.equal(install.downloaded,pending)
  assert.equal(await controller.previewChannel('nightly'),ready)
})
test('saving mid-check follows the selected channel and ignores canceled, late and failed checks',async t=>{
  const {controller,source,alerts}=await setup(t)
  const requests=[]
  source.latest=(channel,signal)=>new Promise((resolve,reject)=>requests.push({channel,signal,resolve,reject}))
  const original=controller.check(true)
  const stale=controller.previewChannel('nightly')
  controller.cancelPreview()
  assert.equal(requests[1].signal.aborted,true)
  const latest=controller.previewChannel('nightly')
  await controller.configure({...defaultPreferences(),channel:'nightly'})
  controller.cancelPreview() // Settings closes as soon as Save finishes.
  assert.equal(controller.state.phase,'checking')
  assert.equal(controller.state.selected,'nightly')
  assert.equal(requests[0].signal.aborted,true)
  assert.equal(requests[2].signal.aborted,false)
  assert.deepEqual(requests.map(r=>r.channel),['stable','nightly','nightly'])
  requests[2].resolve(nightly)
  await latest
  requests[0].resolve({...stable,version:'9.0.0'})
  requests[1].reject(Error('late failure'))
  await Promise.all([original,stale])
  assert.equal(controller.state.phase,'available')
  assert.deepEqual(controller.state.candidate,nightly)
  assert.equal(controller.state.error,undefined)
  assert.deepEqual(alerts,[])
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

test('automatic checks require a remembered choice, including after migrating the old on-by-default preference',async t=>{
  const {controller,source,records}=await setup(t)
  const prefs=defaultPreferences()
  assert.equal(prefs.autoCheck,false)
  assert.equal(prefs.autoDownload,false)
  assert.equal(prefs.updateChoice,false)
  const old={...prefs}
  delete old.updateChoice
  delete old.autoDownload
  for (const autoCheck of [true,false]) {
    const migrated=upgradeWorkspace({tasks:[],prefs:{...old,autoCheck}}).prefs
    assert.equal(migrated.autoCheck,false)
    assert.equal(migrated.updateChoice,!autoCheck)
  }
  t.mock.timers.enable({apis:['setTimeout']})
  source.latest=async()=>stable
  await controller.configure(prefs)
  controller.startChecks(()=>true)
  t.mock.timers.tick(24*3600000)
  assert.deepEqual(records,[])
  await controller.configure({...prefs,updateChoice:true})
  t.mock.timers.tick(24*3600000)
  assert.deepEqual(records,[])
  assert.equal((await controller.check()).phase,'current')
  assert.deepEqual(records,['checking','current'])
  await controller.configure(optedIn)
  t.mock.timers.tick(12000)
  await Promise.resolve()
  assert.deepEqual(records,['checking','current','checking','current'])
})

test('withdrawing permission aborts an automatic lookup, ignores its late answer and leaves manual checks usable',async t=>{
  const {controller,source,alerts}=await setup(t)
  let request
  source.latest=(_,signal)=>new Promise(resolve=>{request={resolve,signal}})
  const checking=controller.check(true)
  await controller.configure({...optedIn,autoCheck:false})
  assert.equal(request.signal.aborted,true)
  request.resolve({...stable,version:'0.1.1'})
  assert.equal((await checking).phase,'idle')
  assert.deepEqual(alerts,[])
  const manual=controller.check()
  assert.equal(request.signal.aborted,false)
  request.resolve(stable)
  assert.equal((await manual).phase,'current')
})

test('only the existing release stream reports bytes, with a total only for a usable length',async t=>{
  const source=new Releases(target)
  const candidate=chooseRelease([row(nightly)],nightly.channel,target)
  const signal=new AbortController().signal
  const requests=[]
  const chunks=[Buffer.from('ab'),Buffer.from('cde')]
  let location='https://release-assets.githubusercontent.com/test'
  let headers
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests.push(url.hostname)
    assert.equal(options.redirect,'manual')
    assert.equal(options.credentials,'omit')
    if (url.hostname==='github.com') return Response.redirect(location)
    return new Response(new ReadableStream({start(stream){
      for (const chunk of chunks) stream.enqueue(chunk)
      stream.close()
    }}),{headers})
  })
  for (const [values,total] of [
    [{'content-length':'5'},5],[{},undefined],[{'content-length':'0'},undefined],
    [{'content-length':'5.5'},undefined],[{'content-length':'5','content-encoding':'gzip'},undefined]
  ]) {
    headers=values
    requests.length=0
    const samples=[]
    const bytes=await source.bytes(candidate,signal,(received,length)=>samples.push([received,length]))
    assert.equal(bytes.toString(),'abcde')
    assert.deepEqual(samples,[[2,total],[5,total]])
    assert.deepEqual(requests,['github.com','release-assets.githubusercontent.com'])
  }
  headers={'content-length':'3'}
  const lengths=[]
  await source.bytes(candidate,signal,(_,total)=>lengths.push(total))
  assert.deepEqual(lengths,[3,undefined])
  headers={'content-length':String(24*1024*1024+1)}
  await assert.rejects(source.bytes(candidate,signal,()=>assert.fail('oversize progress')),{code:'EINTEGRITY'})
  headers={}
  chunks.push(new Uint8Array(24*1024*1024))
  const received=[]
  await assert.rejects(source.bytes(candidate,signal,size=>received.push(size)),{code:'EINTEGRITY'})
  assert.deepEqual(received,[2,5],'never report a chunk over the transfer limit')
  location='https://example.invalid/untrusted'
  requests.length=0
  await assert.rejects(source.bytes(candidate,signal,()=>assert.fail('unexpected progress')),{code:'EINTEGRITY'})
  assert.deepEqual(requests,['github.com'])
})

test('download events are bounded, silent and cleared before verification, on failure and on cancel',async t=>{
  const {source,install}=await setup(t)
  const states=[],records=[]
  const controller=new Updater(optedIn,stable,source,install,{record:event=>records.push(event)},
    (state,alert)=>{assert.equal(alert,false);states.push(state)},true)
  const build={...stable,version:'0.1.1'}
  source.latest=async()=>build
  t.mock.timers.enable({apis:['setTimeout']})
  const transfers=[]
  source.bytes=(_,signal,report)=>new Promise((resolve,reject)=>transfers.push({signal,report,resolve,reject}))
  await controller.check()
  const canceled=controller.download()
  const first=transfers[0]
  for (let n=1;n<=10000;n++) first.report(n,20000)
  assert.deepEqual(states.filter(s=>s.progress).map(s=>s.progress),[{received:1,total:20000}])
  t.mock.timers.tick(200)
  assert.deepEqual(controller.state.progress,{received:10000,total:20000},'show the last chunk even if the stream stalls')
  const count=states.length
  t.mock.timers.tick(10000)
  assert.equal(states.length,count,'a stalled download does not keep notifying')
  first.report(12000,20000)
  const cancel=controller.cancelDownload()
  assert.ok(first.signal.aborted)
  assert.equal(controller.state.progress,undefined)
  first.resolve(bundle(build))
  await cancel
  assert.equal((await canceled).phase,'available')
  const failed=controller.download()
  const second=transfers[1]
  second.report(123)
  t.mock.timers.tick(200)
  first.report(18000,20000)
  assert.equal(controller.state.progress.received,123)
  assert.equal(controller.state.progress.total,undefined)
  second.report(456)
  second.reject(Error('offline'))
  assert.equal((await failed).phase,'error')
  assert.equal(controller.state.progress,undefined)
  const error=controller.state
  t.mock.timers.tick(200)
  assert.equal(controller.state,error)
  await controller.check()
  const successful=controller.download()
  const bytes=bundle(build)
  transfers[2].report(64,bytes.length)
  transfers[2].report(128,bytes.length)
  transfers[2].report(bytes.length,bytes.length)
  assert.equal(controller.state.progress.received,bytes.length)
  transfers[2].resolve(bytes)
  assert.equal((await successful).phase,'ready')
  const ready=controller.state
  t.mock.timers.tick(200)
  assert.equal(controller.state,ready)
  assert.ok(states.some(s=>s.verifying))
  assert.ok(states.every(s=>!s.progress || (s.phase==='installing' && !s.verifying)))
  assert.deepEqual(records,['checking','available','updateError','checking','available','staged'])
  assert.equal(install.pending,undefined)
})

test('scheduled downloads require separate permission and withdrawal cancels only background work',async t=>{
  const {controller,source,install,alerts}=await setup(t)
  const build={...stable,version:'0.1.1'}
  const prefs={...optedIn,notifyUpdates:false}
  const downloads=[]
  source.latest=async()=>build
  source.bytes=(_,signal,report)=>new Promise(resolve=>downloads.push({resolve,signal,report}))
  await controller.configure(prefs)
  await controller.check(true)
  assert.equal(controller.state.phase,'available')
  assert.equal(downloads.length,0)
  await controller.configure({...prefs,autoDownload:true})
  await controller.check(true)
  assert.equal(downloads.length,1)
  assert.equal(controller.state.phase,'installing')
  downloads[0].report(64,512)
  assert.deepEqual(controller.state.progress,{received:64,total:512})
  assert.deepEqual(alerts,[])
  await controller.configure(prefs)
  assert.equal(downloads[0].signal.aborted,true)
  downloads[0].report(500,512)
  assert.equal(controller.state.progress,undefined)
  downloads[0].resolve(bundle(build))
  await controller.flush()
  assert.equal(install.downloaded,undefined)
  assert.equal(controller.state.phase,'available')
  const manual=controller.download()
  downloads[1].report(128,512)
  await controller.configure({...prefs,autoCheck:false})
  assert.equal(downloads[1].signal.aborted,false)
  assert.deepEqual(controller.state.progress,{received:128,total:512})
  downloads[1].resolve(bundle(build))
  assert.equal((await manual).phase,'ready')
  assert.equal(controller.state.progress,undefined)
})

test('restart cannot activate a replacement for the release the user reviewed',async t=>{
  const {controller,source,install}=await setup(t)
  let build={...stable,version:'0.1.1'}
  source.latest=async()=>build
  source.bytes=async()=>bundle(build)
  await controller.check()
  await controller.download()
  const first=controller.state.candidate
  build={...stable,version:'0.1.2'}
  await controller.check()
  await controller.download()
  assert.equal(install.downloaded.version,'0.1.2')
  for (const invalid of [first,undefined,null,{},'stable',{...build,channel:'nightly'}]) {
    await assert.rejects(controller.prepareRestart(invalid),/changed/i)
    assert.equal(install.pending,undefined)
    assert.equal(controller.state.phase,'ready')
  }
  await controller.prepareRestart(build)
  assert.equal(install.pending.version,'0.1.2')
})

test('Later survives a normal relaunch, re-verifies the download and activates only on explicit restart',async t=>{
  const {controller,dir,install,source,installation}=await setup(t)
  const build={...stable,version:'0.1.1'}
  source.latest=async()=>({...build,notes:'A test release'})
  source.bytes=async()=>bundle(build)
  await controller.check()
  await controller.download()
  assert.equal(install.pending,undefined)
  const restored=await installation()
  assert.equal(await restored.activate('stable'),undefined)
  const next=new Updater(optedIn,stable,source,restored,{record(){}},()=>{},true)
  assert.equal(next.state.phase,'ready')
  assert.equal(next.state.notes,'A test release')
  const file=join(dir,restored.downloaded.hash+'.blupdate')
  const bytes=await readFile(file)
  await writeFile(file,'damaged')
  await assert.rejects(next.prepareRestart(build),/verified/)
  assert.equal(restored.pending,undefined)
  assert.equal(next.state.phase,'error')
  await writeFile(file,bytes)
  await next.check()
  await next.download()
  await next.prepareRestart(build)
  const trial=await (await installation()).activate('stable')
  assert.deepEqual(trial.build,build)
  await trial.confirm()
  assert.deepEqual((await (await installation()).activate('stable')).build,build)
})

test('signed releases with incompatible data formats never become ready',async t=>{
  const {controller,source,install}=await setup(t)
  const name='Benchline-'+nightly.version+'-linux-x64.rpm'
  source.latest=async()=>({...nightly,installers:[name]})
  source.bytes=async()=>bundle(nightly,{workspaceFormat:2})
  await controller.configure({...optedIn,channel:'nightly'})
  await controller.check()
  const result=await controller.download()
  assert.equal(result.phase,'error')
  assert.match(result.error,/workspace.*compatible|compatible.*workspace/i)
  assert.deepEqual(result.installers,[])
  assert.throws(()=>controller.installer(name))
  assert.equal(install.pending,undefined)
  assert.equal(install.downloaded,undefined)
})

test('local release discovery ignores directories that look like installers or updates',async t=>{
  const {source,dir}=await setup(t)
  await mkdir(join(dir,assetName(stable.version,target)))
  await mkdir(join(dir,'Benchline-'+stable.version+'-linux-x64.rpm'))
  assert.equal(await source.latest('stable',new AbortController().signal),undefined)
})

test('a damaged pending image falls back to the last confirmed update and reports the failure',async t=>{
  const {dir,install,installation}=await setup(t)
  await install.stage(bundle(nightly),nightly)
  await install.requestRestart('nightly')
  await (await install.activate('nightly')).confirm()
  await install.stage(bundle(stable),stable)
  await install.requestRestart('stable')
  await writeFile(join(dir,install.pending.hash+'.blupdate'),'broken after restart was requested')
  const next=await installation()
  const previous=await next.activate('stable')
  assert.deepEqual(previous.build,nightly)
  assert.match(previous.warning,/previous build/)
  assert.equal(next.pending,undefined)
  await previous.confirm()
  assert.deepEqual((await (await installation()).activate('stable')).build,nightly)
})

test('release notes and native installer choices stay bound to the latest matching tag',async()=>{
  const {installerNames,installerUrl}=require('../dist/desktop/releases')
  const linux=installerNames(stable.version,target)
  assert.deepEqual(linux,['Benchline-0.1.0-linux-x64.deb','Benchline-0.1.0-linux-x64.rpm'])
  const windows={...target,platform:'win32'}
  const [exe]=installerNames(nightly.version,windows)
  assert.equal(exe,'Benchline-'+nightly.version+'-windows-x64-setup.exe')
  const release=row(stable,{body:'## What’s New\n\nBetter reports.\n\n### Install Benchline\n[Other](https://example.org)'})
  release.assets.push({name:linux[1],browser_download_url:'https://example.org/untrusted'},{name:exe})
  const candidate=chooseRelease([release],'stable',target)
  assert.equal(candidate.notes,'Better reports.')
  assert.deepEqual(candidate.installers,[linux[1]])
  assert.equal(installerUrl(candidate,linux[1],target),'https://github.com/'+repository+'/releases/download/v0.1.0/'+linux[1])
  for (const bad of [linux[0],exe,'../a','https://example.org']) assert.throws(()=>installerUrl(candidate,bad,target))
  const newer={...stable,version:'0.2.0'}
  const only=chooseRelease([release,row(newer,{assets:installerNames(newer.version,target).map(name=>({name}))})],'stable',target)
  assert.equal(only.version,newer.version)
  assert.equal(only.installerOnly,true)
})
