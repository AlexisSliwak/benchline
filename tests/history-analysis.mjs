import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyHistoryAnalysis() {
  return exercise(async ctx => {
    const {session,close,launch,data,field,button,click} = ctx
    const example = (await session()).history.find(r => r.taskId === 'sort')
    await close()
    const runs = join(data,'workspace','runs')
    const source = join(runs,example.id)
    const config = JSON.parse(await readFile(join(source,'config.json'),'utf8'))
    const original = config.task.processes.find(p => p.selected)
    const samples = (await readFile(join(source,'samples.ndjson'),'utf8')).trim().split('\n')
      .map(line => JSON.parse(line)).filter(s => s.processId === original.id)
    const names = ['Same','Small increase','Big increase','Quicker','Incomplete']
    async function save(id,baseline) {
      const folder = join(runs,id)
      await mkdir(folder)
      const startedAt = baseline ? new Date(2024,2,9,23,59).getTime() : new Date(2024,2,10,0,1).getTime()
      const info = {...example,id,example:false,label:'Analysis',startedAt,processes:names.length,
        endedAt:startedAt + example.endedAt - example.startedAt}
      const processes = names.map((name,i) => ({...original,id:'test-' + i,
        name:baseline && i === 1 ? 'Previously named' : name,args:['private-test-arg']}))
      const rows = processes.flatMap(({id:processId},i) => samples.map(s => ({
        ...s,processId,wallMs:baseline ? 10 : [10,12,20,8,15][i]
      })).filter(s => baseline || i !== 4 || s.warmup || s.iteration !== 1))
      await writeFile(join(folder,'info.json'),JSON.stringify(info))
      await writeFile(join(folder,'config.json'),JSON.stringify({...config,task:{...config.task,processes}}))
      await writeFile(join(folder,'samples.ndjson'),rows.map(row => JSON.stringify(row)).join('\n') + '\n')
    }
    await save('early',true)
    await save('late',false)
    await save('duplicate',false)
    await launch()
    const resize = async (w,h) => {
      await ctx.app.evaluate(({BrowserWindow},[w,h]) => {
        const win = BrowserWindow.getAllWindows()[0]
        win.setMinimumSize(720,540)
        win.setContentSize(w,h)
      },[w,h])
      await ctx.page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h,[w,h])
    }
    await resize(720,540)
    await click('Run history',ctx.page.locator('aside'))
    const history = () => ctx.page.locator('.history-table tbody tr')
    const row = id => history().filter({has:ctx.page.locator('[data-run="' + id + '"]')})
    await field('Search history').fill('analysis')
    await row('early').getByRole('checkbox').press('Space')
    await button('Filter by date').press('Enter')
    assert.ok(await field('Run date').evaluate(el => el === document.activeElement))
    await field('Run date').fill('2024-03-10')
    assert.equal(await history().count(),2)
    await row('late').getByRole('checkbox').press('Space')
    await field('Run date').fill('2024-03-11')
    await ctx.page.getByText('No matching runs',{exact:true}).waitFor()
    assert.ok(await button('Compare selected').isEnabled())
    await field('Run date').fill('2024-03-09')
    assert.ok(await row('early').getByRole('checkbox').isChecked())
    await close()
    const page = await launch()
    await resize(720,540)
    assert.equal(await field('Run date').inputValue(),'2024-03-09')
    assert.equal(await field('Search history').inputValue(),'analysis')
    assert.equal(await history().count(),1)
    await click('Clear date filter')
    assert.equal(await history().count(),3)
    await row('late').getByRole('button',{name:/Options for/}).click()
    await page.getByRole('menuitem',{name:'Show runs on 2024-03-10'}).click()
    assert.equal(await field('Run date').inputValue(),'2024-03-10')
    assert.equal(await history().count(),2)
    await click('Clear filters')
    assert.equal(await field('Run date').count(),0)
    await click('Compare selected')
    await page.locator('.compare-row').first().waitFor()
    assert.equal(await field('Run A').inputValue(),'early')
    assert.equal(await field('Run B').inputValue(),'late')
    const options = await field('Run B').locator('option').allTextContents()
    assert.equal(new Set(options).size,options.length)
    const rows = page.locator('.compare-row')
    const processes = () => rows.locator('td:first-child b').allInnerTexts()
    assert.deepEqual(await processes(),names)
    assert.ok(!(await page.locator('.comparison').innerText()).includes('private-test-arg'))
    await button('Slower 2').press('Enter')
    assert.deepEqual(await processes(),names.slice(1,3))
    const sort = button('Change from A')
    await sort.press('Enter')
    assert.deepEqual(await processes(),[names[2],names[1]])
    await sort.press('Enter')
    assert.deepEqual(await processes(),names.slice(1,3))
    await sort.press('Enter')
    assert.equal(await page.locator('.comparison [aria-sort]').count(),0)
    await click('Unavailable 1')
    assert.deepEqual(await processes(),['Incomplete'])
    assert.equal(await rows.locator('.compare-reason').innerText(),'B · Incomplete iterations')
    await click('All 5')
    const query = field('Search compared processes')
    await query.fill('Previously')
    assert.deepEqual(await processes(),[names[1]])
    assert.equal(await rows.locator('.comparison-former').innerText(),'A · Previously named')
    await query.fill('private-test-arg')
    await page.locator('.comparison-none').waitFor()
    await query.press('Escape')
    assert.deepEqual(await processes(),names)
    await click('More metrics')
    await page.getByRole('menuitem',{name:'Throughput',exact:true}).click()
    await click('Slower 2')
    await sort.press('Enter')
    await query.fill('Previously')
    assert.deepEqual(await processes(),[names[1]])
    for (const [side,name] of [['A','Previously named'],['B',names[1]]]) {
      const inspect = rows.getByRole('button',{name:new RegExp('^Inspect ' + side + ' · ' + name)})
      await inspect.press('Enter')
      await page.getByRole('dialog',{name,exact:true}).waitFor()
      assert.equal(await button('Edit process').count(),0)
      assert.equal(await field('Statistics metric').inputValue(),'throughput')
      await click('Done')
      assert.ok(await inspect.evaluate(el => el === document.activeElement))
      assert.equal(await query.inputValue(),'Previously')
      assert.equal(await page.locator('.comparison th[aria-sort]').getAttribute('aria-sort'),'descending')
      assert.equal(await button('Slower 1').getAttribute('aria-pressed'),'true')
    }
    await click('Swap runs')
    await page.locator('.comparison-none').waitFor()
    await click('Faster 1')
    assert.deepEqual(await processes(),['Previously named'])
    await query.press('Escape')
    await click('All 5')
    for (const size of [[720,540],[980,660],[1366,768]]) {
      await resize(...size)
      const clipped = await page.evaluate(() => [...document.querySelectorAll(
        'main,.comparison,.comparison th,.comparison-filters,.comparison-filters button,.comparison-reading'
      )].filter(el => el.scrollWidth > el.clientWidth).map(el => el.tagName + ' ' + el.className))
      assert.deepEqual(clipped,[],size.join(' × '))
    }
    console.log('Verified saved date filters, comparison search, sorting and read-only sample inspection')
  },{isolatedReleases:true})
}
