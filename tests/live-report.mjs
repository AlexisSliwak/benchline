import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export function verifyLiveReport() {
  return exercise(async ({app,page,session,click,field,dialog}) => {
    const {history} = await session()
    const original = await page.evaluate(id => window.benchline.getRun(id), history[0].id)
    const {task,machine,previews,samples,...info} = original
    const processId = task.processes[0].id
    const id = 'live-test'
    const send = (...events) => app.evaluate(({BrowserWindow},events) => {
      const {webContents} = BrowserWindow.getAllWindows()[0]
      for (const event of events) webContents.send('progress',event)
    },events)
    const active = iteration => ({type:'active',id,active:{processId,iteration,warmup:false}})
    const sample = (iteration,wallMs,errors=[]) => ({type:'sample',id,sample:{
      ...samples[0],processId,iteration,warmup:false,wallMs,errors
    }})

    // Start partway through a run. The first measured point follows a warmup.
    const warmup = {...sample(1,8000).sample,warmup:true}
    const run = {...original,id,state:'running',endedAt:null,completed:1,failed:0,samples:[warmup]}
    await send({type:'start',run},active(1))
    await page.getByText('Iteration 1 of 20').waitFor()
    assert.equal(await page.locator('.line-plot').count(),0)
    const stale = {...sample(1,100,['Previous run']),id:info.id}
    await send(stale,{type:'end',info},sample(1,1234.56),active(2))
    await page.waitForFunction(() => {
      const progress = document.querySelector('progress')
      return !progress || progress.value === 2
    })
    assert.equal(await page.locator('progress').count(),1,'A late end for another run must not stop this one')
    await page.getByText('Iteration 2 of 20').waitFor()
    assert.equal(await page.locator('.run-notice').count(),0)
    await send(sample(2,null,['Missing timing']),active(3))
    await page.getByText(/Benchmark continuing · 1 failed execution/).waitFor()
    const plot = page.locator('.line-plot')
    await plot.press('ArrowRight')
    const tooltip = page.locator('.chart-tooltip')
    assert.match(await tooltip.innerText(),/1,234\.56 ms/)
    await plot.press('ArrowRight')
    assert.match(await tooltip.innerText(),/Error/)
    await plot.press('Enter')
    await dialog().getByText('Missing timing').waitFor()
    await click('Done')
    await click('Dismiss notice')
    await page.locator('.run-notice').waitFor({state:'hidden'})

    await send(sample(3,0.005),active(4),sample(4,2000),active(5),
      {type:'end',info:{...info,id,state:'stopped',completed:5,failed:1}})
    await page.getByText('Run stopped').waitFor()
    await page.locator('.run-notice').getByText(/Benchmark stopped/).waitFor()
    await click('Show averages')
    assert.match(await page.locator('.bars button').first().innerText(),/1,078\.19 ms/)
    await click('Inspect error')
    assert.deepEqual(await field('Selected sample').locator('option').allTextContents(),
      ['Warmup 1','Iteration 1','Iteration 2 · Failed','Iteration 3','Iteration 4'])
    await click('Done')
    // The end event can arrive before the timer for the last burst of failures.
    const count=256
    const burst={...run,id:'failure-burst',iterations:count,total:count,completed:0,samples:[]}
    await send({type:'start',run:burst},...Array.from({length:count},(_,i)=>({
      ...sample(i+1,1,['Failure '+(i+1)]),id:burst.id
    })),{type:'end',info:{...info,id:burst.id,iterations:count,total:count,failed:count,completed:count}})
    await page.locator('.run-notice').getByText(/Failure 256$/).waitFor()
    await click('Inspect error')
    await dialog().getByText('256 executions · 256 errors',{exact:true}).waitFor()
    await dialog().getByText('Failure 256',{exact:true}).waitFor()
    await field('Selected sample').press('Home')
    await dialog().getByText('Failure 1',{exact:true}).waitFor()
    await click('Done')
    assert.deepEqual((await session()).history,history)
    console.log('Live updates kept the current run, its error and every sample through cancellation')
  },{isolatedReleases:true})
}
