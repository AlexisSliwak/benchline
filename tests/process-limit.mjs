import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyProcessLimit() {
  return exercise(async ctx => {
    const {button, click, dialog, field, launch, pick, session} = ctx
    const menu = name => ctx.page.getByRole('menuitem',{name,exact:true})
    const savedTask = async () => (await session()).workspace.tasks.at(-1)
    const rows = () => ctx.page.locator('.process-table tbody tr').count()
    const {workspace,history} = await session()
    const template = workspace.tasks[0]
    const spec = {...template.processes[0],command:'echo',args:[]}
    const processes = Array.from({length:99},(_,i)=>({...spec,id:'p'+i,name:'Program '+(i+1),selected:i!==0}))
    const file = join(ctx.data,'task.json')
    await writeFile(file,JSON.stringify({...template,name:'Process limit',processes}))
    await pick(file)
    await click('New task')
    await click('Import JSON')
    await click('Import task')
    await click('Add process')
    await field('Process name').fill('Last slot')
    await field('Executable').fill('echo')
    await click('Add process',dialog())
    await dialog().waitFor({state:'hidden'})
    const full = await savedTask()
    assert.equal(full.processes.length,100)
    assert.equal(full.processes.at(-1).name,'Last slot')

    // Unselected processes still occupy a slot. Block both ways to create a draft.
    async function checkBlocked() {
      assert.equal(await dialog().count(),0,'A full task should not open a new process editor')
      assert.match(await ctx.page.getByRole('status').innerText(),/100 processes.*delete/i)
      await click('Dismiss message')
      assert.equal(await rows(),100)
      assert.equal(await button('Retry saving').count(),0)
      const current = await session()
      assert.equal(current.draft,undefined)
      assert.deepEqual(current.workspace.tasks.at(-1),full)
    }
    await button('Add process').press('Enter')
    await checkBlocked()
    await click('Program 1 options')
    await menu('Duplicate process').click()
    await checkBlocked()
    await click('Undo task edit')
    assert.equal(await rows(),99)
    await click('Redo task edit')
    assert.deepEqual(await savedTask(),full)
    await click('Edit Program 1 setup')
    await field('Process name').fill('Renamed')
    await click('Save changes',dialog())
    await click('Program 2 options')
    await menu('Delete process').click()
    await click('Delete process',dialog())
    assert.equal(await rows(),99)
    await click('Renamed options')
    await menu('Duplicate process').click()
    await click('Add process',dialog())
    const saved = await savedTask()
    assert.equal(saved.processes.length,100)
    assert.equal(saved.processes[0].name,'Renamed')
    assert.equal(saved.processes.at(-1).name,'Renamed copy')

    const extra = {...spec,id:'extra',name:'Recovered'}
    await writeFile(file,JSON.stringify({...saved,processes:[...saved.processes,extra]}))
    await assert.rejects(ctx.page.evaluate(()=>window.benchline.importTask()),/100 processes/)

    // A previous version could leave an unfinished 101st process on disk.
    const draft = {type:'process',taskId:saved.id,fresh:true,codes:'0',
      spec:extra,taskInput:{type:'text',value:'Unfinished input'}}
    await ctx.page.evaluate(draft=>window.benchline.saveDraft(draft),draft)
    await launch()
    await dialog().getByText(/Recovered unsaved changes/).waitFor()
    assert.match(await dialog().getByRole('alert').innerText(),/100 processes/i)
    assert.ok(await button('Add process',dialog()).isDisabled())
    await ctx.page.keyboard.press('Escape')
    await click('Keep editing')
    await launch()
    assert.equal(await field('Process name').inputValue(),'Recovered')
    assert.deepEqual((await session()).draft,draft)
    assert.deepEqual(await savedTask(),saved)
    await click('Cancel',dialog())
    await click('Discard changes')
    await dialog().waitFor({state:'hidden'})
    const final = await session()
    assert.equal(final.draft,undefined)
    assert.deepEqual(final.history,history)
    assert.equal(await rows(),100)
    assert.equal(await button('Retry saving').count(),0)
    console.log('Verified process limits, undo, redo and recovery at capacity')
  },{isolatedReleases:true})
}
