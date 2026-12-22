import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const reverse = value => Object.fromEntries(Object.entries(value).reverse())

// Imported reports keep the key order of their file. Only recorded values should raise a warning.
export function verifyReportFields() {
  return exercise(async ({page,click,button,data,execute,pick,session}) => {
    const task = (await session()).workspace.tasks[0]
    task.checks = []
    task.options = {...task.options,iterations:1,warmups:0}
    task.processes = task.processes.slice(0,2).map((p,i) => ({...p,command:'{{node}}',args:['-e','0',String(i)],checks:[]}))
    const baseline = await execute(task,'Baseline')
    const run = await page.evaluate(id => window.benchline.getRun(id),baseline.id)
    const variants = {
      Reordered: copy => {
        copy.task = reverse({...copy.task,options:reverse(copy.task.options),processes:copy.task.processes.map(reverse)})
        copy.machine = reverse(copy.machine)
      },
      'Arguments reversed': copy => { copy.task.processes[0].args.reverse() },
      'Other platform': copy => { copy.machine = {...copy.machine,platform:'Different OS'} },
    }
    const path = join(data,'report.json')
    for (const [label,change] of Object.entries(variants)) {
      const copy = structuredClone({...run,label})
      change(copy)
      await writeFile(path,JSON.stringify(copy))
      await pick(path)
      await click('Settings')
      await click('Data & backups')
      await click('Import run report')
      await click('Add to history')
      // The previous report already shows Run again, so wait for this one.
      await page.locator('.report-strip').getByText(label,{exact:true}).waitFor()
      await button('Run again').waitFor()
    }
    const history = (await session()).history
    const id = label => history.find(r => r.label === label)?.id ?? assert.fail('Missing ' + label)
    await click('Compare runs',page.locator('aside'))
    await page.getByLabel('Comparison task',{exact:true}).selectOption(run.taskId)
    const warning = async (a,b) => {
      await page.getByLabel('Run A',{exact:true}).selectOption(a)
      await page.getByLabel('Run B',{exact:true}).selectOption(b)
      await page.locator('.compare-row').first().waitFor()
      return (await page.locator('.comparison-warning').allInnerTexts()).join('')
    }
    for (const [a,b] of [[baseline.id,id('Reordered')],[id('Reordered'),baseline.id]]) assert.equal(await warning(a,b),'')
    for (const [label,expected] of [['Arguments reversed','The task configurations differ.'],
      ['Other platform','The recorded machine or app version differs.']]) {
      assert.equal((await warning(baseline.id,id(label))).trim(),expected)
      assert.equal((await warning(id(label),id('Reordered'))).trim(),expected)
    }
    assert.equal((await warning(id('Arguments reversed'),id('Other platform'))).trim(),
      'The task configurations differ. The recorded machine or app version differs.')
    console.log('Matched imported reports regardless of key order and kept real task and machine differences visible')
  },{isolatedReleases:true})
}
