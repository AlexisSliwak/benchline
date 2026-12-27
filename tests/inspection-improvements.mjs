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
  const binary = Buffer.isBuffer(text)
  return {text:binary ? text.toString('hex') : text,bytes:Buffer.byteLength(text),binary,truncated:false,
    sha256:createHash('sha256').update(text).digest('hex')}
}

function sweep(previews) {
  const task = newTask(previews ? 'Repeated inputs' : 'No previews')
  task.options = {...task.options,iterations:39,warmups:1}
  task.variables = [{key:'size',cycle:true,value:Array.from({length:13},(_,i) => 'n'+(i+1)).join('\n')}]
  task.processes = [{...newProcess(0),name:'Solo',command:'never-run',args:['{{size}}']}]
  const run = makeRun(task,machineInfo(false,'test'),'',previews)
  for (let i = 0; i <= 39; i++) {
    const n = i ? (i-1)%13 + 1 : 1
    const failed = n === 2 || i === 16
    const stdout = capture(n === 1 ? (i === 27 ? 'token [B].+ 🐈' : 'token [A].+ 🐈') + '\t \r\n' : 'n'+n)
    const stderr = capture(i === 1 ? Buffer.from([65,66,67,0,255,49,50,51,33]) : i === 27 || i === 39 ? 'trace Needle here' : '')
    pushSample(run,{
      processId:task.processes[0].id,iteration:i || 1,warmup:!i,startedAt:run.startedAt+i,
      wallMs:!i || failed ? 10000 : n === 1 ? i === 1 ? 1 : i === 14 ? 2 : 9 : n * 10,
      code:failed ? 2 : 0,signal:null,rss:null,userMs:null,systemMs:null,faults:null,switches:null,
      stdout,stderr,file:null,
      resultBytes:stdout.bytes,errors:failed ? ['Exit code 2','Unexpected result'] : [],artifact:false
    })
  }
  run.state = 'completed'
  run.endedAt = run.startedAt + 100000
  validateReport(run)
  return run
}

