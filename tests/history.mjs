// Run after npm run build. Use --large for the 4,000-run workload.
import assert from 'node:assert/strict'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const count = process.argv.includes('--large') ? 4000 : 1000
const build = n => 'Build ' + String(n).padStart(4,'0')

await exercise(async ctx => {
  const { data, session, close, launch, field, button, click } = ctx
  const example = (await session()).history.find(r => r.taskId === 'sort')
  await close()
  // Give each copy of the example recording its own id and timestamp.
  const runs = join(data,'workspace','runs')
  for (let i = 0; i <= count; i++) {
    const id = 'build-' + i
    const dir = join(runs,id)
    await mkdir(dir)
    const startedAt = Date.UTC(2026,2,9) - i * 61000
    const info = { ...example, id, example:false, label:build(i), startedAt,
      endedAt:startedAt + example.endedAt - example.startedAt }
    await writeFile(join(dir,'info.json'),JSON.stringify(info))
    for (const file of ['config.json','samples.ndjson'])
      await copyFile(join(runs,example.id,file),join(dir,file))
  }
  const page = await launch()
  const history = () => click('Run history',page.locator('aside'))
  const rows = page.locator('.history-table tbody tr')
  const search = field('Search history')
  const picker = field('History page')
  const labels = () => rows.locator('small').allTextContents()
  await history()
  assert.equal(await rows.count(),20,'The history table should render one page')
  assert.deepEqual(await labels(),Array.from({length:20},(_,i) => build(i)))
  assert.ok(await button('Previous runs').isDisabled())
  await button('Next runs').press('Enter')
  assert.equal((await labels())[0],build(20))
  assert.ok(await picker.evaluate(el => el === document.activeElement))
  await button('Previous runs').press('Space')
  assert.equal((await labels())[0],build(0))
  await rows.first().getByRole('checkbox').press('Space')
  await picker.press('End')
  assert.ok(await button('Next runs').isDisabled())
  assert.equal((await labels())[0],build(count))
  assert.ok(await rows.last().getByRole('checkbox').isDisabled())
  await rows.first().getByRole('checkbox').press('Space')
  await search.fill('  ' + build(count).toUpperCase() + '  ')
  assert.deepEqual(await labels(),[build(count)])
  assert.ok(await rows.first().getByRole('checkbox').isChecked())
  const date = await page.evaluate(ms => new Date(ms).toLocaleString(undefined,{
    month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'
  }),Date.UTC(2026,2,9) - count * 61000)
  assert.equal(await rows.first().locator('td').nth(2).textContent(),date)
  await search.fill(date)
  assert.deepEqual(await labels(),[build(count)])
  await search.fill('does not match')
  await page.getByText('No matching runs').waitFor()
  assert.equal(await picker.count(),0)
  await search.fill('   ')
  assert.equal((await labels())[0],build(0))
  await click('Clear search')
  assert.equal((await labels())[0],build(0))
  assert.ok(await rows.first().getByRole('checkbox').isChecked())
  await click('Compare selected')
  await page.locator('.compare-row').first().waitFor()
  assert.equal(await field('Run A').inputValue(),'build-0')
  assert.equal(await field('Run B').inputValue(),'build-' + count)
  await history()
  assert.ok(await rows.first().getByRole('checkbox').isChecked())
  await field('Filter by status').selectOption('examples')
  assert.equal(await rows.count(),4)
  await field('Filter by task').selectOption('sort')
  assert.equal(await rows.count(),1)
  await field('Filter by status').selectOption('passed')
  await search.fill('Build')
  await picker.press('End')
  assert.deepEqual(await labels(),[build(count)])
  await button('Previous runs').click()
  const opener = rows.last().locator('.history-name')
  await opener.focus()
  const top = await page.locator('main').evaluate(el => el.scrollTop)
  assert.ok(top > 0)
  await opener.press('Enter')
  await page.locator('.report-strip').getByText(build(count - 1)).waitFor()
  await button('Back to run history').press('Enter')
  assert.equal(await search.inputValue(),'Build')
  assert.equal(await field('Filter by task').inputValue(),'sort')
  assert.equal(await field('Filter by status').inputValue(),'passed')
  assert.equal((await labels()).at(-1),build(count - 1))
  assert.equal(await page.locator('main').evaluate(el => el.scrollTop),top)
  assert.ok(await opener.evaluate(el => el === document.activeElement))
  assert.ok(await button('Compare selected').isEnabled())
  await picker.press('End')
  await rows.first().getByRole('button',{name:/Options for/}).click()
  await page.getByRole('menuitem',{name:'Delete run'}).click()
  await click('Cancel',ctx.dialog())
  assert.deepEqual(await labels(),[build(count)])
  await rows.first().getByRole('button',{name:/Options for/}).click()
  await page.getByRole('menuitem',{name:'Delete run'}).click()
  await click('Delete run',ctx.dialog())
  await page.getByText(build(count - 1),{exact:true}).waitFor()
  assert.equal(await rows.count(),20)
  assert.ok(await button('Next runs').isDisabled())
  assert.ok(await button('Compare selected').isDisabled())
  assert.equal((await session()).history.some(r => r.id === 'build-' + count),false)
  // Deletion clamped the page. Completing a run must not send the user back to the old page.
  const task=(await session()).workspace.tasks.find(t=>t.id==='sort')
  task.processes=[{...task.processes[0],command:'{{node}}',args:['-e','process.exit(0)']}]
  task.options={...task.options,iterations:1,warmups:0}
  const completed=await ctx.execute(task,'Build completed in background')
  assert.equal(completed.failed,0)
  await page.waitForFunction(()=>!document.querySelector('[aria-label="Next runs"]')?.disabled)
  assert.equal(await picker.inputValue(),String(count/20-1))
  // The minimum follows the work area on a small display.
  await ctx.app.evaluate(({BrowserWindow}) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setMinimumSize(720,540)
    win.setContentSize(720,540)
  })
  await page.waitForFunction(() => innerWidth === 720 && innerHeight === 540)
  assert.ok(await picker.evaluate(async el => {
    await document.fonts.ready
    const style = getComputedStyle(el)
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.font = [style.fontWeight,style.fontSize,style.fontFamily].join(' ')
    const space = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    return ctx.measureText(el.selectedOptions[0].text).width <= space
  }), 'The last page number must fit')
  // Open an off-page run from quick search and make the return survive a restart.
  await picker.press('Home')
  await click('Find tasks and runs')
  await field('Search tasks').fill(build(count - 1))
  await field('Search tasks').press('Enter')
  const reportLabel = page.locator('.report-strip').getByText(build(count - 1))
  await reportLabel.waitFor()
  assert.ok(await reportLabel.evaluate(el => el.scrollWidth <= el.clientWidth))
  const restarted = await launch()
  await button('Back to run history').press('Enter')
  const focused = restarted.locator('.history-name:focus')
  assert.equal(await focused.locator('small').innerText(),build(count - 1))
  assert.ok(await focused.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return rect.top >= el.closest('main').getBoundingClientRect().top && rect.bottom <= innerHeight
  }))
  await click('Sorting algorithms',restarted.locator('aside'))
  await click('Task options')
  await restarted.getByRole('menuitem',{name:'Task history'}).click()
  assert.equal(await field('Search history').inputValue(),'')
  assert.equal(await field('History page').inputValue(),'0')
  assert.equal(await restarted.locator('.history-selection').count(),0)
  console.log('Verified history paging, whole-history search, A/B order, report return and deletion')
},{isolatedReleases:true})
