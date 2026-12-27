import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export function verifyFailureReview() {
  return exercise(async ({ app, page, session, click, button, field, dialog }) => {
    const before = await session()
    const original = await page.evaluate(id => window.benchline.getRun(id),before.history[0].id)
    const { task, machine, previews, samples, ...info } = original
    const id = 'review-failures'
    const processes = task.processes.filter(p => p.selected).slice(0,2).map(p => ({...p,name:'Worker'}))
    const sample = (i,iteration,errors,warmup=false) => ({
      ...samples[0], processId:processes[i].id, iteration, errors, warmup
    })
    const send = (...events) => app.evaluate(({BrowserWindow},events) => {
      const {webContents} = BrowserWindow.getAllWindows()[0]
      for (const event of events) webContents.send('progress',event)
    },events)
    const append = (...args) => ({type:'sample',id,sample:sample(...args)})
    const run = {...info,id,machine,previews,task:{...task,processes},state:'running',endedAt:null,
      processes:2,total:2*(info.iterations+task.options.warmups),completed:1,failed:1,
      samples:[sample(0,1,['Warmup failed'],true)]}
    await send({type:'start',run})
    await button('Inspect error').waitFor()
    assert.equal(await button('Review failures').count(),0)
    await send(append(1,1,['Exit code 1','Malformed JSON'],true),append(0,1,[]),
      ...Array.from({length:17},(_,i) => append(1,i+1,['Failure '+(i+1)])))
    await page.locator('.run-notice').getByText(/19 failed executions/).waitFor()
    await click('Review failures')
    const panel = page.getByRole('region',{name:'Failed executions'})
    const rows = panel.getByRole('button',{name:/^Inspect failure /})
    const search = field('Find failures')
    const processFilter = field('Failure process')
    const phase = field('Failure phase')
    const focused = locator => locator.evaluate(el => el===document.activeElement)
    assert.equal(await rows.count(),6)
    assert.deepEqual(await processFilter.locator('option').allTextContents(),['All processes','1 · Worker','2 · Worker'])
    await click('Last page of failures')
    assert.ok(await button('Next page of failures').isDisabled())
    assert.equal(await rows.count(),1)
    assert.match(await rows.first().innerText(),/Failure 17/)
    await rows.first().focus()
    await send(append(0,2,['Malformed JSON']))
    await panel.getByText(/of 20 failures/).waitFor()
    assert.ok(await focused(rows.first()))
    await page.keyboard.press('Enter')
    await dialog().getByText('Failure 17',{exact:true}).waitFor()
    await click('Done')
    assert.ok(await focused(rows.first()))
    await search.fill('JSON')
    assert.equal(await rows.count(),2)
    assert.match(await rows.first().innerText(),/Malformed JSON/)
    await phase.selectOption('warmup')
    assert.equal(await rows.count(),1)
    await processFilter.selectOption(processes[0].id)
    await panel.getByText('No matching failures.').waitFor()
    await click('Clear failure filters')
    assert.equal(await processFilter.inputValue(),'')
    assert.equal(await phase.inputValue(),'all')
    assert.equal(await search.inputValue(),'')
    await processFilter.selectOption(processes[1].id)
    await search.fill('malformed')
    await search.evaluate(el => el.setSelectionRange(1,4))
    await send({type:'pause',id,pause:{phase:'paused',since:Date.now()}})
    await page.locator('.run-notice').getByText(/Benchmark paused/).waitFor()
    await send({type:'pause',id,pause:null},append(1,18,['Malformed record']),
      {type:'end',info:{...info,id,state:'stopped',completed:22,failed:21,total:run.total,processes:2}})
    await page.locator('.run-notice').getByText(/Benchmark stopped/).waitFor()
    assert.deepEqual(await search.evaluate(el => [document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,1,4])
    assert.equal(await rows.count(),2)
    await app.evaluate(({BrowserWindow}) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setMinimumSize(720,540)
      window.setContentSize(720,540)
    })
    await page.waitForFunction(() => innerWidth===720 && innerHeight===540)
    for (const view of [panel,page.locator('.run-notice')])
      assert.ok(await view.evaluate(el => el.scrollWidth<=el.clientWidth+1))
    await rows.first().click()
    await dialog().getByText('Exit code 1',{exact:true}).waitFor()
    assert.match(await dialog().getByRole('slider').getAttribute('aria-valuetext'),/^Warmup 1 · Failed/)
    await page.keyboard.press('Escape')
    await search.press('Escape')
    assert.equal(await search.inputValue(),'')
    await search.fill('iteration 18')
    assert.equal(await rows.count(),1)
    await click('Inspect error')
    await dialog().getByText('Malformed record',{exact:true}).waitFor()
    await click('Done')
    await click('Dismiss notice')
    assert.equal(await panel.count(),0)
    assert.deepEqual((await session()).history,before.history)
    console.log('Reviewed failed executions by process, phase and message through pause, live updates and completion')
  },{isolatedReleases:true})
}
