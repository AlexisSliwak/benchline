import assert from 'node:assert/strict'
import { mkdir, rename, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyDraftStart() {
  return exercise(async ({app,session,click,field})=>{
    await click('Configure')
    // The first IPC request is refused before storage has a base for edits.
    // Hold its rejection until the second request has reached the main process.
    const refuseNext=()=>app.evaluate(({app})=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
      const {Storage}=load('./dist/desktop/storage.js')
      const save=Storage.prototype.saveDraft
      let refuse
      load('node:test').mock.method(Storage.prototype,'saveDraft',function(update){
        if (!refuse) return new Promise((_,reject)=>{refuse=reject})
        refuse(Error('Operation in progress'))
        return save.call(this,update)
      },{times:2})
    })
    await refuseNext()
    await field('Task name').fill('First')
    await field('Task name').fill('Second')
    assert.equal((await session()).draft?.task.name,'Second')
    await refuseNext()
    await field('Task name').fill('Third')
    await field('Iterations').fill('17')
    const {draft}=await session()
    assert.equal(draft.task.options.iterations,17)
    assert.equal(draft.task.name,'Third')
  },{isolatedReleases:true})
}

export function verifyDraftRetry() {
  return exercise(async ctx=>{
    const {button,click,data,dialog,field,launch,session}=ctx
    const file=join(data,'workspace','workspace.json')
    const retry=()=>button('Retry saving')
    const waitForSave=()=>retry().waitFor({state:'hidden'})
    const toggleHeap=()=>ctx.page.getByRole('checkbox',{name:'Select Heap Sort'}).click()
    const current=async()=>(await session()).workspace.tasks[0]
    const original=await session()

    // Block only the final workspace rename in this isolated app. Draft writes still work.
    async function failSave(commit) {
      await rename(file,file+'.original')
      await mkdir(file)
      try {
        await commit()
        await retry().waitFor()
        await click('Dismiss message')
        await retry().press('Enter')
        await click('Dismiss message')
        assert.ok(await retry().isVisible())
      } finally {
        await rmdir(file)
        await rename(file+'.original',file)
      }
    }

    await click('Configure')
    await field('Task name').fill('Sorting by size ')
    const taskDraft=(await session()).draft
    assert.equal(taskDraft.task.name,'Sorting by size ')
    await failSave(()=>field('Task name').press('Enter'))
    assert.deepEqual((await session()).draft,taskDraft)
    assert.deepEqual((await session()).workspace,original.workspace)
    await click('Settings')
    await click('Data & backups')
    assert.ok(await button('Restore workspace').isDisabled(),'Restore cannot overwrite a pending workspace save')
    assert.ok(await button('Back up workspace').isDisabled(),'Do not create a backup of stale task data')
    await dialog().getByText(/Retry saving/).waitFor()
    await click('Cancel',dialog())
    await retry().press('Enter')
    await waitForSave()
    assert.equal((await current()).name,'Sorting by size')
    assert.equal((await session()).draft,undefined)
    await click('Settings')
    await click('Data & backups')
    assert.ok(await button('Restore workspace').isEnabled())
    assert.ok(await button('Back up workspace').isEnabled())
    await click('Cancel',dialog())
    await click('Radix Sort options')
    await ctx.page.getByRole('menuitem',{name:'Delete process'}).click()
    await click('Delete process',dialog())
    const remaining=(await current()).processes
    assert.deepEqual(remaining,original.workspace.tasks[0].processes.slice(0,3))
    await launch()
    assert.equal((await session()).draft,undefined,'A recovered task could bring back the deleted process')
    assert.deepEqual((await current()).processes,remaining)

    const before=await current()
    await click('Edit Quick Sort setup')
    await field('Process name').fill('Quick Sort revised')
    await click('Set task input')
    await dialog().getByRole('radiogroup',{name:'Shared input'}).getByRole('radio',{name:'Text'}).check()
    await field('Input text').fill('shared sample')
    await click('Done')
    await click('Variables',dialog())
    await field('variable 1 value').fill('1000')
    const processDraft=(await session()).draft
    assert.deepEqual(processDraft.taskInput,{type:'text',value:'shared sample'})
    assert.deepEqual(processDraft.taskVariables,[{key:'size',value:'1000'}])
    await failSave(()=>click('Save changes',dialog()))
    assert.deepEqual((await session()).draft,processDraft)
    assert.deepEqual(await current(),before)
    await click('Retry saving')
    await waitForSave()
    const revised=await current()
    assert.equal(revised.processes[0].name,'Quick Sort revised')
    assert.deepEqual(revised.input,processDraft.taskInput)
    assert.deepEqual(revised.variables,processDraft.taskVariables)
    assert.equal((await session()).draft,undefined)
    await click('Undo task edit')
    assert.deepEqual(await current(),before)
    await click('Redo task edit')
    assert.deepEqual(await current(),revised)

    // A later edit can save the pending workspace before an explicit retry.
    await click('Configure')
    await field('Task name').fill('Smaller sample')
    await failSave(()=>click('Save changes',dialog()))
    await toggleHeap()
    await waitForSave()
    assert.equal((await current()).name,'Smaller sample')
    assert.equal((await current()).processes[2].selected,false)
    assert.equal((await session()).draft,undefined)

    // Let a new recovery write reach the queue just ahead of the retry.
    await click('Configure')
    await field('Task name').fill('Updated sample')
    await failSave(()=>click('Save changes',dialog()))
    const newer={...processDraft,codes:'0, ',taskInput:{type:'text',value:'unfinished input'}}
    await retry().evaluate(async (button,draft)=>{
      const writing=window.benchline.saveDraft(draft)
      button.click()
      await writing
    },newer)
    await waitForSave()
    assert.deepEqual((await session()).draft,newer)

    // Retrying a selection change must leave that unfinished process alone, too.
    await failSave(toggleHeap)
    await click('Retry saving')
    await waitForSave()
    await launch()
    await dialog().getByText(/Recovered unsaved changes/).waitFor()
    const restored=await session()
    assert.equal(restored.workspace.tasks[0].name,'Updated sample')
    assert.equal(restored.workspace.tasks[0].processes[2].selected,true)
    assert.deepEqual(restored.draft,newer)
    assert.deepEqual(restored.history,original.history)
    assert.equal(restored.live,null)
    console.log('Verified workspace retries, shared process edits, undo and newer draft recovery')
  },{isolatedReleases:true})
}
