import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

// Means against a 100 ms baseline. The last two can never be a baseline.
const boundaries = [
  ['Base',100,'Baseline'], ['Tie',100,'1.00×'], ['Half',50,'0.50×'], ['Double',200,'2.00×'],
  ['Barely faster',99.9,'>0.99×'], ['Barely slower',100.1,'<1.01×'], ['Huge',1e300,'1.00e+298×'], ['Tiny',1e-300,'1.0e-302×'],
  ['Zero',0,'0.00×'], ['Failed',100,'—']
]

export function verifyTimeBaseline() {
  return exercise(async ({app,page,data,session,click,field,dialog,pick}) => {
    const file = join(data,'baseline.json')
    const menu = page.locator('.baseline-menu')
    const items = page.getByRole('menuitem')
    const cells = page.locator('.process-table .relative-time>span:last-child')
    const names = () => page.locator('.process-name b').allInnerTexts()
    const getRun = id => page.evaluate(id => window.benchline.getRun(id),id)
    const heading = async name => {
      await page.getByRole('columnheader',{name:'vs. ' + name,exact:true}).waitFor()
      assert.equal(await menu.innerText(),'vs. ' + name)
    }
    const compare = async (name,nth = 0) => {
      await menu.click()
      await page.getByRole('menuitem',{name:new RegExp(`^${name} \\S+ ms(?: · Row \\d+)?$`)}).nth(nth).click()
      assert.ok(await menu.evaluate(el => el === document.activeElement),'Choosing a baseline must not drop focus')
      await heading(name)
    }
    const resize = async (w,h) => {
      await app.evaluate(({BrowserWindow},size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),[w,h])
      await page.waitForFunction(width => innerWidth === width,w)
    }
    const importReport = async (run,label) => {
      await writeFile(file,JSON.stringify({...run,label}))
      await pick(file)
      await click('Settings')
      await click('Data & backups',dialog())
      await click('Import run report')
      await click('Add to history',dialog())
      await page.locator('.report-strip').getByText(label,{exact:true}).waitFor()
    }

    const example = (await session()).workspace.tasks[0]
    const program = (name,ms,code = 0) => ({name,command:'{{node}}',args:['-e',`setTimeout(()=>process.exit(${code}),${ms})`]})
    const task = {...example,name:'Baseline choice',checks:[],variables:[],options:{...example.options,iterations:1,warmups:0},
      processes:[program('Current',300),program('Candidate',10),program('Legacy',800),program('Unstable',10,1)]
        .map((p,i) => ({...example.processes[i],...p}))}
    await writeFile(file,JSON.stringify(task))
    await pick(file)
    await page.locator('.new-task').click()
    await click('Import JSON')
    await click('Import task',dialog())
    await page.getByRole('heading',{name:task.name,exact:true}).waitFor()
    const runAll = async () => {
      const previous = (await session()).history[0].id
      await click('Run benchmark')
      await page.locator('.progress-box').waitFor()
      assert.equal(await page.getByRole('columnheader',{name:/^vs\./}).count(),0,'A live run has no ranking to compare')
      await page.locator('.progress-box').waitFor({state:'hidden'})
      await page.waitForFunction(async id => (await window.benchline.load()).history[0].id !== id,previous)
      return getRun((await session()).history[0].id)
    }

    // Real executions, chosen and cleared with the keyboard.
    const real = await runAll()
    const times = ['Current','Candidate','Legacy'].map(name =>
      real.samples.find(s => s.processId === real.task.processes.find(p => p.name === name).id).wallMs)
    const against = base => times.map(ms => (ms / base).toFixed(2) + '×')
    await heading('fastest')
    assert.deepEqual(await cells.allInnerTexts(),against(times[1]).with(1,'Fastest'))
    const state = async () => {
      const {workspace,history,view} = await session()
      return {workspace,history,view,run:await getRun(real.id),summary:await page.locator('.run-summary').innerText()}
    }
    const before = await state()
    await menu.focus()
    await page.keyboard.press('Enter')
    assert.deepEqual((await items.allInnerTexts()).map(text => text.split('\n')[0]),['Fastest average','Current','Candidate','Legacy'],
      'A failed process cannot be the baseline')
    await page.keyboard.press('ArrowUp')
    assert.ok(await items.last().evaluate(el => el === document.activeElement),'Up from the heading goes to the last eligible process')
    assert.equal(await items.first().getAttribute('aria-current'),'true')
    await page.keyboard.press('Escape')
    assert.ok(await menu.evaluate(el => el === document.activeElement))
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Tab')
    assert.equal(await menu.getAttribute('aria-expanded'),'false')
    assert.equal(await page.evaluate(() => document.activeElement.innerText),'Peak memory')
    await page.keyboard.press('Shift+Tab')
    assert.ok(await menu.evaluate(el => el === document.activeElement))
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await heading('Current')
    assert.ok(await menu.evaluate(el => el === document.activeElement))
    assert.deepEqual(await cells.allInnerTexts(),against(times[0]).with(0,'Baseline'))
    assert.ok(times[1] < times[0] && times[0] < times[2])
    assert.match(await cells.nth(1).getAttribute('title'),/^Faster than Current · 0\.\d\d× its average time$/)
    assert.match(await cells.nth(2).getAttribute('title'),/^Slower than Current · [1-9][\d.]*× its average time$/)
    assert.deepEqual(await state(),before,'A baseline must not change tasks, history, the saved view, samples or the summary')
    await page.keyboard.press('Enter')
    assert.equal(await items.nth(1).getAttribute('aria-current'),'true')
    assert.equal(await page.locator('.menu [aria-current=true]').count(),1)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Escape')
    await heading('Current')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await heading('fastest')
    assert.deepEqual(await cells.allInnerTexts(),against(times[1]).with(1,'Fastest'))

    // Exact means on the report screen. Unstable now ties with Current.
    const means = [20,10,40,20]
    const exact = {...real,failed:0,startedAt:real.startedAt + 1,samples:real.samples.map(s =>
      ({...s,errors:[],wallMs:means[real.task.processes.findIndex(p => p.id === s.processId)]}))}
    await importReport({...exact,startedAt:real.startedAt - 2,state:'interrupted'},'Cut short')
    assert.equal(await page.getByRole('columnheader',{name:/^vs\./}).count(),0)
    await importReport(exact,'Exact means')
    await heading('fastest')
    assert.deepEqual(await cells.allInnerTexts(),['2.00×','Fastest','4.00×','2.00×'])
    const widths = () => page.locator('.relative-time .track>span').evaluateAll(bars => bars.map(bar => bar.style.width))
    const bars = await widths()
    await compare('Current')
    assert.deepEqual(await cells.allInnerTexts(),['Baseline','0.50×','2.00×','1.00×'])
    assert.equal(await cells.nth(3).getAttribute('title'),'Tied with Current · 1.00× its average time')
    assert.deepEqual(await widths(),bars)
    assert.ok(await page.locator('.relative-time .track').evaluateAll(tracks => tracks.every(track => {
      const area = track.getBoundingClientRect(), mark = track.querySelector('i').getBoundingClientRect()
      return Math.abs((mark.left + mark.right) / 2 - (area.left + area.right) / 2) < 1
    })),'A 20 ms baseline marks the middle of a 40 ms scale on every bar')
    await click('Avg. time')
    assert.deepEqual(await names(),['Candidate','Current','Unstable','Legacy'])
    assert.deepEqual(await cells.allInnerTexts(),['0.50×','Baseline','1.00×','2.00×'])

    const template = real.samples[0], count = boundaries.length
    const processes = boundaries.map(([name],i) => ({...real.task.processes[0],id:'p' + i,name}))
    await importReport({...real,startedAt:real.startedAt - 1,task:{...real.task,processes},processes:count,total:count,completed:count,failed:1,
      samples:boundaries.map(([name,wallMs],i) => ({...template,processId:'p' + i,wallMs,errors:name === 'Failed' ? ['Exit code'] : []}))},'Boundaries')
    await heading('fastest')
    const ratio = name => page.locator('.process-table tbody tr').filter({has:page.getByText(name,{exact:true})}).locator('td').nth(2)
    assert.equal(await ratio('Zero').innerText(),'Fastest')
    assert.equal(await ratio('Base').innerText(),'—')
    assert.equal(await ratio('Base').locator('[title]').getAttribute('title'),'Slower than the fastest · Ratio unavailable')
    await compare('Base')
    for (const [name,,text] of boundaries) assert.equal(await ratio(name).innerText(),text,name)
    await menu.click()
    assert.equal(await items.count(),count - 1,'Zero and failed processes cannot be the baseline')
    assert.equal(await items.filter({hasText:/Zero|Failed/}).count(),0)
    await page.keyboard.press('Escape')
    await compare('Tiny')
    assert.equal(await ratio('Huge').innerText(),'—','A ratio beyond the number range is not a multiple')
    await click('Choose a saved run')
    await page.getByRole('menuitem',{name:/^Exact means/}).click()
    await page.locator('.report-strip').getByText('Exact means',{exact:true}).waitFor()
    await heading('fastest')
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setMinimumSize(720,540))
    await resize(720,540)
    assert.ok(await menu.locator('span').evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
      'The default heading stays readable in the narrowest report')
    await compare('Current')
    assert.ok(await page.locator('.relative-time .track').evaluateAll(tracks => tracks.length === 4 && tracks.every(track => {
      const bar = track.getBoundingClientRect(), mark = track.querySelector('i').getBoundingClientRect()
      return bar.width > 15 && mark.left >= bar.left && mark.right <= bar.right
    })),'A narrow report must leave room for the bars and baseline markers')
    await resize(1366,881)

    // The same run on the task screen, where rows can change.
    await click(task.name,page.locator('aside'))
    await heading('fastest')
    await compare('Current')
    const chosen = ['Baseline','0.50×','2.00×','1.00×']
    assert.deepEqual(await cells.allInnerTexts(),chosen)
    await page.getByRole('checkbox',{name:'Select Current'}).click()
    await heading('Current')
    assert.deepEqual(await cells.allInnerTexts(),chosen,'The next selection must not move the baseline')
    await page.getByRole('checkbox',{name:'Select Current'}).click()
    await click('Current options')
    await page.getByRole('menuitem',{name:'Move down'}).click()
    assert.deepEqual(await names(),['Candidate','Current','Legacy','Unstable'])
    assert.deepEqual(await cells.allInnerTexts(),['0.50×','Baseline','2.00×','1.00×'])
    await click('Undo task edit')

    const rename = async (from,to) => {
      await click(`Edit ${from} setup`)
      await field('Process name').fill(to)
      await click('Save changes',dialog())
    }
    const changeCommand = async name => {
      await click(`Edit ${name} setup`)
      await click('Edit executable as text')
      await field('Executable').fill('unused-benchline-example')
      await click('Save changes',dialog())
    }
    await rename('Current','Shipping')
    await heading('Shipping')
    assert.deepEqual(await cells.allInnerTexts(),chosen)
    await click('Undo task edit')
    await heading('Current')

    // Another row can change without replacing a valid choice.
    await changeCommand('Candidate')
    await heading('Current')
    assert.deepEqual(await cells.allInnerTexts(),['Baseline','2.00×','1.00×'])
    await click('Undo task edit')
    for (const invalidate of [
      () => changeCommand('Current'),
      async () => {
        await click('Current options')
        await page.getByRole('menuitem',{name:'Delete process'}).click()
        await click('Delete process',dialog())
      }
    ]) {
      await invalidate()
      await heading('fastest')
      assert.deepEqual(await cells.allInnerTexts(),['Fastest','4.00×','2.00×'])
      await menu.click()
      assert.equal(await items.filter({hasText:'Current'}).count(),0,'An edited or deleted process cannot be the baseline')
      await page.keyboard.press('Escape')
      await click('Undo task edit')
      await heading('Current')
      assert.deepEqual(await cells.allInnerTexts(),chosen)
    }

    // Shared settings reach every row, so none can be the baseline until they match the run again.
    await click('Configure')
    await field('Iterations').fill('2')
    await click('Save changes',dialog())
    await menu.waitFor({state:'detached'})
    assert.equal(await page.getByRole('columnheader',{name:'vs. fastest',exact:true}).innerText(),'vs. fastest')
    await click('Undo task edit')
    await heading('Current')

    // Two processes share a name. The menu shows their times, and only the chosen row is the baseline.
    await rename('Candidate','Current')
    await menu.click()
    assert.deepEqual(await items.filter({hasText:'Current'}).allInnerTexts(),['Current\n20.00 ms · Row 1','Current\n10.00 ms · Row 2'])
    assert.equal(await page.locator('.menu .chosen').innerText(),'Current\n20.00 ms · Row 1')
    await page.keyboard.press('Escape')
    await compare('Current',1)
    assert.deepEqual(await cells.allInnerTexts(),['2.00×','Baseline','4.00×','2.00×'])
    await click('Undo task edit')

    // Equal names and times must still be distinguishable without relying on color.
    await rename('Unstable','Current')
    await menu.click()
    assert.deepEqual(await items.filter({hasText:'Current'}).allInnerTexts(),['Current\n20.00 ms · Row 1','Current\n20.00 ms · Row 4'])
    await page.keyboard.press('Escape')
    await compare('Current',1)
    assert.deepEqual(await cells.allInnerTexts(),['1.00×','0.50×','2.00×','Baseline'])
    await click('Undo task edit')

    // A long name fits the heading down to the smallest work area.
    const long = 'A very long implementation name '.repeat(3) + 'x'.repeat(24)
    await rename('Candidate',long)
    await compare(long)
    for (const [w,h] of [[720,540],[980,660],[1366,881]]) {
      await resize(w,h)
      await menu.scrollIntoViewIfNeeded()
      assert.ok(await menu.evaluate(el => {
        const box = el.getBoundingClientRect(), cell = el.closest('th'), area = cell.getBoundingClientRect()
        const icon = el.querySelector('svg').getBoundingClientRect()
        return cell.scrollWidth <= cell.clientWidth && box.top >= area.top && box.bottom <= area.bottom && icon.right <= area.right &&
          el.contains(document.elementFromPoint((box.left + box.right) / 2,(box.top + box.bottom) / 2))
      }),'The heading fits at ' + w + '×' + h)
    }
    await click('Undo task edit')

    // A new run starts from the fastest again, even though the chosen process ran in both.
    await compare('Current')
    await runAll()
    await heading('fastest')
    assert.ok((await cells.allInnerTexts()).includes('Fastest'))
    await compare('Legacy')
    assert.equal(await cells.nth(2).innerText(),'Baseline')
    assert.deepEqual(await getRun(real.id),before.run)
    console.log('Compared one run against a chosen baseline without changing its results, tasks or later runs')
  },{isolatedReleases:true})
}
