import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

// Saved JSON stays out of the page until explicitly opened, and leaves again when closed.
export async function verifySavedConfiguration({page,click,dialog,session,file,original}) {
  const before = await session()
  const large = 'large saved input '.repeat(60000)
  const task = {...original.task,id:'saved-configuration',name:'Saved configuration',
    processes:original.task.processes.map((p,i)=>i ? p : {...p,stdin:{type:'text',value:large}})}
  const [first,second] = task.processes
  assert.ok(original.samples.filter(s=>s.processId===first.id).length>2)
  const importReport = async (label,saved) => {
    await writeFile(file,JSON.stringify({...original,example:false,label,task:saved,taskId:saved.id,name:saved.name}))
    await click('Settings')
    await click('Data & backups',dialog())
    await click('Import run report')
    await click('Add to history',dialog())
    // The previous report stays visible until the imported one opens.
    await page.locator('.report-strip').getByText(label,{exact:true}).waitFor()
    await page.locator('.facts').waitFor()
    const info = (await session()).history.find(r=>r.label===label)
    assert.ok(info,label+' must be in history')
    return page.evaluate(id=>window.benchline.getRun(id),info.id)
  }
  await importReport('Small saved input',{...task,processes:[{...first,stdin:{type:'text',value:'small saved input'}},...task.processes.slice(1)]})
  const run = await importReport('Large saved input',task)
  const facts = page.locator('.facts')
  const json = facts.locator('details').filter({hasText:'Full configuration as JSON'})
  assert.equal(await page.locator('pre').count(),0)
  assert.doesNotMatch(await page.locator('main').textContent(),/large saved input/)
  await facts.locator('summary').first().press('Enter')
  await json.waitFor()
  assert.equal(await json.locator('pre').count(),0)
  const summary = json.locator('summary')
  await summary.press('Space')
  const text = await json.locator('pre').textContent()
  assert.equal(text,JSON.stringify({machine:run.machine,task:run.task},null,2))
  assert.ok(await summary.evaluate(el=>el===document.activeElement))
  await summary.press('Enter')
  await json.locator('pre').waitFor({state:'detached'})
  assert.ok(await summary.evaluate(el=>el===document.activeElement))

  const inspect = async (spec,rest) => {
    await page.getByRole('button',{name:'Inspect '+spec.name,exact:true}).click()
    const inspector = dialog()
    const saved = inspector.locator('details.snapshot')
    await saved.waitFor()
    assert.equal(await saved.locator('pre').count(),0)
    await rest(inspector,saved,async()=>{
      await saved.locator('summary').press('Enter')
      assert.equal(await saved.locator('pre').textContent(),JSON.stringify(spec,null,2))
    })
    await page.keyboard.press('Escape')
    await inspector.waitFor({state:'hidden'})
  }
  await inspect(first,async(inspector,saved,open)=>{
    assert.doesNotMatch(await inspector.textContent(),/large saved input/)
    const chooser = inspector.getByLabel('Selected sample',{exact:true})
    const step = async name => {
      const old = await chooser.inputValue()
      await inspector.getByRole('button',{name,exact:true}).click()
      assert.notEqual(await chooser.inputValue(),old)
    }
    await step('Next sample')
    assert.equal(await saved.locator('pre').count(),0)
    await open()
    await step('Next sample')
    await step('Previous sample')
    assert.equal(await saved.locator('pre').textContent(),JSON.stringify(first,null,2))
    await saved.locator('summary').press('Space')
    await saved.locator('pre').waitFor({state:'detached'})
    await step('Previous sample')
    assert.equal(await saved.locator('pre').count(),0)
    await open()
  })
  // Each process and report shows its own record, closed again on arrival.
  await inspect(second,async(inspector,saved,open)=>{
    await open()
    assert.doesNotMatch(await saved.textContent(),/large saved input/)
  })
  await summary.press('Space')
  await json.locator('pre').waitFor()
  await page.getByRole('button',{name:'Choose a saved run',exact:true}).click()
  await page.getByRole('menuitem',{name:/^Small saved input/}).click()
  await page.locator('.report-strip').getByText('Small saved input',{exact:true}).waitFor()
  assert.equal(await page.locator('pre').count(),0)
  await facts.locator('summary').first().press('Enter')
  await summary.press('Enter')
  const small = JSON.parse(await json.locator('pre').textContent())
  assert.equal(small.task.processes[0].stdin.value,'small saved input')
  assert.doesNotMatch(await page.locator('main').textContent(),/large saved input/)

  const after = await session()
  assert.deepEqual(after.workspace,before.workspace)
  assert.equal(after.live,null)
  assert.equal(after.history.length,before.history.length+2)
  console.log('Kept saved report and process JSON out of the page until opened, across samples and reports')
}
