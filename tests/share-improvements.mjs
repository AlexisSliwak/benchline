import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyShareImprovements() {
  return exercise(async ({app,page,dialog,click,session,pick,data}) => {
    await app.evaluate(({clipboard}) => {
      globalThis.copies = []
      clipboard.writeText = text => { globalThis.copies.push(text) }
    })
    const copies = () => app.evaluate(() => globalThis.copies)
    const id = (await session()).history.find(r=>r.name === 'Sorting algorithms').id
    const run = await page.evaluate(id=>window.benchline.getRun(id),id)
    const [first,second,third] = run.task.processes
    run.example = false
    run.label = 'Private example'
    second.name = '=SUM(1,2)\tPrivate name'
    run.samples.find(s=>s.processId === first.id && s.warmup).errors = ['Private failure']
    run.failed = 1
    for (const sample of run.samples) {
      if (sample.processId === second.id) sample.rss = null
      if (sample.processId === third.id) sample.rss = 0
      sample.faults = 0
    }
    const path = join(data,'share-baseline.json')
    await writeFile(path,JSON.stringify(run))
    await pick(path)
    await click('Settings')
    await click('Data & backups')
    await click('Import run report')
    await click('Add to history')
    await page.locator('.report-strip').getByText(run.label,{exact:true}).waitFor()
    const before = await session()
    const metric = dialog().getByRole('combobox',{name:'Summary metric'})
    const format = dialog().getByRole('combobox',{name:'Summary format'})
    const baseline = dialog().getByRole('combobox',{name:'Summary baseline'})
    const names = dialog().getByRole('switch',{name:'Include process names'})
    const markdown = dialog().getByLabel('Markdown summary',{exact:true})
    const tsv = dialog().getByLabel('TSV summary',{exact:true})
    const status = dialog().getByRole('status')
    const options = () => baseline.locator('option').allTextContents()
    const open = async () => {
      await click('Export run')
      await page.getByRole('menuitem',{name:'Markdown · Summary',exact:true}).click()
      await markdown.waitFor()
    }
    await open()
    const original = await markdown.inputValue()
    assert.deepEqual(await options(),['Lowest mean','Process 2','Process 3','Process 4','No ratios'])
    await format.press('Tab')
    assert.ok(await baseline.evaluate(el=>document.activeElement === el))
    await baseline.press('ArrowDown')
    const chosen = await markdown.inputValue()
    assert.match(chosen,/Process 2 .*Baseline/)
    assert.match(chosen,/Process 1 .*Warmup failed/)
    assert.doesNotMatch(chosen,/Private|SUM|Sort/)
    assert.deepEqual(await copies(),[])
    await click('Copy Markdown')
    await status.getByText('Copied',{exact:true}).waitFor()
    assert.deepEqual(await copies(),[chosen])
    await baseline.press('End')
    assert.equal(await status.innerText(),'')
    assert.doesNotMatch(await markdown.inputValue(),/Relative|Baseline|×/)
    assert.match(await markdown.inputValue(),/Warmup failed/)

    await baseline.selectOption({label:'Process 2'})
    await format.selectOption('tsv')
    await names.click()
    assert.ok((await options()).some(option=>option.includes('=SUM(1,2) Private name')))
    const sheet = dialog().getByRole('region',{name:'Spreadsheet preview'})
    assert.equal(await sheet.getByTitle('Baseline').textContent(),"'=SUM(1,2) Private name")
    const grid = await sheet.locator('tr').evaluateAll(rows =>
      rows.map(row=>Array.from(row.cells,cell=>cell.textContent)))
    assert.equal(grid[2][0],"'=SUM(1,2) Private name")
    assert.equal(grid[2][grid[0].indexOf('Baseline')],'Yes')
    assert.equal(grid[2][grid[0].indexOf('Mean / baseline mean')],'1')
    await click('View text')
    const named = await tsv.inputValue()
    assert.equal(named,grid.map(row=>row.join('\t')).join('\n'))
    await click('Copy TSV')
    await status.getByText('Copied',{exact:true}).waitFor()
    assert.deepEqual(await copies(),[chosen,named])
    await names.click()
    assert.doesNotMatch((await options()).join(' ') + await tsv.inputValue(),/Private|SUM|Sort/)
    assert.equal(await status.innerText(),'')

    // The chosen process has no memory readings. Only a complete positive mean can be a divisor.
    await metric.selectOption('memory')
    assert.deepEqual(await options(),['Lowest mean','Process 4','No ratios'])
    assert.equal(await baseline.inputValue(),'auto')
    assert.doesNotMatch(await tsv.inputValue(),/Mean \/|Baseline/)
    await baseline.selectOption({label:'Process 4'})
    assert.match(await tsv.inputValue(),/Mean \/ baseline mean/)
    assert.match(await tsv.inputValue(),/Missing metric values/)
    await metric.selectOption('faults')
    assert.ok(await baseline.isDisabled())
    assert.doesNotMatch(await tsv.inputValue(),/Mean \/|Baseline/)
    await metric.selectOption('throughput')
    assert.equal((await options())[0],'Highest mean')
    await baseline.selectOption({label:'Process 3'})
    await click('View table')
    await app.evaluate(({clipboard}) => { clipboard.writeText = () => { throw Error('Unavailable') } })
    await click('Copy TSV')
    await status.getByText(/The text is selected/).waitFor()
    assert.ok(await tsv.evaluate(el=>document.activeElement === el && !el.selectionStart && el.selectionEnd === el.value.length))
    await click('Done')
    await open()
    assert.equal(await markdown.inputValue(),original)
    assert.equal(await baseline.inputValue(),'auto')
    await click('Done')
    const after = await session()
    assert.deepEqual(after.history,before.history)
    assert.deepEqual(after.workspace,before.workspace)
    assert.equal(after.live,null)
    assert.deepEqual(await copies(),[chosen,named])
    assert.deepEqual(await app.evaluate(()=>globalThis.testLinks),[])
    console.log('Shared private summaries with a chosen baseline, a metric change and no ratios')
  },{isolatedReleases:true})
}
