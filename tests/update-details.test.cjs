const test=require('node:test')
const assert=require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile }=require('node:fs/promises')
const { tmpdir }=require('node:os')
const { join }=require('node:path')
const { Releases, assetName, installerNames, chooseRelease }=require('../dist/desktop/releases')
const { Updater }=require('../dist/desktop/updates')
const { defaultPreferences }=require('../dist/shared/preferences')

const target={platform:'linux',arch:'x64',engine:'45.8.2'}
const stable={channel:'stable',version:'0.10.0'}
const nightly={channel:'nightly',version:'0.10.0-nightly.1'}
const row=(version,assets)=>({tag_name:'v'+version,draft:false,prerelease:false,assets})
const updater=(source,running=stable,install={})=>new Updater(defaultPreferences(),running,source,install,{record(){}},()=>{},true)

test('one release request supplies sizes for the selected build and platform only',async t=>{
  const version='0.11.0'
  const name=assetName(version,target)
  const [deb,rpm]=installerNames(version,target)
  const rows=[row(stable.version,[{name:assetName(stable.version,target),size:123}]),
    row(version,[{name:rpm,size:4096},{name:'unrelated',size:64},{name,size:1024},
      {name:deb,size:2048},{name:assetName(version,{...target,platform:'win32'}),size:8192}])]
  const requests=[]
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(url.hostname)
    return new Response(JSON.stringify(rows))
  })
  const controller=updater(new Releases(target))
  const offered=await controller.check()
  assert.equal(offered.phase,'available')
  assert.deepEqual(offered.candidate,{channel:'stable',version})
  assert.equal(offered.downloadBytes,1024)
  assert.deepEqual(offered.installerBytes,{[deb]:2048,[rpm]:4096})
  assert.deepEqual(requests,['api.github.com'])
  rows.pop()
  const current=await controller.check()
  assert.equal(current.phase,'current')
  assert.equal(current.downloadBytes,undefined)
  assert.equal(current.installerBytes,undefined)
})

test('invalid or missing sizes never hide a release, label another file or change download limits',()=>{
  const windows={...target,platform:'win32'}
  const version=stable.version
  const name=assetName(version,windows)
  const [exe]=installerNames(version,windows)
  const select=assets=>chooseRelease([row(version,assets)],'stable',windows)
  for (const size of [undefined,null,false,'123',{},0,-1,1.1,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) {
    const result=select([{name,size},{name:exe,size}])
    assert.equal(result.installerOnly,false)
    assert.deepEqual(result.installers,[exe])
    assert.equal(result.downloadBytes,undefined)
    assert.equal(result.installerBytes,undefined)
  }
  const limit=24*1024*1024
  assert.equal(select([{name,size:limit}]).downloadBytes,limit)
  assert.equal(select([{name,size:limit+1}]).downloadBytes,undefined)
  const manual=select([{name:exe,size:limit+1}])
  assert.equal(manual.installerOnly,true)
  assert.equal(manual.downloadBytes,undefined)
  assert.deepEqual(manual.installerBytes,{[exe]:limit+1})
})

test('local preview compares channel versions, reuses matching file sizes and clears them on a switch',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'benchline-details-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const source=new Releases(target,dir)
  const [deb,rpm]=installerNames(nightly.version,target)
  await writeFile(join(dir,assetName(nightly.version,target)),Buffer.alloc(4096))
  await writeFile(join(dir,deb),Buffer.alloc(123))
  await mkdir(join(dir,rpm))
  const controller=updater(source)
  const preview=await controller.previewChannel('nightly')
  assert.equal(preview.downgrade,true,'a prerelease sorts before the final version')
  assert.equal(preview.downloadBytes,4096)
  assert.deepEqual(preview.installerBytes,{[deb]:123})
  assert.equal(controller.state.phase,'idle')
  await controller.configure({...defaultPreferences(),channel:'nightly'})
  assert.deepEqual(controller.state,preview)
  await controller.configure(defaultPreferences())
  assert.equal(controller.state.downloadBytes,undefined)
  assert.equal(controller.state.installerBytes,undefined)
  assert.equal(controller.state.downgrade,undefined)
  await writeFile(join(dir,assetName(stable.version,target)),Buffer.alloc(2048))
  const newer=await updater(source,nightly).check()
  assert.equal(newer.phase,'available')
  assert.equal(newer.downgrade,false)
})

test('manual cancellation preserves the offer for retry and stays distinct from a background pause',async()=>{
  const source=new Releases(target)
  source.latest=async()=>({...stable,version:'0.11.0',downloadBytes:2048})
  source.bytes=(_,signal,report)=>new Promise((_,reject)=>{
    report(128)
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
  })
  const controller=updater(source)
  await controller.configure({...defaultPreferences(),updateChoice:true,autoCheck:true,autoDownload:true})
  await controller.check(true)
  assert.deepEqual(controller.state.progress,{received:128,total:undefined},'size hints cannot supply a transfer total')
  await controller.pauseAutomaticDownload()
  assert.ok(!controller.state.downloadCanceled)
  const manual=controller.download()
  await controller.cancelDownload()
  const canceled=await manual
  assert.equal(canceled.phase,'available')
  assert.equal(canceled.downloadCanceled,true)
  assert.equal(canceled.downloadBytes,2048)
  source.bytes=async()=>{throw Error('offline')}
  const retry=controller.download()
  assert.ok(!controller.state.downloadCanceled)
  assert.equal((await retry).phase,'error')
  assert.ok(!controller.state.downloadCanceled)
})

test('an offline refresh of a postponed channel switch keeps the downgrade warning and saved release',async()=>{
  const source=new Releases(target)
  source.latest=async()=>{throw Error('offline')}
  const controller=updater(source,{channel:'nightly',version:'0.11.0-nightly.1'},{target,downloaded:stable})
  assert.equal(controller.state.downgrade,true)
  const refreshed=await controller.check()
  assert.equal(refreshed.phase,'ready')
  assert.deepEqual(refreshed.candidate,stable)
  assert.equal(refreshed.downgrade,true)
  assert.match(refreshed.error,/connection/)
  assert.doesNotMatch(refreshed.error,/download the app/i)
})

test('an unavailable local release folder is distinct from a missing saved download',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'benchline-missing-feed-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const folder=join(dir,'disconnected')
  const controller=updater(new Releases(target,folder),nightly,{target,downloaded:stable})
  const failed=await controller.check()
  assert.equal(failed.phase,'ready')
  assert.match(failed.error,/local release folder/i)
  assert.doesNotMatch(failed.error,/downloaded release is missing|disconnected/i)
  await mkdir(folder)
  await writeFile(join(folder,assetName(stable.version,target)),Buffer.alloc(2048))
  const recovered=await controller.check()
  assert.equal(recovered.phase,'ready')
  assert.equal(recovered.error,undefined)
})
