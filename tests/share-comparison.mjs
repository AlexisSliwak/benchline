import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyShareComparison() {
  return exercise(async ({app,page,session,dialog,field,button,click,data,pick})=>{
    await app.evaluate(({clipboard,BrowserWindow})=>{
      globalThis.copies=[]
      clipboard.writeText=text=>{globalThis.copies.push(text)}
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    const copies=()=>app.evaluate(()=>globalThis.copies)
    const example=(await session()).history.find(r=>r.taskId==='sort')
    const run=await page.evaluate(id=>window.benchline.getRun(id),example.id)
    run.example=false
    run.label='Private new build'
    run.task.measurements=[{id:'secret',name:'Private score',unit:'pts',source:'result',format:'number',selector:'',min:'',max:''}]
    const [first,second,,last]=run.task.processes
    first.name='=SUM(1,2)\tPrivate first'
    second.name='Private second'
    first.args.push('secret-arg')
    for (const s of run.samples) {
      s.reported={secret:987654321}
      s.wallMs*=s.processId===first.id ? 1.3 : s.processId===second.id ? 1.5 : 0.9997
    }
    run.samples.find(s=>s.processId===last.id && s.warmup).errors=['secret-failure']
    run.failed=1
    const file=join(data,'candidate.json')
    await writeFile(file,JSON.stringify(run))
    await pick(file)
    await click('Settings')
    await click('Data & backups')
    await click('Import run report')
    await click('Add to history')
    await page.locator('.report-strip').getByText(run.label,{exact:true}).waitFor()
    const before=await session()
    await click('Compare')
    const rows=page.locator('.compare-row')
    await rows.first().waitFor()
    assert.equal(await field('Run A').inputValue(),example.id)
    const minimum=field('Minimum change (%)')
    const share=button('Share comparison')
    await field('Statistic').selectOption('median')
    assert.match(await rows.nth(2).innerText(),/-0\.03%/)
    for (const invalid of ['-1','1e9','..']) {
      await minimum.fill(invalid)
      assert.equal(await minimum.getAttribute('aria-invalid'),'true')
      assert.ok(await share.isDisabled())
    }
    await minimum.press('Escape')
    assert.equal(await minimum.inputValue(),'')
    await minimum.fill('20,5')
    assert.equal(await rows.count(),2)
    assert.match(await page.locator('.comparison').innerText(),/1 process hidden because no percentage is available/)
    await click('Slower 2')
    await field('Search compared processes').fill('private')
    await click('Change from A')
    assert.equal(await rows.first().locator('b').innerText(),second.name)
    assert.ok(await page.locator('.comparison-filters').evaluate(el=>el.scrollWidth<=el.clientWidth && el.clientHeight<100))
    await share.press('Enter')
    const markdown=field('Markdown summary')
    const text=await markdown.inputValue()
    assert.match(text,/Median · Execution time · 2 of 4 processes/)
    assert.match(text,/A uses example data/)
    assert.match(text,/20.5% or more/)
    assert.match(text,/Slower only/)
    assert.match(text,/Name filter applied/)
    assert.match(text,/Process 2.*\+50.00%/)
    assert.ok(text.indexOf('Process 2')<text.indexOf('Process 1'))
    assert.doesNotMatch(text,/Private|secret|987654321|SUM|Sort|Process [34]/i)
    assert.equal(await field('Summary metric').count(),0)
    await page.keyboard.press('Control+h')
    assert.equal(await dialog().getAttribute('aria-modal'),'true')
    assert.deepEqual(await copies(),[])
    await click('Copy Markdown')
    await dialog().getByText('Copied',{exact:true}).waitFor()
    assert.deepEqual(await copies(),[text])
    await field('Summary format').selectOption('tsv')
    await dialog().getByRole('switch',{name:'Include process names'}).click()
    const tsv=field('TSV summary')
    const named=await tsv.inputValue()
    assert.match(named,/Slower only/)
    assert.match(named,/Name filter applied/)
    assert.match(named,/\n'=SUM\(1,2\) Private first\t/)
    assert.doesNotMatch(named,/Private new build|secret|987654321/)
    const sheet=dialog().getByRole('region',{name:'Spreadsheet preview'})
    assert.equal(await sheet.locator('tr').evaluateAll(rows=>rows.map(r=>Array.from(r.cells,c=>c.textContent).join('\t')).join('\n')),named)
    assert.ok(await dialog().evaluate(el=>[el,...el.querySelectorAll('.modal-body,.summary-options,.modal-actions')].every(e=>e.scrollWidth<=e.clientWidth)))
    await click('Copy TSV')
    await dialog().getByText('Copied',{exact:true}).waitFor()
    assert.deepEqual(await copies(),[text,named])
    await page.keyboard.press('Escape')
    await dialog().waitFor({state:'hidden'})
    assert.ok(await share.evaluate(el=>el===document.activeElement))
    await share.click()
    assert.equal(await markdown.inputValue(),text,'Process names default to hidden each time')
    await field('Summary format').selectOption('tsv')
    await app.evaluate(({clipboard})=>{clipboard.writeText=()=>{throw Error('Unavailable')}})
    await click('Copy TSV')
    await dialog().getByText(/The text is selected/).waitFor()
    assert.ok(await tsv.evaluate(el=>el===document.activeElement && el.selectionStart===0 && el.selectionEnd===el.value.length))
    await click('Done')
    await minimum.fill('60')
    assert.ok(await share.isDisabled())
    await click('Clear filters')
    assert.equal(await minimum.inputValue(),'')
    assert.equal(await rows.count(),4)
    await click('Unavailable 1')
    await share.click()
    assert.match(await markdown.inputValue(),/B · Warmup failed/)
    assert.doesNotMatch(await markdown.inputValue(),/secret/)
    await click('Done')
    await click('More metrics')
    await page.getByRole('menuitem',{name:/Private score/}).click()
    assert.ok(await share.isDisabled())
    assert.match(await page.locator('.comparison').innerText(),/Custom readings stay private/)
    assert.deepEqual(await copies(),[text,named])
    const after=await session()
    assert.deepEqual(after.workspace,before.workspace)
    assert.deepEqual(after.history,before.history)
    console.log('Verified comparison thresholds, filtered private Markdown and TSV, explicit copy and fallback')
  })
}
