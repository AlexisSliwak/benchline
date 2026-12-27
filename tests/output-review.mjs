import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const load = createRequire(import.meta.url)
const { Storage } = load('../dist/desktop/storage.js')
const { makeRun } = load('../dist/desktop/runner.js')
const { validateReport } = load('../dist/desktop/reports.js')
const { machineInfo } = load('../dist/desktop/examples.js')
const { newTask, newProcess, pushSample } = load('../dist/shared/model.js')

function capture(text) {
  const bytes = Buffer.from(text)
  return { text:bytes.subarray(0,4096).toString(), binary:false, bytes:bytes.length,
    truncated:bytes.length > 4096, sha256:createHash('sha256').update(bytes).digest('hex') }
}

function report(previews) {
  const task = newTask(previews ? 'Output review' : 'Private output')
  task.options = {...task.options,iterations:36,warmups:1}
  task.variables = [
    {key:'size',cycle:true,value:'Alpha\nBeta\n\nDelta'},
    {key:'mode',cycle:true,value:'Alpha\nAlpha\nAlpha\n'+'x'.repeat(512)}
  ]
  task.processes = ['Original','Variant','Variant'].map((name,i) => ({
    ...newProcess(i), name, command:'never-run', output:i === 0 ? 'file' : 'stdout'
  }))
  const run = makeRun(task,machineInfo(false,'test'),'',previews)
  for (const [i,p] of task.processes.entries()) for (let j = 0; j <= run.iterations; j++) {
    const failed = i === 1 && (j === 1 || j === 35)
    const text = j === 35 ? 'x'.repeat(4096)+(failed?'no':'ok') : 'secret marker\n🔍'+(failed?'B':'A')
    const out = capture(text)
    pushSample(run,{
      processId:p.id, iteration:j || 1, warmup:j === 0, startedAt:run.startedAt + i*1000 + j,
      wallMs:1,rss:null,userMs:null,systemMs:null,faults:null,switches:null,
      code:failed ? 1 : 0,signal:null,stdout:i ? out : capture(''),stderr:i === 2 ? null : capture(''),
      file:i ? null : out, resultBytes:out.bytes, errors:failed ? ['Output mismatch'] : [],artifact:false
    })
  }
  run.state = 'completed'
  run.endedAt = run.startedAt + 3000
  validateReport(run)
  return run
}

export function verifyOutputReview() {
  return exercise(async ctx => {
    const {data,close,launch,button,click,field,dialog,session} = ctx
    await close()
    const store = new Storage(join(data,'workspace'))
    const workspace = await store.workspace()
    const run = report(true), hidden = report(false)
    workspace.tasks.unshift(run.task,hidden.task)
    workspace.current = run.task.id
    await store.save(workspace)
    await store.create(run)
    await store.create(hidden)
    const page = await launch()
    const before = await session()
    await click('Inspect error')
    await click('Compare output',dialog())
    const panel = dialog().getByRole('region',{name:'Output comparison'})
    const comparison = panel.locator('.output-comparison')
    const peer = field('Compare with process')
    const target = field('Compare with output')
    const slider = dialog().getByRole('slider')
    assert.equal(await peer.inputValue(),run.task.processes[0].id)
    assert.deepEqual(await peer.locator('option').allTextContents(),['Original','Variant · Process 3'])
    assert.equal(await target.inputValue(),'file')
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 35 · Failed/)
    const previous = button('Previous difference',panel)
    await previous.focus()
    await page.keyboard.press('Enter')
    assert.match(await comparison.innerText(),/First difference · Line 2, column 2/)
    assert.deepEqual(await comparison.locator('mark').allTextContents(),['B','A'])
    assert.ok(await comparison.evaluate(el => {
      const bounds = el.closest('.inspector').getBoundingClientRect()
      const {top,bottom} = el.getBoundingClientRect()
      return top >= bounds.top - 1 && bottom <= bounds.bottom + 1
    }),'Keep both sides of the comparison visible after jumping to a different sample')
    assert.match(await panel.innerText(),/2 differences/)
    assert.ok(await previous.isDisabled())
    assert.ok(await previous.evaluate(el=>el===document.activeElement))
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 35 · Failed/)
    assert.match(await comparison.innerText(),/No difference visible in the available previews/)
    await click('Previous difference',panel)
    assert.match(await slider.getAttribute('aria-valuetext'),/^Iteration 1 · Failed/)
    await field('Filter samples').selectOption('warmup')
    assert.match(await comparison.innerText(),/Size and SHA-256 match/)
    assert.match(await panel.innerText(),/0 differences/)
    await field('Filter samples').selectOption('failed')
    await target.selectOption('stdout')
    assert.match(await comparison.innerText(),/End of output/)
    await dialog().locator('.output-tabs button').filter({hasText:'Exit code'}).click()
    assert.equal(await target.inputValue(),'exit')
    assert.match(await comparison.innerText(),/Exit codes differ/)
    await peer.selectOption(run.task.processes[2].id)
    await click('stderr',dialog())
    assert.match(await comparison.innerText(),/Missing output/)
    await ctx.app.evaluate(({BrowserWindow}) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setMinimumSize(720,540)
      window.setContentSize(720,540)
    })
    await page.waitForFunction(() => innerWidth === 720 && innerHeight === 540)
    await peer.selectOption(run.task.processes[0].id)
    await dialog().locator('.output-tabs button').filter({hasText:'stdout'}).click()
    await click('Next difference',panel)
    assert.ok(await dialog().locator('.inspector').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await click('Done')
    const inputs = page.locator('.input-breakdown')
    const rows = inputs.locator('tbody tr')
    assert.deepEqual(await field('Search within variable').locator('option').allTextContents(),['All variables','size','mode'])
    await field('Find input values').fill('alpha')
    assert.equal(await rows.count(),3)
    await field('Search within variable').selectOption({label:'size'})
    assert.equal(await rows.count(),1)
    await field('Search within variable').selectOption({label:'mode'})
    assert.equal(await rows.count(),3)
    await field('Find input values').fill('Delta')
    assert.equal(await rows.count(),0)
    await click('Clear input filters')
    assert.equal(await field('Search within variable').inputValue(),'')
    assert.equal(await rows.count(),4)
    await field('Find input values').fill('Delta')
    assert.equal(await rows.count(),1)
    await click('Clear input search')
    await rows.last().locator('th button').click()
    assert.ok((await dialog().innerText()).includes('x'.repeat(512)))
    await page.keyboard.press('Escape')
    assert.ok(await rows.last().locator('th button').evaluate(el=>document.activeElement===el))
    assert.ok(await inputs.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await click('Private output',page.locator('aside'))
    await page.getByRole('heading',{name:'Private output',exact:true}).waitFor()
    await page.locator('.input-breakdown').waitFor()
    assert.equal(await button('Inspect error').count(),1,'Switching tasks with input breakdowns must replace the previous failure notice')
    await click('Inspect error')
    await click('Compare output',dialog())
    assert.match(await comparison.innerText(),/Output previews were disabled/)
    assert.ok(!(await dialog().innerText()).includes('secret marker'))
    assert.equal(await button('Copy',dialog()).count(),0)
    await click('Done')
    assert.deepEqual((await session()).history,before.history)
    assert.deepEqual((await session()).workspace.tasks,before.workspace.tasks)
    console.log('Verified matching sample comparison, hidden previews, difference navigation and full input details')
  },{isolatedReleases:true})
}
