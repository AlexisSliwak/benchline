import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'
import { verifyInstalledUpdates } from './installed-updates.mjs'

const hosted=process.argv.includes('--hosted')
const initialNightly=process.argv.includes('--nightly')
const {version}=JSON.parse(await readFile('package.json','utf8'))
const nightlyVersion=/^0\.\d+\.\d+-nightly\.\d+(?:\.\d+)?$/
if (!process.env.BENCHLINE_EXECUTABLE) throw Error('Point BENCHLINE_EXECUTABLE at the installed Benchline executable.')

await exercise(async ctx=>{
  const {session,click,field,button,dialog,check,launch,capture}=ctx
  const first=await session()
  assert.equal(first.updates.packaged,true)
  assert.equal(first.updates.source,hosted?'github':'folder')
  assert.equal(first.updates.running.channel,initialNightly?'nightly':'stable')
  assert.equal(first.updates.selected,'stable')
  assert.equal(first.machine.version,first.updates.running.version)
  if (initialNightly) assert.match(first.machine.version,nightlyVersion)
  else assert.equal(first.machine.version,version)
  await click('Settings')
  await click('Updates')
  assert.equal(await ctx.page.locator('.version-line strong').innerText(),
    'Running '+(initialNightly?'Nightly':'Stable')+' '+first.machine.version)
  assert.equal(first.workspace.prefs.updateChoice,true)
  assert.equal(await check('Automatic update checks').getAttribute('aria-checked'),'false')
  assert.equal(await check('Automatic downloads').getAttribute('aria-checked'),'false')
  await check('Update notifications').click()
  if (initialNightly) await field('Release channel').selectOption('nightly')
  else await click('Check for updates')
  await dialog().getByText('You’re up to date',{exact:true}).waitFor({timeout:25000})
  await click('Save changes',dialog())
  await dialog().waitFor({state:'hidden'})
  const initial=(await session()).updates
  assert.equal(initial.phase,'current',initial.error)
  assert.equal(initial.selected,initial.running.channel)
  async function switchTo(channel) {
    const current=await session()
    assert.equal(current.workspace.prefs.autoCheck,false)
    assert.equal(current.workspace.prefs.notifyUpdates,false)
    await click('Settings')
    await click('Updates')
    assert.notEqual(current.updates.selected,channel)
    await field('Release channel').selectOption(channel)
    await button('Download update').waitFor({timeout:25000})
    await button('Check again').waitFor()
    await ctx.page.getByText(/Switch to .+ pending/).waitFor()
    await capture('channel-'+channel+(hosted?'-github':''))
    const message=await dialog().locator('.release-card [role="status"]').innerText()
    assert.deepEqual((await session()).workspace.prefs,current.workspace.prefs)
    // Install can commit a preview directly. Also exercise saving before installing.
    const saveFirst=channel==='stable'
    const [state]=await Promise.all([
      ctx.waitForPhase(['available']),
      saveFirst ? click('Save changes',dialog()) : click('Download update')
    ])
    if (saveFirst) {
      await dialog().waitFor({state:'hidden'})
      assert.equal((await session()).updates.phase,'available')
      await click('Settings')
      await click('Updates')
      await dialog().getByText(message,{exact:true}).waitFor()
      await click('Download update')
    }
    assert.equal(state.phase,'available',state.error)
    assert.equal(state.candidate.channel,channel)
    if (channel==='nightly') assert.match(state.candidate.version,nightlyVersion)
    else assert.equal(state.candidate.version,version)
    assert.equal(state.selected,channel)
    assert.deepEqual(state.running,current.updates.running)
    assert.equal(message,(channel==='nightly'?'Nightly':'Stable')+' '+state.candidate.version+' is available')
    await ctx.waitForPhase(['ready','error'])
    const staged=await session()
    assert.equal(staged.updates.phase,'ready',staged.updates.error)
    assert.deepEqual(staged.updates.running,state.running)
    await button('Update and Restart').waitFor()
    await click('Later')
    await dialog().waitFor({state:'hidden'})
    // An ordinary launch after Later must keep using the old build, including offline.
    await launch()
    const postponed=await session()
    assert.deepEqual(postponed.updates.running,current.updates.running)
    assert.deepEqual(postponed.updates.candidate,state.candidate)
    assert.equal(postponed.updates.phase,'ready')
    assert.deepEqual(postponed.workspace,staged.workspace)
    await click('Settings')
    await click('Updates')
    await button('Update and Restart').waitFor()
    await capture('channel-ready-'+channel)
    const unfinished={type:'task',fresh:false,task:{...postponed.workspace.tasks[0],name:'Unfinished channel edit'}}
    if (!hosted) await ctx.page.evaluate(draft=>window.benchline.saveDraft(draft),unfinished)
    // Playwright owns the next process. Intercept only Electron's final relaunch and quit calls.
    await ctx.app.evaluate(({app})=>{
      const original=app.quit
      app.relaunch=()=>{globalThis.requestedRestart=true}
      app.quit=()=>{app.quit=original;globalThis.requestedQuit=true}
    })
    if (!hosted && channel==='nightly') {
      const file=join(ctx.data,'workspace','workspace.json')
      const original=await readFile(file,'utf8')
      const future=JSON.stringify({...postponed.workspace,format:999})
      await writeFile(file,future)
      await click('Update and Restart')
      await dialog().getByText(/workspace needs a compatible version/).waitFor()
      assert.equal(await readFile(file,'utf8'),future)
      assert.equal(await ctx.app.evaluate(()=>!!globalThis.requestedRestart),false)
      await writeFile(file,original)
    }
    await click('Update and Restart')
    await ctx.app.evaluate(async()=>{
      for (let i=0;i<300 && !globalThis.requestedQuit;i++) await new Promise(resolve=>setTimeout(resolve,25))
      if (!globalThis.requestedRestart || !globalThis.requestedQuit) throw Error('Missing restart request')
    })
    await launch()
    const restarted=await session()
    assert.deepEqual(restarted.updates.running,state.candidate,restarted.warning)
    assert.equal(restarted.machine.version,state.candidate.version)
    assert.deepEqual(restarted.workspace.tasks,first.workspace.tasks)
    assert.deepEqual(restarted.history,first.history)
    assert.equal(restarted.workspace.prefs.channel,channel)
    if (!hosted) {
      assert.deepEqual(restarted.draft,unfinished)
      await dialog().getByText('Recovered unsaved changes').waitFor()
      assert.equal(await field('Task name').inputValue(),unfinished.task.name)
      await click('Cancel',dialog())
      await click('Discard changes')
      await dialog().waitFor({state:'hidden'})
    }
    const selected=await ctx.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.getURL())
    assert.match(selected,/image-/)
    if (!hosted && channel==='nightly') {
      // A second launch verifies the confirmed build with no pending update.
      await launch()
      const confirmed=await session()
      assert.deepEqual(confirmed.updates.running,state.candidate,confirmed.warning)
      assert.deepEqual(confirmed.workspace,restarted.workspace)
    }
    console.log(process.platform,hosted?'GitHub':'Local',state.running.channel,'→',channel,state.candidate.version,'activated and confirmed')
  }
  if (!initialNightly) await switchTo('nightly')
  await switchTo('stable')
  await click('Settings')
  await click('Updates')
  await click('GitHub Releases')
  assert.deepEqual(await ctx.app.evaluate(()=>globalThis.testLinks),['https://github.com/AlexisSliwak/benchline/releases'])
  await click('Cancel',dialog())
  // The running update must still locate the probe, built-in programs and ICU data.
  const task=(await session()).workspace.tasks[0]
  task.options={...task.options,warmups:0,iterations:1}
  task.processes=task.processes.slice(0,1)
  const result=await ctx.execute(task,'Updated build')
  assert.equal(result.completed,1)
  assert.equal(result.failed,0)
  const run=await ctx.page.evaluate(id=>window.benchline.getRun(id),result.id)
  assert.equal(run.machine.version,version)
  assert.ok(run.samples[0].rss>0)
  if (!hosted) {
    await ctx.close()
    const folder=join(ctx.data,'releases')
    const file=join(folder,'installed.json')
    const pointer=JSON.parse(await readFile(file,'utf8'))
    await writeFile(file,JSON.stringify({...pointer,pending:{...pointer.active,hash:'0'.repeat(64)}}))
    await launch()
    const previous=await session()
    assert.match(previous.warning,/previous build/)
    assert.equal(previous.machine.version,version)
    assert.equal(previous.history[0].id,result.id)
    assert.equal(JSON.parse(await readFile(file,'utf8')).pending,undefined)
    await ctx.close()
    await writeFile(join(folder,pointer.active.hash+'.blupdate'),'broken')
    await launch()
    const fallback=await session()
    assert.match(fallback.warning,/bundled app/)
    assert.deepEqual(fallback.updates.running,first.updates.running)
    assert.equal(fallback.history[0].id,result.id)
    console.log('Corrupt installed update fell back to the bundled build, preserving the benchmark')
  }
},{hosted})

if (!initialNightly && !hosted) await verifyInstalledUpdates()
