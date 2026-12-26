import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const load = createRequire(import.meta.url)
const { Storage } = load('../dist/desktop/storage.js')
const { makeRun } = load('../dist/desktop/runner.js')
const { validateReport } = load('../dist/desktop/reports.js')
const { machineInfo } = load('../dist/desktop/examples.js')
const { newTask, newProcess, pushSample } = load('../dist/shared/model.js')

function sweep(name, processes, iterations) {
  const task = newTask(name)
  task.options = { ...task.options, iterations, warmups:1 }
  task.processes = processes.map((name,i) => ({ ...newProcess(i), name, command:'{{node}}', args:['{{size}}','{{mode}}'] }))
  task.variables = [
    {key:'size',cycle:true,value:['Alpha','Beta',...Array.from({length:12},(_,i) => 'size' + (i + 3))].join('\r\n')},
    {key:'mode',cycle:true,value:'x\ny\nx'}
  ]
  task.measurements = [{id:'score',name:'Score',unit:'pts',format:'number',source:'stdout',selector:'',min:'',max:''}]
  const run = makeRun(task,machineInfo(false,'test'),'',false)
  for (let i = 0; i <= run.iterations; i++) for (const [index,p] of task.processes.entries()) {
    const failed = !index && (i === 15 || i === 43)
    // A high warmup, a missing reading, a tied minimum and a failed high value.
    const score = i === 0 ? 99 : i === 2 ? -23 : i - 24
    pushSample(run,{
      processId:p.id,iteration:i || 1,warmup:i === 0,startedAt:run.startedAt + i,wallMs:100 + i,
      rss:1048576,userMs:1,systemMs:1,faults:0,switches:0,code:failed ? 1 : 0,signal:null,
      // Valid imported records can contain text even when the preview is hidden.
      stdout:{text:'abc',bytes:3,binary:false,truncated:false,sha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'},
      stderr:null,file:null,resultBytes:3,errors:failed ? ['Failed ' + i] : [],artifact:false,
      reported:index === 2 || i === 41 || (index === 1 && i === 1) ? {} : {score}
    })
  }
  run.endedAt = run.startedAt + 50000
  run.state = 'completed'
  validateReport(run)
  return run
}

export function verifyAnalysis() {
  return exercise(async ctx => {
    const {data,session,close,launch,button,click,field,dialog} = ctx
    await close()
    const store = new Storage(join(data,'workspace'))
    const workspace = await store.workspace()
    const run = sweep('Input sweep',['A','B','C'],43)
    const crowded = sweep('Crowded legend',Array.from({length:60},(_,i) => 'Candidate ' + (i + 1)),1)
    workspace.tasks.unshift(run.task,crowded.task)
    workspace.current = run.task.id
    await store.save(workspace)
    await store.create(run)
    await store.create(crowded)
    const page = await launch()
    const plot = page.locator('.line-plot')
    const legend = page.locator('.legend')
    const series = () => plot.locator('.series').count()
    await plot.locator('.series').first().waitFor({state:'attached'})
    const before = await session()
    await button('B',legend).press('Shift+Enter')
    assert.equal(await series(),1)
    assert.equal(await button('B',legend).getAttribute('aria-pressed'),'true')
    await page.keyboard.down('Shift')
    await click('A',legend)
    await page.keyboard.up('Shift')
    assert.equal(await series(),1)
    assert.equal(await button('A',legend).getAttribute('aria-pressed'),'true')
    await click('More metrics')
    await page.getByRole('menuitem',{name:'Score',exact:true}).click()
    await plot.press('Home')
    assert.match(await page.locator('.chart-tooltip').innerText(),/Iteration 1\s+A\s*-23\.00 pts/)
    await plot.press('End')
    await plot.press('Enter')
    const slider = page.getByRole('slider',{name:'Score by sample'})
    await slider.waitFor()
    assert.equal(await field('Statistics metric').inputValue(),'output:score')
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 43 · Failed/)
    await dialog().getByText('Previews disabled for this run.').waitFor()
    assert.equal(await button('Copy',dialog()).count(),0,'Copy must not put hidden output on the clipboard')
    await ctx.app.evaluate(({clipboard}) => { clipboard.writeText = value => { globalThis.copied = value } })
    await click('Copy SHA-256',dialog())
    await dialog().getByText('Copied',{exact:true}).waitFor()
    assert.equal(await ctx.app.evaluate(() => globalThis.copied),run.samples[0].stdout.sha256)
    await slider.press('ArrowLeft')
    assert.ok(await button('Copy SHA-256',dialog()).isVisible(),'Feedback only belongs to the copied sample')
    await field('Filter samples').selectOption('failed')
    const mean = await dialog().locator('.stat-mean').innerText()
    await dialog().getByRole('button',{name:/Inspect maximum/}).click()
    assert.equal(await field('Filter samples').inputValue(),'all')
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 42 · 18\.00 pts/)
    await slider.press('ArrowLeft')
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 41 · No reading/)
    await dialog().getByRole('button',{name:/Inspect minimum/}).click()
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 1 · -23\.00 pts/)
    assert.ok(await slider.evaluate(el => {
      const box = selector => el.querySelector(selector).getBoundingClientRect()
      const zero = box('.timeline-zero')
      return box('.current i').top >= zero.top - 1 && box('.warmup i').bottom <= zero.bottom + 1
    }),'Negative and positive values should be on opposite sides of zero')
    assert.equal(await field('Sample range').inputValue(),'0')
    await click('Same input',dialog())
    const labels = () => field('Selected sample').locator('option').allTextContents()
    assert.deepEqual(await labels(),['Warmup 1','Iteration 1','Iteration 15 · Failed','Iteration 43 · Failed'])
    await field('Filter samples').selectOption('failed')
    assert.deepEqual(await labels(),['Iteration 15 · Failed','Iteration 43 · Failed'])
    await field('Filter samples').selectOption('measured')
    assert.deepEqual(await labels(),['Iteration 1','Iteration 15 · Failed','Iteration 43 · Failed'])
    assert.equal(await dialog().locator('.stat-mean').innerText(),mean)
    await click('Same input',dialog())
    await click('Done')
    await click('Show all chart processes')
    assert.equal(await series(),3)
    await click('Show averages')
    await page.locator('.bars button').last().click()
    await dialog().getByText('No successful measurements for this metric.').waitFor()
    assert.equal(await dialog().getByRole('button',{name:/Inspect (minimum|maximum)/}).count(),0)
    await click('Done')

    const rows = page.locator('.input-breakdown tbody tr')
    await click('Next inputs')
    const query = field('Find input values')
    await query.fill('ALPHA')
    assert.equal(await rows.count(),2)
    await click('With failures',page.locator('.input-breakdown'))
    assert.equal(await rows.count(),1)
    assert.match(await rows.first().innerText(),/2 failed/)
    await field('Input breakdown metric').selectOption('output:score')
    await rows.first().locator('td button').first().click()
    await slider.waitFor()
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 15 · Failed/)
    await click('Done')
    const partial = rows.first().locator('td button').nth(1)
    assert.match(await partial.innerText(),/2\/3 readings/)
    await partial.click()
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 15 · -9\.00 pts/,'Open a contributing sample')
    await click('Done')
    await query.fill('Beta')
    await page.getByText('No matching inputs.',{exact:true}).waitFor()
    await click('Clear input filters')
    assert.equal(await rows.count(),12)
    assert.match(await rows.first().innerText(),/Alpha/)
    assert.equal(await field('Input breakdown metric').inputValue(),'output:score')
    await ctx.app.evaluate(({BrowserWindow}) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setMinimumSize(720,540)
      window.setContentSize(720,540)
    })
    await page.waitForFunction(() => innerWidth === 720 && innerHeight === 540)
    const cells = rows.first().locator('td button')
    await cells.last().focus()
    for (const [key,index] of [['Shift+Tab',1],['Shift+Tab',0],['Tab',1],['Tab',2]]) {
      await page.keyboard.press(key)
      assert.ok(await cells.nth(index).evaluate(cell => {
        const box = cell.getBoundingClientRect()
        const frozen = cell.closest('tr').querySelector('th').getBoundingClientRect()
        return document.activeElement === cell && box.left >= frozen.right &&
          box.right <= cell.closest('.input-scroll').getBoundingClientRect().right
      }),key + ' must leave input cell ' + index + ' fully visible beside the frozen column')
    }
    const after = await session()
    assert.deepEqual(after.workspace,before.workspace)
    assert.deepEqual(after.history,before.history)
    await click('Crowded legend',page.locator('aside'))
    const last = button('Candidate 60',legend)
    await last.waitFor()
    await click('Show iterations')
    await plot.locator('.series').nth(59).waitFor({state:'attached'})
    for (const expected of [1,60]) {
      await last.press('Shift+Enter')
      assert.equal(await series(),expected)
      assert.ok(await last.evaluate(el => {
        const area = el.closest('.legend').getBoundingClientRect(), item = el.getBoundingClientRect()
        return document.activeElement === el && item.top >= area.top && item.bottom <= area.bottom
      }),'The focused legend entry must stay in view when the reset action appears or disappears')
    }
    console.log('Chart isolation, metric extrema, output copying, repeated inputs and compact keyboard navigation passed')
  },{isolatedReleases:true})
}
