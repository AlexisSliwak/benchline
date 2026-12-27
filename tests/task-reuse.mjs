import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export function verifyTaskReuse() {
  return exercise(async ctx=>{
    const {click,field,button,launch,session,dialog}=ctx
    const {workspace,history}=await session()
    const original=workspace.tasks[0]
    original.overrides=['iterations','keep','units']
    original.options.iterations=42
    original.options.keep='errors'
    original.preview=false
    original.processes[1].selected=false
    original.processes[1].name=original.processes[0].name
    const last=workspace.tasks.at(-1)
    last.name='T'.repeat(120)
    last.processes[0].name='P'.repeat(120)
    await ctx.page.evaluate(w=>window.benchline.save(w),workspace)
    await launch()
    await ctx.app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    const browse=async()=>{
      await click('New task')
      await click('Templates')
      await field('Template source').selectOption('mine')
    }
    await browse()
    const filter=field('Find a task to copy')
    await filter.fill('TTTT')
    assert.ok(await dialog().evaluate(el=>[el,...el.querySelectorAll('.modal-top,.modal-actions,.modal-body,.template-browser,nav,section')].every(part=>part.scrollWidth<=part.clientWidth+1)))
    await filter.fill('no matches')
    assert.ok(await button('Use template').isDisabled())
    await filter.press('Escape')
    assert.equal(await filter.inputValue(),'')
    await filter.fill('algorithms sort')
    await filter.press('ArrowDown')
    assert.ok(await button(original.name,dialog()).evaluate(el=>el===document.activeElement))
    await click('Selected only')
    const include=i=>dialog().getByLabel('Include '+original.processes[i].name+' · Row '+(i+1),{exact:true})
    assert.ok(!await include(1).isChecked())
    assert.ok(await include(0).isChecked())
    assert.ok(await include(0).evaluate(el=>getComputedStyle(el).appearance!=='none'))
    await include(1).check()
    await include(0).locator('..').locator('strong').click()
    assert.ok(!await include(0).isChecked())
    assert.equal((await session()).draft,undefined)
    await click('Use template')
    const {draft}=await session()
    const copy=draft.task
    assert.notEqual(copy.id,original.id)
    assert.equal(copy.name,original.name+' copy')
    assert.equal(copy.processes.length,original.processes.length-1)
    copy.processes.forEach((p,i)=>{
      assert.notEqual(p.id,original.processes[i+1].id)
      assert.deepEqual({...p,id:original.processes[i+1].id},original.processes[i+1])
    })
    assert.deepEqual({...copy,processes:original.processes,id:original.id,name:original.name},original)
    await launch()
    assert.deepEqual((await session()).draft,draft)
    await click('Create task')
    await dialog().waitFor({state:'hidden'})
    assert.deepEqual((await session()).workspace.tasks,[...workspace.tasks,copy])
    await click('Undo task edit')
    await browse()
    await click('Setup only')
    await click('Use template')
    assert.deepEqual((await session()).draft.task.processes,[])
    await click('Create task')
    await dialog().waitFor({state:'hidden'})
    const after=await session()
    assert.deepEqual(after.workspace.tasks.slice(0,-1),workspace.tasks)
    assert.deepEqual(after.workspace.tasks.at(-1).processes,[])
    assert.deepEqual(after.history,history)
    assert.equal(after.live,null)
    console.log('Copied selected processes or setup alone into independent recoverable drafts without running commands')
  },{isolatedReleases:true})
}
