import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import { exercise } from './app-driver.mjs'

export async function verifyFailedStart() {
  // A packaged binary always loads the installed entry point.
  if (process.env.BENCHLINE_EXECUTABLE) return
  const data=await mkdtemp(join(tmpdir(),'benchline-start-'))
  const args=process.platform==='linux' && !process.env.USE_DISPLAY ?
    ['--ozone-platform=headless','--disable-gpu','--disable-dev-shm-usage'] : []
  const env={...process.env,BENCHLINE_DATA_DIR:data}
  delete env.ELECTRON_RUN_AS_NODE
  try {
    const app=await electron.launch({args:[...args,resolve('tests/failed-start.cjs')],env,timeout:20000})
    try {
      assert.equal(await app.evaluate(()=>globalThis.checkStartup()),'closed')
    } finally { await app.close() }
  } finally { await rm(data,{recursive:true,force:true,maxRetries:2}) }
}

export async function verifyQuitAfterFlush() {
  await exercise(async ({app})=>{
    // Prevent the resumed quit so we can see that it still owns the last window.
    const state=await app.evaluate(({app,BrowserWindow})=>new Promise(resolve=>{
      const win=BrowserWindow.getAllWindows()[0]
      let attempts=0
      const timer=setTimeout(()=>finish(false),5000)
      const before=event=>{
        if (++attempts===2) {
          event.preventDefault()
          finish(true)
        }
      }
      function finish(resumed) {
        clearTimeout(timer)
        app.off('before-quit',before)
        resolve({resumed,open:!win.isDestroyed(),attempts})
      }
      app.on('before-quit',before)
      app.quit()
    }))
    assert.deepEqual(state,{resumed:true,open:true,attempts:2})
  },{isolatedReleases:true})
}

export async function verifyWindowRecovery() {
  await exercise(async ctx=>{
    const {app,page,session,click,field,dialog}=ctx
    const before=await session()
    await app.evaluate(({app})=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
      const {Storage}=load('./dist/desktop/storage.js')
      load('node:test').mock.method(Storage.prototype,'create',async()=>{
        throw Object.assign(Error(),{code:'ENOSPC'})
      },{times:1})
    })
    await click('Task options')
    await page.getByRole('menuitem',{name:'Run with label'}).click()
    const label='Testing a retry'
    await field('Run label').fill(label)
    await click('Run benchmark',dialog())
    await page.getByText(/Storage is full/).waitFor()
    assert.equal(await field('Run label').inputValue(),label)
    assert.deepEqual((await session()).history,before.history)
    await field('Run label').press('Enter')
    await dialog().waitFor({state:'hidden'})
    // Check that the retry advances through every round. The example starts
    // 88 separate runtimes and its total duration depends on the host.
    const task=before.workspace.tasks.find(t=>t.id===before.workspace.current)
    const count=task.processes.filter(p=>p.selected).length
    const total=count*(task.options.warmups+task.options.iterations)
    const progress=page.getByRole('progressbar',{name:'Benchmark progress'})
    assert.equal(await progress.getAttribute('max'),String(total))
    for (let expected=count;expected<total;expected+=count) {
      await page.waitForFunction(expected=>{
        const bar=document.querySelector('.progress-box progress')
        return !bar || bar.value>=expected
      },expected,{polling:100})
    }
    await page.locator('.progress-box').waitFor({state:'hidden',timeout:30000})
    const after=await session()
    assert.equal(after.history.length,before.history.length+1)
    assert.equal(after.history[0].label,label)
    assert.equal(after.history[0].state,'completed')
    assert.equal(after.history[0].total,total)
    assert.equal(after.history[0].completed,total)
    assert.equal(after.history[0].failed,0)
    // The maximize event may have fired before the title bar subscribes.
    await app.evaluate(({app,BrowserWindow},maximized)=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
      load('node:test').mock.method(BrowserWindow.getAllWindows()[0],'isMaximized',()=>maximized,{times:1})
    },!after.maximized)
    const refreshed=await page.evaluate(()=>new Promise(resolve=>{
      const timeout=setTimeout(()=>{off();resolve(null)},3000)
      const off=window.benchline.onMaximized(value=>{clearTimeout(timeout);off();resolve(value)})
    }))
    assert.equal(refreshed,!after.maximized)
    console.log('Kept the run label after a failed start and recorded exactly one benchmark on retry')
  },{isolatedReleases:true})
}

