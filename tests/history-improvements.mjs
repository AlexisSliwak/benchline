import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const capture = text => ({text,bytes:Buffer.byteLength(text),binary:false,truncated:false,
  sha256:createHash('sha256').update(text).digest('hex')})

export function verifyHistoryImprovements() {
  return exercise(async ctx => {
    const {session,close,launch,data,field,button,click} = ctx
    const example = (await session()).history.find(r => r.taskId === 'sort')
    await close()
    const runs = join(data,'workspace','runs')
    const source = join(runs,example.id)
    const config = JSON.parse(await readFile(join(source,'config.json'),'utf8'))
    const original = JSON.parse((await readFile(join(source,'samples.ndjson'),'utf8')).split('\n')[0])
    for (let n = 1; n <= 23; n++) {
      const id = 'build-' + n, folder = join(runs,id), changed = n === 2 || n === 23
      await mkdir(folder)
      const startedAt = Date.UTC(2026,3,1,10,n)
      const task = structuredClone(config.task)
      task.options = {...task.options,warmups:1,iterations:3}
      task.processes = task.processes.slice(0,2)
      task.processes[0].name = changed ? 'After rename' : 'Original name'
      if (changed) task.processes[0].output = 'file'
      const samples = task.processes.flatMap(({id:processId},i) => [0,1,2,3].flatMap(j => {
        if (changed && i === 1 && j === 1) return []
        const differs = changed && i === 0 && (j === 0 || j === 2)
        const failed = differs && j === 2
        return [{...original,processId,warmup:j===0,iteration:j || 1,code:failed ? 1 : 0,
          errors:failed ? ['private failure'] : [],stdout:capture('first\nold'),stderr:capture(''),
          file:changed && !i ? capture(differs ? 'first\nnew' : 'first\nold') : null}]
      }))
      // Interrupted local journals can contain duplicate records or none at all.
      if (n === 3) samples[1] = samples[0]
      if (n === 4 || n === 5) samples.length = 0
      const info = {...example,id,example:false,label:'Build '+n,startedAt,endedAt:startedAt + 1000*n,
        processes:2,iterations:3,total:8,completed:samples.length,failed:changed ? 1 : 0,
        state:changed ? 'stopped' : n === 3 || !samples.length ? 'interrupted' : 'completed'}
      await writeFile(join(folder,'info.json'),JSON.stringify(info))
      await writeFile(join(folder,'config.json'),JSON.stringify({...config,task,previews:n !== 2}))
      await writeFile(join(folder,'samples.ndjson'),samples.map(s => JSON.stringify(s)+'\n').join(''))
    }
    await launch()
    const resize = async (width,height) => {
      await ctx.app.evaluate(({BrowserWindow},[w,h]) => {
        const win = BrowserWindow.getAllWindows()[0]
        win.setMinimumSize(720,540)
        win.setContentSize(w,h)
      },[width,height])
      await ctx.page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h,[width,height])
    }
    await resize(720,540)
    await click('Run history',ctx.page.locator('aside'))
    const focused = locator => locator.evaluate(el => el === document.activeElement)
    const label = () => ctx.page.locator('.history-name:focus small').innerText()
    const row = n => ctx.page.locator('.history-table tbody tr').filter({has:ctx.page.locator('[data-run="build-' + n + '"]')})
    const search = () => field('Search history')
    await ctx.page.keyboard.press('Control+f')
    assert.ok(await focused(search()))
    await search().fill('build  algorithms')
    await ctx.page.getByText('23 matching runs',{exact:true}).waitFor()
    await field('Sort runs').selectOption('label')
    await search().press('ArrowDown')
    assert.equal(await label(),'Build 1')
    await ctx.page.keyboard.press('ArrowUp')
    assert.ok(await focused(search()))
    await row(1).getByRole('checkbox').click()
    await row(20).locator('.history-name').press('ArrowDown')
    assert.equal(await label(),'Build 21')
    await ctx.page.keyboard.press('ArrowUp')
    assert.equal(await label(),'Build 20')
    await ctx.page.keyboard.press('End')
    assert.equal(await label(),'Build 23')
    await row(23).getByRole('checkbox').click()
    await launch()
    const page = ctx.page
    assert.equal(await field('Sort runs').inputValue(),'label')
    assert.equal(await field('History page').inputValue(),'1')
    await row(23).locator('.history-name').press('Home')
    assert.equal(await label(),'Build 1')
    await search().press('Enter')
    await page.locator('.report-strip').getByText('Build 1',{exact:true}).waitFor()
    await click('Back to run history')
    assert.equal(await label(),'Build 1')
    await resize(720,540)
    await field('Sort runs').selectOption('iterations')
    assert.ok(await row(23).getByText('3 iterations',{exact:true}).isVisible())
    await field('Sort runs').selectOption('shortest')
    assert.ok(await row(1).getByRole('checkbox').isChecked())
    await field('Sort runs').selectOption('duration')
    assert.ok(await row(23).getByRole('checkbox').isChecked())
    for (const [w,h] of [[720,540],[980,660],[1366,768]]) {
      await resize(w,h)
      assert.ok(await page.locator('.history-panel .filters').evaluate(el =>
        el.scrollWidth <= el.clientWidth && el.closest('main').scrollWidth <= el.closest('main').clientWidth))
    }
    await click('Compare selected')
    await page.locator('.compare-row').first().waitFor()
    assert.equal(await field('Run A').inputValue(),'build-1')
    assert.equal(await field('Run B').inputValue(),'build-23')
    await page.keyboard.press('Control+f')
    assert.ok(await focused(field('Search compared processes')))
    await field('Search compared processes').fill('original')
    await resize(720,540)
    await click('Compare outputs')
    const dialog = page.getByRole('dialog',{name:'Compare outputs'})
    await dialog.waitFor()
    assert.equal(await button('Different 2').getAttribute('aria-pressed'),'true')
    assert.match(await dialog.innerText(),/Warmup 1/)
    assert.equal(await button('Previous output').getAttribute('aria-disabled'),'true')
    await button('Next output').press('Enter')
    assert.match(await dialog.innerText(),/Iteration 2/)
    assert.match(await dialog.innerText(),/Line 2, column 1/)
    assert.match(await dialog.innerText(),/B failed/)
    assert.doesNotMatch(await dialog.innerText(),/private failure/)
    assert.deepEqual(await dialog.locator('mark').allInnerTexts(),['o','n'])
    assert.ok(await dialog.evaluate(el => [el,...el.querySelectorAll('.modal-body,.row,section')].every(
      row => row.scrollWidth <= row.clientWidth)))
    await page.keyboard.press('Control+f')
    assert.ok(await focused(button('Next output')))
    for (const [side,name] of [['A','Original name'],['B','After rename']]) {
      const inspect = button('Inspect ' + side)
      await inspect.click()
      const inspector = page.getByRole('dialog',{name,exact:true})
      await inspector.waitFor()
      assert.match(await field('Selected sample').locator('option:checked').innerText(),/^Iteration 2/)
      assert.equal(await button('Edit process',inspector).count(),0)
      await click('Done',inspector)
      assert.ok(await focused(inspect))
    }
    await click('Unavailable 1',dialog)
    assert.match(await dialog.innerText(),/No sample/)
    assert.equal(await button('Inspect B').count(),0)
    await click('Matching 5',dialog)
    await field('Output position').fill('0')
    assert.ok(await field('Output position').evaluate(input=>!input.validity.valid))
    await field('Output position').press('Tab')
    assert.equal(await field('Output position').inputValue(),'1')
    await field('Output position').fill('5')
    await field('Output position').press('Enter')
    assert.equal(await button('Next output').getAttribute('aria-disabled'),'true')
    await field('Output to compare').selectOption('stdout')
    assert.equal(await button('Unavailable 1',dialog).getAttribute('aria-pressed'),'true')
    assert.ok(await button('Matching 7',dialog).isEnabled())
    await field('Output to compare').selectOption('exit')
    assert.equal(await button('Different 1').getAttribute('aria-pressed'),'true')
    assert.match(await dialog.innerText(),/Exit codes differ/)
    await field('Output phase').selectOption('warmups')
    assert.equal(await button('Matching 2').getAttribute('aria-pressed'),'true')
    await field('Output process').selectOption(config.task.processes[0].id)
    assert.equal(await button('Matching 1').getAttribute('aria-pressed'),'true')
    await page.keyboard.press('Escape')
    assert.ok(await focused(button('Compare outputs')))
    assert.equal(await field('Search compared processes').inputValue(),'original')
    await click('Swap runs')
    await click('Compare outputs')
    assert.deepEqual(await dialog.locator('mark').allInnerTexts(),['n','o'])
    await click('Done',dialog)
    await field('Run A').selectOption('build-2')
    await click('Compare outputs')
    assert.match(await dialog.innerText(),/Output previews were disabled/)
    assert.equal(await dialog.locator('code').count(),0)
    await click('Done',dialog)
    await field('Run A').selectOption('build-3')
    await click('Compare outputs')
    assert.match(await dialog.innerText(),/Run A has repeated records/)
    assert.equal(await button('Inspect A').count(),0)
    assert.ok(await button('Inspect B').isEnabled())
    await click('Done',dialog)
    await field('Run A').selectOption('build-4')
    await field('Run B').selectOption('build-5')
    await click('Compare outputs')
    assert.match(await dialog.innerText(),/No recorded samples/)
    assert.equal(await field('Output position').count(),0)
    console.log('Verified history sorting, multi-word search, keyboard paging, saved output differences and read-only sample links')
  },{isolatedReleases:true})
}
