import assert from 'node:assert/strict'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyPlanChanges() {
  return exercise(async ctx=>{
    const {session,launch,execute,button,click,field,dialog,data}=ctx
    const {workspace}=await session()
    const task=workspace.tasks[0]
    task.checks=[]
    task.processes=task.processes.slice(0,2).map(p=>({...p,args:['-e',''],selected:true}))
    Object.assign(task.options,{warmups:0,iterations:1})
    task.overrides=Object.keys(task.options)
    await ctx.page.evaluate(w=>window.benchline.save(w),workspace)
    const matching=await execute(task,'Baseline')
    const recorded=structuredClone(task)
    recorded.processes.reverse()
    recorded.options.iterations=2
    recorded.preview=false
    recorded.processes[0].args.push('private-argument')
    recorded.processes[0].env=[{key:'HIDDEN',value:'private-environment'}]
    const different=await execute(recorded,'Recent')
    const page=await launch()
    await ctx.app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    const before=await session()
    const setup=id=>page.evaluate(id=>window.benchline.getRun(id,'setup'),id)
    assert.deepEqual(Object.keys(await setup(matching.id)).sort(),['machine','previews','task'])
    await assert.rejects(setup('../other'),/This run could not be opened/)
    await click('Run history',page.locator('aside'))
    await page.getByRole('button',{name:/Options for Baseline/}).click()
    await page.getByRole('menuitem',{name:'Save as baseline'}).click()
    await page.locator('aside .task-link').first().click()
    const diff=dialog().locator('.plan-comparison')
    const details=diff.locator('.comparison-details')
    await click('Review setup changes')
    await details.waitFor()
    assert.equal(await field('Saved setup').inputValue(),different.id,'The task notice refers to the displayed report')
    const text=await details.innerText()
    assert.match(text,/2 → 1/)
    assert.match(text,/Off → On/)
    assert.match(text,/Process 1 → 2/)
    assert.match(text,/Arguments · Environment/)
    assert.match(text,/Reordered/)
    assert.doesNotMatch(await dialog().innerText(),/private-argument|private-environment|HIDDEN/)
    assert.ok(await details.evaluate(el=>el.getBoundingClientRect().top+60 < el.closest('.modal-body').getBoundingClientRect().bottom))
    assert.ok(await diff.evaluate(el=>[el,...el.querySelectorAll('.row,dl')].every(e=>e.scrollWidth<=e.clientWidth+1)))
    await field('Run label').fill('Keep this label')
    const file=join(data,'workspace','runs',matching.id,'config.json')
    const original=await readFile(file,'utf8')
    await rename(file,file+'.held')
    await field('Saved setup').selectOption(matching.id)
    await button('Retry',diff).waitFor()
    assert.equal(await details.count(),0,'Do not show the old configuration while another report fails to load')
    assert.equal(await field('Run label').inputValue(),'Keep this label')
    await rename(file+'.held',file)
    await click('Retry',diff)
    await diff.getByText(/matches this plan/).waitFor()
    assert.ok(await field('Saved setup').evaluate(el=>el===document.activeElement))
    await field('Saved setup').selectOption(different.id)
    await details.waitFor()
    await click('Cancel',dialog())
    assert.ok(await button('Review setup changes').evaluate(el=>el===document.activeElement))

    await click('Run options')
    await page.getByRole('menuitem',{name:'Review run plan'}).click()
    assert.equal(await field('Saved setup').count(),0)
    await diff.locator('summary').click()
    await diff.getByText(/matches this plan/).waitFor()
    assert.equal(await field('Saved setup').inputValue(),matching.id,'The general plan defaults to the saved baseline')
    await click('Cancel',dialog())
    await writeFile(file,JSON.stringify({...JSON.parse(original),task:{}}))
    await assert.rejects(setup(matching.id),/This run could not be opened/)
    await writeFile(file,original)
    const after=await session()
    assert.deepEqual(after.history,before.history)
    assert.deepEqual(after.workspace,before.workspace)
    assert.deepEqual(after.draft,before.draft)
    assert.equal(after.live,null)
    console.log('Verified private plan comparisons, baseline choice, unreadable setups and label recovery')
  })
}
