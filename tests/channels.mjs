import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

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
  await check('Automatic update checks').click()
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
    await button('Install update').waitFor({timeout:25000})
    await button('Check again').waitFor()
    await ctx.page.getByText(/Switch to .+ pending/).waitFor()
    await capture('channel-'+channel+(hosted?'-github':''))
    const message=await dialog().locator('.release-card [role="status"]').innerText()
    assert.deepEqual((await session()).workspace.prefs,current.workspace.prefs)
    // Install can commit a preview directly. Also exercise saving before installing.
    const saveFirst=channel==='stable'
    const [state]=await Promise.all([
      ctx.waitForPhase(['available']),
      saveFirst ? click('Save changes',dialog()) : click('Install update')
    ])
    if (saveFirst) {
      await dialog().waitFor({state:'hidden'})
      assert.equal((await session()).updates.phase,'available')
      await click('Settings')
      await click('Updates')
      await dialog().getByText(message,{exact:true}).waitFor()
      await click('Install update')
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
    await button('Restart now').waitFor()
    await click('Save changes',dialog())
    await dialog().waitFor({state:'hidden'})
    await launch()
    const restarted=await session()
    assert.deepEqual(restarted.updates.running,state.candidate,restarted.warning)
    assert.equal(restarted.machine.version,state.candidate.version)
    assert.deepEqual(restarted.workspace.tasks,first.workspace.tasks)
    assert.deepEqual(restarted.history,first.history)
    assert.equal(restarted.workspace.prefs.channel,channel)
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
    const pointer=JSON.parse(await readFile(join(folder,'installed.json'),'utf8'))
    await writeFile(join(folder,pointer.active.hash+'.blupdate'),'broken')
    await launch()
    const fallback=await session()
    assert.match(fallback.warning,/bundled app/)
    assert.deepEqual(fallback.updates.running,first.updates.running)
    assert.equal(fallback.history[0].id,result.id)
    console.log('Corrupt installed update fell back to the bundled build, preserving the benchmark')
  }
},{hosted})