export function verifyInspectionImprovements() {
  return exercise(async ctx => {
    const {data,close,launch,session,button,click,field,dialog} = ctx
    await close()
    const store = new Storage(join(data,'workspace'))
    const workspace = await store.workspace()
    const run = sweep(true), hidden = sweep(false)
    workspace.tasks.unshift(run.task,hidden.task)
    workspace.current = run.task.id
    await store.save(workspace)
    await store.create(run)
    await store.create(hidden)
    const page = await launch()
    const before = await session()
    const inputs = page.locator('.input-breakdown')
    const rows = inputs.locator('tbody tr')
    const statistic = field('Input breakdown statistic')
    const first = rows.first().locator('td b')
    assert.match(await first.innerText(),/^4\.00 ms/)
    await statistic.selectOption('median')
    assert.match(await first.innerText(),/^2\.00 ms/)
    await statistic.selectOption('p95')
    assert.match(await first.innerText(),/^8\.30 ms/)
    await click('Next inputs',inputs)
    const sort = button('Sort inputs by Solo',inputs)
    await sort.click()
    assert.equal(await rows.count(),12)
    assert.equal(await rows.first().locator('th').innerText(),'n13')
    assert.equal(await rows.nth(10).locator('th').innerText(),'n3','Failed measurements must not raise the percentile')
    await click('Next inputs',inputs)
    assert.equal(await rows.first().locator('th').innerText(),'n2','Missing statistics follow all readings')
    await sort.press('Enter')
    assert.equal(await rows.first().locator('th').innerText(),'n1')
    assert.equal(await rows.nth(1).locator('th').innerText(),'n3')
    await sort.press('Enter')
    assert.equal(await rows.nth(1).locator('th').innerText(),'n2')
    await rows.first().locator('td button').click()
    const slider = dialog().getByRole('slider')
    const panel = dialog().getByRole('region',{name:'Output comparison'})
    const stage = () => slider.getAttribute('aria-valuetext')
    assert.match(await stage(),/^Iteration 1 /)
    const preview = dialog().locator('.capture pre')
    await ctx.app.evaluate(({clipboard}) => { clipboard.writeText = value => { globalThis.copied = value } })
    await click('Show escapes')
    assert.match(await preview.textContent(),/\\t\\u0020\\r\\n"$/)
    assert.ok(await preview.evaluate(el => {
      const region = el.closest('.inspector').getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return box.top >= region.top-1 && box.bottom <= region.bottom+1
    }),'Changing the preview format should bring the output into view')
    await click('Copy',dialog())
    await dialog().getByText('Copied',{exact:true}).waitFor()
    assert.equal(await ctx.app.evaluate(() => globalThis.copied),run.samples[1].stdout.text)
    await click('Show original')
    await click('stderr',dialog())
    await click('Show bytes')
    assert.match(await preview.textContent(),/41 42 43 00 ff 31 32 33  ABC··123\n   9  21/)
    await click('Copy',dialog())
    await dialog().getByText('Copied',{exact:true}).waitFor()
    assert.equal(await ctx.app.evaluate(() => globalThis.copied),run.samples[1].stderr.text)
    await click('Show original')
    await dialog().locator('.output-tabs button').filter({hasText:'stdout'}).click()
    assert.equal(await button('Compare output',dialog()).count(),0)
    await click('Pin sample',dialog())
    assert.doesNotMatch(await panel.innerText(),/Size and SHA-256 match/,'A pin alone does not establish agreement with another execution')
    await click('Same input',dialog())
    assert.match(await panel.innerText(),/1 difference · 4 of 4 comparable/)
    await click('Next difference',panel)
    assert.match(await stage(),/^Iteration 27 /)
    assert.deepEqual(await panel.locator('mark').allTextContents(),['B','A'])
    await click('Pin current instead',panel)
    await click('Previous difference',panel)
    assert.match(await stage(),/^Iteration 14 /)
    assert.match(await panel.innerText(),/Pinned · Iteration 27/)
    await field('Compare with output').selectOption('exit')
    assert.match(await panel.innerText(),/0 of 4 comparable/)
    await field('Compare with output').selectOption('stdout')
    await page.keyboard.press('Control+f')
    const search = field('Find in samples')
    const scope = field('Sample search field')
    const matches = dialog().getByRole('search').getByRole('status')
    assert.ok(await search.evaluate(el => el === document.activeElement))
    await search.fill('token [a].+ 🐈')
    assert.equal(await matches.innerText(),'3 of 3')
    await search.press('Enter')
    assert.match(await stage(),/^Warmup 1 /)
    await search.press('Shift+Enter')
    assert.match(await stage(),/^Iteration 14 /)
    await search.fill('missing')
    assert.equal(await matches.innerText(),'No matches')
    await search.press('Escape')
    assert.equal(await search.inputValue(),'')
    assert.match(await panel.innerText(),/Pinned · Iteration 27/,'An empty search result must preserve the reference')
    await click('Same input',dialog())
    await scope.selectOption('stderr')
    await search.fill('needle')
    assert.equal(await matches.innerText(),'1 of 2')
    assert.equal(await dialog().getByRole('search').locator('mark').innerText(),'Needle')
    await search.press('Control+f')
    assert.deepEqual(await search.evaluate(el => [el.selectionStart,el.selectionEnd]),[0,6])
    await search.press('Enter')
    assert.match(await stage(),/^Iteration 39 /)
    await field('Filter samples').selectOption('failed')
    assert.equal(await matches.innerText(),'No matches')
    await scope.selectOption('errors')
    await search.fill('unexpected')
    assert.equal(await matches.innerText(),'1 of 4')
    await scope.selectOption('exit')
    await search.fill('2')
    assert.equal(await matches.innerText(),'1 of 4')
    await scope.selectOption('iteration')
    assert.equal(await matches.innerText(),'1 of 1')
    await search.press('Escape')
    assert.match(await stage(),/^Iteration 2 /,'Clearing a search keeps the found execution selected')
    assert.match(await panel.innerText(),/Cycling variable values differ from the pinned sample/)
    await search.fill('100')
    await dialog().getByRole('button',{name:/Inspect minimum/}).click()
    assert.equal(await search.inputValue(),'')
    assert.match(await stage(),/^Iteration 1 /)
    await search.press('Escape')
    assert.ok(await button('Find samples',dialog()).evaluate(el => el === document.activeElement))
    await click('Unpin sample')
    assert.equal(await panel.count(),0)
    await click('Done')

    await ctx.app.evaluate(({BrowserWindow}) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(() => innerWidth === 720 && innerHeight === 540)
    await click('No previews',page.locator('aside'))
    await page.getByRole('heading',{name:'No previews',exact:true}).waitFor()
    await click('Inspect error')
    assert.equal(await button('Show escapes',dialog()).count(),0)
    await click('Pin sample')
    await click('Find samples',dialog())
    assert.deepEqual(await scope.locator('option').allTextContents(),['Errors','Exit code','Iteration'])
    await search.fill('token')
    assert.equal(await matches.innerText(),'No matches')
    await click('Clear sample search')
    await click('Previous difference',panel)
    assert.match(await panel.innerText(),/Output previews were disabled/)
    assert.ok(!(await dialog().innerText()).includes('token [B]'))
    for (const pane of [inputs,dialog().locator('.inspector'),panel])
      assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await click('Done')

    // Feed immutable progress events without launching the commands in the saved report.
    const send = (...events) => ctx.app.evaluate(({BrowserWindow},events) => {
      const {webContents} = BrowserWindow.getAllWindows()[0]
      for (const event of events) webContents.send('progress',event)
    },events)
    const {samples,task,machine,previews,...info} = hidden
    const id = 'live-inspection'
    await send({type:'start',run:{...info,id,task,machine,previews,samples:samples.slice(0,4),
      completed:4,failed:1,state:'running',endedAt:null}})
    await button('Stop benchmark').waitFor()
    await click('Inspect error')
    await click('Pin sample')
    await click('Find samples',dialog())
    await search.fill('unexpected')
    assert.equal(await matches.innerText(),'1 of 1')
    await search.evaluate(el => el.setSelectionRange(1,5))
    await send(...samples.slice(4,17).map(sample => ({type:'sample',id,sample})),
      {type:'end',info:{...info,id,completed:17,failed:3,state:'stopped'}})
    await matches.filter({hasText:'1 of 3'}).waitFor()
    assert.deepEqual(await search.evaluate(el => [el === document.activeElement,el.selectionStart,el.selectionEnd]),[true,1,5])
    assert.match(await panel.innerText(),/Pinned · Iteration 2/)
    await click('Done')
    const after = await session()
    assert.deepEqual(after.workspace.tasks,before.workspace.tasks)
    assert.deepEqual(after.history,before.history)
    console.log('Verified input percentiles, sorting across pages, pinned comparisons and private sample search')
  },{isolatedReleases:true})
}
