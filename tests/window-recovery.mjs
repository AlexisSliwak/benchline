import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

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
    await page.locator('.progress-box').waitFor({state:'hidden',timeout:30000})
    const after=await session()
    assert.equal(after.history.length,before.history.length+1)
    assert.equal(after.history[0].label,label)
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