export async function verifyRendererRecovery() {
  await exercise(async ctx=>{
    const {app,session,click,field}=ctx
    const before=await session()
    await click('Configure')
    await field('Task name').fill('Recovered after a renderer crash')
    const {draft}=await session()
    assert.equal(draft.task.name,'Recovered after a renderer crash')
    const actions=await app.evaluate(async({BrowserWindow,dialog})=>{
      const contents=BrowserWindow.getAllWindows()[0].webContents
      let choices
      dialog.showMessageBox=async(_window,options)=>{
        choices=options.buttons
        return {response:0}
      }
      return new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('No reload after renderer failure')),10000)
        contents.once('did-finish-load',()=>{clearTimeout(timeout);resolve(choices)})
        contents.forcefullyCrashRenderer()
      })
    })
    assert.deepEqual(actions,['Reload workspace','Close Benchline'])
    // Playwright's original Page remains crashed. Inspect the fresh renderer in the same window.
    const {label,recovered,after}=await app.evaluate(({BrowserWindow})=>{
      async function inspect() {
        for (let i=0;i<200;i++) {
          const input=document.querySelector('input[aria-label="Task name"]')
          if (input) return {label:input.value,recovered:document.body.innerText.includes('Recovered unsaved changes'),
            after:await window.benchline.load()}
          await new Promise(resolve=>setTimeout(resolve,25))
        }
        throw Error('The recovered task editor did not open')
      }
      return BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('('+inspect.toString()+')()')
    })
    assert.equal(recovered,true)
    assert.equal(label,draft.task.name)
    assert.deepEqual(after.draft,draft)
    assert.deepEqual(after.workspace,before.workspace)
    assert.deepEqual(after.history,before.history)
    console.log('Reloaded a crashed renderer and recovered the draft without overwriting the saved task')
  },{isolatedReleases:true})
}

export async function verifyKeepRunningAfterCrash() {
  await exercise(async ({app,page,session})=>{
    const {workspace:{tasks:[task]}}=await session()
    task.processes=[{...task.processes[0],command:'{{node}}',args:['-e','setTimeout(()=>{},30000)']}]
    await page.evaluate(task=>window.benchline.start(task,'Crash test'),task)
    await page.locator('.progress-box').waitFor()
    const id=(await session()).live.id
    const result=await app.evaluate(async ({BrowserWindow,dialog})=>{
      const contents=BrowserWindow.getAllWindows()[0].webContents
      const choices=[]
      dialog.showMessageBox=async(_window,options)=>{choices.push(options.buttons[1]);return {response:1}}
      dialog.showMessageBoxSync=(_window,options)=>{choices.push(options.buttons[0]);return 0}
      const reload=new Promise(resolve=>contents.once('did-finish-load',()=>resolve(true)))
      // The draft test forces a crash. Exercise abrupt renderer loss too, without
      // including time spent in the Linux system core dump handler in the reload.
      if (process.platform==='linux') {
        const pid=contents.getOSProcessId()
        if (!Number.isInteger(pid) || pid<=1 || pid===process.pid) throw Error('No isolated renderer.')
        process.kill(pid,'SIGKILL')
      } else contents.forcefullyCrashRenderer()
      if (!await Promise.race([reload,new Promise(resolve=>setTimeout(()=>resolve(false),6000))])) {
        dialog.showMessageBoxSync=()=>1
        return 'no reload'
      }
      const liveId=await contents.executeJavaScript('('+async function(){
        const {live}=await window.benchline.load()
        await window.benchline.stop()
        return live?.id
      }+')()')
      return {choices,liveId}
    })
    assert.deepEqual(result,{choices:['Close Benchline','Keep running'],liveId:id})
  },{isolatedReleases:true})
}

export async function verifyStopDuringReload() {
  await exercise(async ({app,page,session,click})=>{
    const {workspace:{tasks:[task]}}=await session()
    task.processes=[{...task.processes[0],command:'{{node}}',args:['-e','setTimeout(()=>{},30000)']}]
    await page.evaluate(task=>window.benchline.start(task,'Stopped during reload'),task)
    await page.locator('.progress-box').waitFor()
    // Finish after history was read, but before the new renderer has a session.
    await app.evaluate(({app,BrowserWindow})=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
      const {Storage}=load('./dist/desktop/storage.js')
      const {draft,finish}=Storage.prototype
      const {mock}=load('node:test')
      const stopped=new Promise(resolve=>{
        mock.method(Storage.prototype,'finish',async function(run){
          await finish.call(this,run)
          setImmediate(resolve)
        },{times:1})
      })
      mock.method(Storage.prototype,'draft',async function(workspace){
        await BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('window.benchline.stop()')
        await stopped
        return draft.call(this,workspace)
      },{times:1})
    })
    await page.reload()
    await click('Run history',page.locator('aside'))
    const rows=page.locator('.history-table tbody tr')
    await rows.first().waitFor()
    assert.equal(await rows.filter({hasText:'Stopped during reload'}).count(),1)
    assert.equal(await page.locator('.progress-box').count(),0)
  },{isolatedReleases:true})
}
