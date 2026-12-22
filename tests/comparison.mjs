import assert from 'node:assert/strict'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyComparison() {
  return exercise(async ({app,page,button,click,data,execute,pick,session}) => {
    const task = (await session()).workspace.tasks[0]
    task.checks = []
    task.options = {...task.options,iterations:3,warmups:1}
    task.processes = task.processes.slice(0,2).map((p,i) => ({
      ...p, name:i ? 'Complete' : 'Partial', command:'{{node}}',
      args:['-e',i ? 'process.exit(0)' : 'process.exit(+process.argv[1] > 1 ? 1 : 0)','{{iteration}}'],
      exitCodes:[0,1]
    }))
    const a = await execute(task,'Baseline')
    task.processes[0].exitCodes = [0]
    const b = await execute(task,'Comparison')
    assert.equal(a.failed,0)
    assert.equal(b.failed,2)
    await page.locator('.toast.error',{hasText:'2 failed executions'})
      .getByRole('button',{name:'Dismiss message'}).click()
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(980,660))
    await page.waitForFunction(() => innerWidth === 980 && innerHeight === 660)
    await click('Compare runs',page.locator('aside'))
    const partial = page.locator('.compare-row').filter({hasText:'Partial'})
    const complete = page.locator('.compare-row').filter({hasText:'Complete'})
    await partial.waitFor()
    assert.equal(await partial.locator('td').nth(3).innerText(),'—')
    const checkPartial = async (side,counts) => {
      const values = await partial.locator('.number').allInnerTexts()
      assert.match(values[0],/ ms$/)
      assert.match(values[1],/ ms$/)
      assert.deepEqual(values.slice(2),['—','—'])
      assert.deepEqual(await partial.locator('small').allInnerTexts(),counts)
      assert.equal(await partial.locator('.compare-reason').innerText(),side + ' · 2 failed iterations')
      assert.equal(await partial.locator('.delta-axis,.good,.red').count(),0)
    }
    await checkPartial('B',['3/3 samples','1/3 samples'])
    assert.deepEqual(await complete.locator('small').allInnerTexts(),['3/3 samples','3/3 samples'])
    assert.match(await complete.locator('.delta').innerText(),/%/)
    assert.equal(await complete.locator('.delta-axis').count(),1)
    assert.ok(await page.locator('.comparison').evaluate(el => [el,...el.querySelectorAll('th,td,small,.compare-reason')]
      .every(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().bottom <= innerHeight)))
    await button('Swap runs').press('Enter')
    await partial.waitFor()
    assert.equal(await page.getByLabel('Run A',{exact:true}).inputValue(),b.id)
    assert.equal(await page.getByLabel('Run B',{exact:true}).inputValue(),a.id)
    await checkPartial('A',['1/3 samples','3/3 samples'])


    // Keep an open comparison usable while visiting its reports. Once we leave, reopen from disk.
    const configs = [a,b].map(run => join(data,'workspace','runs',run.id,'config.json'))
    for (const path of configs) await rename(path,path+'.away')
    for (const [side,label] of [['A','Comparison'],['B','Baseline']]) {
      await click('Open run ' + side)
      await page.locator('.report-strip').getByText(label,{exact:true}).waitFor()
      await click('Back to comparison')
      await page.locator('.compare-row,.run-pair .issue').first().waitFor()
      assert.equal(await page.locator('.run-pair .issue').count(),0,'Returning should keep both open reports')
      await checkPartial('A',['1/3 samples','3/3 samples'])
      assert.ok(await button('Open run ' + side).evaluate(el=>el===document.activeElement))
    }
    await click('Run history',page.locator('aside'))
    await click('Compare runs',page.locator('aside'))
    await page.locator('.run-pair .issue').nth(1).waitFor()
    assert.equal(await page.locator('.compare-row').count(),0,'An unrelated visit must read the files again')
    for (const path of configs) await rename(path+'.away',path)
    await click('Open run B')
    await page.locator('.report-strip').getByText('Baseline',{exact:true}).waitFor()
    assert.equal(await page.locator('.toast.error').count(),0,'A successful retry must not surface an old read error')
    await click('Back to comparison')
    await partial.waitFor()
    await checkPartial('A',['1/3 samples','3/3 samples'])

    // An imported interruption can have completed samples and no error message.
    const getRun = id => page.evaluate(id => window.benchline.getRun(id),id)
    const statuses = {Baseline:'Passed',Comparison:'2 errors'}
    const importRun = async (run,label,status,notice) => {
      const path = join(data,label + '.json')
      await writeFile(path,JSON.stringify({...run,label}))
      await pick(path)
      await click('Settings')
      await click('Data & backups')
      await click('Import run report')
      await click('Add to history')
      const strip = page.locator('.report-strip').filter({hasText:label})
      await strip.waitFor()
      assert.equal(await strip.locator('.status').innerText(),status)
      assert.deepEqual(await page.locator('.run-notice strong').allInnerTexts(),notice ? [notice] : [])
      assert.equal(await button('Inspect error').count(),run.failed ? 1 : 0)
      statuses[label] = status
    }
    const failed = await getRun(b.id)
    const compact = await page.evaluate(id=>window.benchline.getRun(id,'compact'),b.id)
    assert.equal(typeof compact.samples,'string')
    assert.deepEqual({...compact,samples:JSON.parse(compact.samples)},failed)
    await assert.rejects(page.evaluate(id=>window.benchline.getRun(id,'raw'),b.id),/This run could not be opened/)
    await assert.rejects(page.evaluate(()=>window.benchline.getRun('../bad','compact')),/This run could not be opened/)
    await importRun({...await getRun(a.id),state:'interrupted'},'Recovered','Interrupted')
    await importRun({...failed,state:'interrupted'},'Broken','Interrupted · 2 errors','Benchmark interrupted · 2 failed executions')
    await importRun({...failed,state:'interrupted',error:'Benchline closed'},'Crashed','Interrupted · 2 errors','Benchline closed')
    await importRun({...failed,state:'stopped'},'Halted','Stopped · 2 errors','Benchmark stopped · 2 failed executions')
    await importRun(failed,'Failed','2 errors','Completed · 2 failed executions')
    await click('Run history',page.locator('aside'))
    for (const [name,status] of Object.entries(statuses)) {
      const row = page.locator('.history-table tbody tr').filter({has:page.locator('small',{hasText:new RegExp('^' + name + '$')})})
      assert.equal(await row.locator('.status').innerText(),status)
    }
    for (const size of [[1366,768],[1200,760],[800,600]]) {
      await app.evaluate(({BrowserWindow},size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),size)
      await page.waitForFunction(width => innerWidth === width,size[0])
      assert.ok(await page.locator('.history-table .status').evaluateAll(all => all.every(s =>
        s.getBoundingClientRect().right <= s.closest('td').getBoundingClientRect().right + .5)),'History statuses fit at ' + size.join('x'))
    }
    const recovered = (await session()).history.find(r => r.label === 'Recovered')
    await click('Compare runs',page.locator('aside'))
    await page.getByLabel('Run B',{exact:true}).selectOption(recovered.id)
    await page.getByLabel('Run A',{exact:true}).selectOption(b.id)
    await complete.locator('.compare-reason',{hasText:'B · Run interrupted'}).waitFor()
    assert.equal(await page.locator('.run-caption .status').last().innerText(),'Interrupted')
    assert.equal(await complete.locator('.compare-reason').innerText(),'B · Run interrupted')
    assert.equal(await page.locator('.compare-row .delta-axis,.compare-row .good,.compare-row .red').count(),0)
    console.log('Verified complete and partial processes side by side and after swapping runs')
  },{isolatedReleases:true})
}
