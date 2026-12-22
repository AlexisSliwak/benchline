import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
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

    // An imported interruption can have completed samples and no error message.
    const run = await page.evaluate(id => window.benchline.getRun(id),a.id)
    const path = join(data,'interrupted.json')
    await writeFile(path,JSON.stringify({...run,label:'Recovered',state:'interrupted'}))
    await pick(path)
    await click('Settings')
    await click('Data & backups')
    await click('Import run report')
    await click('Add to history')
    await button('Run again').waitFor()
    const recovered = (await session()).history.find(r => r.label === 'Recovered')
    await click('Compare runs',page.locator('aside'))
    await page.getByLabel('Run B',{exact:true}).selectOption(recovered.id)
    await complete.waitFor()
    assert.equal(await page.locator('.run-caption .status').last().innerText(),'Interrupted')
    assert.equal(await complete.locator('.compare-reason').innerText(),'B · Run interrupted')
    assert.equal(await page.locator('.compare-row .delta-axis,.compare-row .good,.compare-row .red').count(),0)
    console.log('Verified complete and partial processes side by side and after swapping runs')
  },{isolatedReleases:true})
}
