import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'

export async function exercise(test, {hosted=false,isolatedReleases=false,consent='No thanks'}={}) {
  const data=await mkdtemp(join(tmpdir(),'benchline isolated '))
  const folder=resolve('test-results',process.platform)
  await mkdir(folder,{recursive:true})
  const errors=[]
  let app,page
  const session=()=>page.evaluate(()=>window.benchline.load())
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const click=async(name,scope)=>button(name,scope).click()
  const field=name=>page.getByLabel(name,{exact:true})
  const check=name=>page.getByRole('switch',{name,exact:true})
  const dialog=()=>page.getByRole('dialog').last()
  const capture=async name=>{
    await page.mouse.move(1,1)
    await page.waitForTimeout(200)
    await page.screenshot({path:join(folder,name+'.png')})
  }
  const pick=async file=>app.evaluate(({dialog},file)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})
    dialog.showSaveDialog=async()=>({canceled:false,filePath:file})
  },file)
  async function close() {
    if (!app) return
    if (!page.isClosed()) {
      await page.evaluate(()=>window.benchline?.stop()).catch(()=>{})
      await page.locator('.progress-box').waitFor({state:'hidden',timeout:3000}).catch(async()=>app.evaluate(({app})=>app.exit(1)))
    }
    await app.close()
    page=app=undefined
  }
  async function crash() {
    // Bypass the close handler and its normal store flush, in this disposable profile only.
    const exited=app.waitForEvent('close',{timeout:10000})
    await app.evaluate(({app})=>{setImmediate(()=>app.exit(1))})
    await exited
    page=app=undefined
  }
  async function launch() {
    await close()
    const args=process.platform==='linux' && !process.env.USE_DISPLAY?['--ozone-platform=headless','--disable-gpu','--disable-dev-shm-usage']:[]
    const executablePath=process.env.BENCHLINE_EXECUTABLE
    if (!executablePath) args.push(resolve('.'))
    const env={...process.env,BENCHLINE_DATA_DIR:data}
    delete env.ELECTRON_RUN_AS_NODE
    if (hosted) delete env.BENCHLINE_RELEASE_DIR
    else if (isolatedReleases) env.BENCHLINE_RELEASE_DIR=data
    else env.BENCHLINE_RELEASE_DIR=process.env.BENCHLINE_RELEASE_DIR || resolve('release')
    app=await electron.launch({executablePath,args,env,timeout:25000})
    page=await app.firstWindow({timeout:16000})
    page.setDefaultTimeout(8000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',msg=>{if(msg.type()==='error') errors.push(msg.text().slice(0,300))})
    // Never dispatch an issue or a test link to a real browser.
    await app.evaluate(({shell,dialog})=>{
      globalThis.testLinks=[]
      shell.openExternal=async link=>{ globalThis.testLinks.push(link) }
      dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]})
      dialog.showSaveDialog=async()=>({canceled:true})
    })
    await page.locator('h1').waitFor()
    if (consent && await button(consent).isVisible()) {
      await click(consent)
      await button(consent).waitFor({state:'hidden'})
    }
    return page
  }
  const waitForPhase=async phases=>{
    return page.evaluate(phases=>new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{unsubscribe();reject(Error('Update did not enter '+phases))},110000)
      const onState=state=>{
        if (!phases.includes(state.phase)) return
        clearTimeout(timeout)
        unsubscribe()
        resolve(state)
      }
      const unsubscribe=window.benchline.onUpdates(onState)
      window.benchline.load().then(session=>onState(session.updates),reject)
    }),phases)
  }
  const execute=(task,label)=>page.evaluate(({task,label})=>new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{unsubscribe(); reject(Error('Benchmark did not finish.'))},30000)
    const unsubscribe=window.benchline.onProgress(event=>{
      if (event.type==='end') {
        clearTimeout(timeout)
        unsubscribe()
        resolve(event.info)
      }
    })
    window.benchline.start(task,label).catch(reject)
  }),{task,label})
  try {
    await launch()
    await test({data,get app(){return app},get page(){return page},launch,close,crash,session,button,click,field,check,dialog,capture,pick,execute,waitForPhase})
    assert.deepEqual(errors,[])
  } catch(error) {
    if (page && !page.isClosed()) {
      const body=await page.locator('body').innerText().catch(()=>'(window unavailable)')
      console.error(body.slice(-2400),errors)
      await capture('verification-failure').catch(()=>{})
    }
    throw error
  } finally {
    if (!page && app) await app.evaluate(({app})=>app.exit(1)).catch(()=>{})
    else await close()
    await rm(data,{recursive:true,force:true,maxRetries:3})
  }
}
