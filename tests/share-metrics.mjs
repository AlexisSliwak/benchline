import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyShareMetrics() {
  return exercise(async ({app,page,dialog,click,session,pick,data}) => {
    await app.evaluate(({clipboard}) => {
      globalThis.copies = []
      clipboard.writeText = text => { globalThis.copies.push(text) }
    })
    const copies = () => app.evaluate(() => globalThis.copies)
    const before = await session()
    const id = before.history.find(r => r.name === 'Sorting algorithms').id
    const run = await page.evaluate(id => window.benchline.getRun(id),id)
    run.example = false
    run.label = 'Private label'
    run.task.processes[0].name = '\t=SUM(1,2)\r\nPrivate name'
    run.task.measurements = [{id:'private',name:'Private rate',unit:'Private unit',source:'result',
      format:'number',selector:'',min:'',max:''}]
    for (const s of run.samples) {
      s.reported = {private:987654321}
      if (!s.warmup) s.switches = null
    }
    const sample = (index,warmup) => run.samples.find(s=>s.processId === run.task.processes[index].id && s.warmup === warmup)
    sample(0,true).errors = ['Private error']
    sample(1,false).rss = null
    run.failed = 1
    const path = join(data,'share-metrics.json')
    await writeFile(path,JSON.stringify(run))
    await pick(path)
    await click('Settings')
    await click('Data & backups')
    await click('Import run report')
    await click('Add to history')
    await page.locator('.report-strip').getByText(run.label,{exact:true}).waitFor()
    const saved = await session()
    const open = async () => {
      await click('Export run')
      await page.getByRole('menuitem',{name:'Markdown · Summary',exact:true}).click()
      await dialog().getByLabel('Markdown summary',{exact:true}).waitFor()
    }
    await open()
    const metric = dialog().getByRole('combobox',{name:'Summary metric'})
    const format = dialog().getByRole('combobox',{name:'Summary format'})
    const names = dialog().getByRole('switch',{name:'Include process names'})
    const status = dialog().getByRole('status')
    const markdown = dialog().getByLabel('Markdown summary',{exact:true})
    const tsv = dialog().getByLabel('TSV summary',{exact:true})
    const sheet = dialog().getByRole('region',{name:'Spreadsheet preview'})
    const cells = () => sheet.locator('tr').evaluateAll(rows =>
      rows.map(row => Array.from(row.cells,cell => cell.textContent).join('\t')).join('\n'))
    const original = await markdown.inputValue()
    assert.match(original,/Wall time per execution/)
    assert.doesNotMatch(await metric.innerText(),/Private|Context switches/)
    await metric.press('ArrowDown')
    assert.equal(await metric.inputValue(),'memory')
    const memory = await markdown.inputValue()
    assert.match(memory,/Mean ± SD \(MiB\)/)
    assert.match(memory,/Missing metric values/)
    assert.match(memory,/Warmup failed/)
    assert.doesNotMatch(memory,/Private|987654321/)
    await page.keyboard.press('Tab')
    assert.ok(await format.evaluate(el => document.activeElement === el))
    await page.keyboard.press('End')
    await sheet.waitFor()
    await dialog().getByRole('checkbox',{name:'95th percentile'}).click()
    await dialog().getByRole('checkbox',{name:'Variation'}).click()
    const anonymous = await cells()
    assert.match(anonymous,/^Process\tMetric\tStatus\tMean \(MiB\)\tSD \(MiB\)\tMedian \(MiB\)\tP95 \(MiB\)/)
    assert.match(anonymous,/\tVariation \(%\)\tSamples\tPlanned\tMean \/ lowest mean/)
    assert.doesNotMatch(anonymous,/Private|987654321|Sort/)
    assert.equal(anonymous.split('\n').length,5)
    assert.deepEqual(await copies(),[])

    await app.evaluate(({BrowserWindow}) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(() => innerWidth === 720 && innerHeight === 540)
    assert.ok(await sheet.evaluate(el => [...el.querySelectorAll('th,td')].every(cell => cell.scrollWidth <= cell.clientWidth + 1)),
      'Wide numeric readings and headings must stay inside their own cells')
    assert.ok(await dialog().evaluate(el => {
      const body = el.querySelector('.modal-body')
      return body.scrollHeight <= body.clientHeight && body.scrollWidth <= body.clientWidth &&
        el.querySelector('.summary-sheet').clientHeight >= 120 &&
        [...el.querySelectorAll('select,.modal-actions button')].every(node => {
          const r = node.getBoundingClientRect()
          return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= 0
        })
    }))
    await sheet.focus()
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => document.querySelector('.summary-sheet').scrollLeft > 0)
    assert.ok(await sheet.evaluate(el => el.querySelector('tbody th').getBoundingClientRect().left >= el.getBoundingClientRect().left))
    await click('View text')
    assert.equal(await tsv.inputValue(),anonymous)
    await click('View table')
    assert.equal(await cells(),anonymous)
    assert.deepEqual(await copies(),[])
    await click('Copy TSV')
    await status.getByText('Copied',{exact:true}).waitFor()
    assert.deepEqual(await copies(),[anonymous])
    await metric.selectOption('throughput')
    assert.equal(await status.innerText(),'')
    await names.click()
    const named = await cells()
    assert.match(named,/\tMean \/ highest mean\t/)
    assert.match(named,/\n'=SUM\(1,2\) Private name\tThroughput\t/)
    assert.doesNotMatch(named,/Private (error|rate|unit|label)|987654321/)
    assert.equal(named.split('\n').length,5)
    await app.evaluate(({clipboard}) => { clipboard.writeText = () => { throw Error('Unavailable') } })
    await click('Copy TSV')
    await status.getByText(/The text is selected/).waitFor()
    await tsv.waitFor()
    assert.equal(await tsv.inputValue(),named)
    assert.ok(await tsv.evaluate(el => el.readOnly && document.activeElement === el &&
      el.selectionStart === 0 && el.selectionEnd === el.value.length))
    await format.selectOption('markdown')
    assert.equal(await status.innerText(),'')
    assert.match(await markdown.inputValue(),/Relative is mean ÷ highest mean/)
    await format.selectOption('tsv')
    assert.equal(await status.innerText(),'','Revisiting the summary must not claim its text is still selected')
    await click('Done')
    await open()
    assert.equal(await names.getAttribute('aria-checked'),'false')
    assert.equal(await metric.inputValue(),'time')
    assert.equal(await markdown.inputValue(),original)
    await click('Done')
    assert.deepEqual(await copies(),[anonymous])
    const after = await session()
    assert.deepEqual(after.history,saved.history)
    assert.deepEqual(after.workspace,saved.workspace)
    assert.equal(after.live,null)
    assert.deepEqual(await app.evaluate(() => globalThis.testLinks),[])
    console.log('Shared measured built-ins and safe tab-separated summaries from a saved report')
  },{isolatedReleases:true})
}
