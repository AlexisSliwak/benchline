import assert from 'node:assert/strict'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

// Typing a saved value back removes the recovery copy. New, recovered and unreadable drafts stay until Discard.
export async function verifyRestoredEdits() {
  await exercise(async ctx => {
    const {click, dialog, field, session, launch} = ctx
    const choose = name => click(name,dialog())
    const draft = async () => (await session()).draft
    const file = join(ctx.data,'workspace','editor-draft.json')
    const prompt = () => ctx.page.getByRole('heading',{name:'Discard changes?',exact:true})
    const cancel = async () => {
      await choose('Cancel')
      assert.equal(await prompt().count(),0,'Cancel closes a restored edit without asking')
      await ctx.page.getByRole('dialog').first().waitFor({state:'hidden'})
    }
    const discard = async () => {
      await choose('Cancel')
      await prompt().waitFor()
      await choose('Discard changes')
      await ctx.page.getByRole('dialog').first().waitFor({state:'hidden'})
    }
    const radio = (group,name) => dialog().getByRole('radiogroup',{name:group}).getByRole('radio',{name})
    const baseline = await session()

    await click('Configure')
    const name = field('Task name')
    await name.fill('Sorting algorithms revised')
    assert.equal((await draft()).task.name,'Sorting algorithms revised')
    await name.fill('Sorting algorithms ')
    assert.equal((await draft()).task.name,'Sorting algorithms ','Spaces are part of the edit')
    await name.fill('Sorting algorithms')
    assert.equal(await draft(),undefined)
    await choose('Input & variables')
    await radio('Shared input','Text').check()
    await field('Input text').fill('temporary')
    assert.deepEqual((await draft()).task.input,{type:'text',value:'temporary'})
    await radio('Shared input','None').check()
    assert.equal(await draft(),undefined)
    await field('variable 1 value').fill('2000')
    assert.equal((await draft()).task.variables[0].value,'2000')
    await field('variable 1 value').fill('600000')
    assert.equal(await draft(),undefined)
    await cancel()

    await click('Edit Quick Sort setup')
    await field('Process name').fill('Quick Sort 2')
    assert.equal((await draft()).spec.name,'Quick Sort 2')
    await field('Process name').fill('Quick Sort')
    assert.equal(await draft(),undefined)
    await dialog().getByRole('button',{name:/^Checks/}).click()
    const codes = field('Allowed exit codes')
    for (const text of ['0,','0 ','00']) {
      await codes.fill(text)
      assert.equal((await draft()).codes,text,'Unfinished exit codes are kept exactly')
    }
    await codes.fill('0')
    assert.equal(await draft(),undefined)
    await choose('Variables')
    await field('variable 1 value').fill('2000')
    assert.equal((await draft()).taskVariables[0].value,'2000')
    await field('variable 1 value').fill('600000')
    assert.equal(await draft(),undefined)
    assert.equal(await dialog().getByText(/Shared task variables will change/).count(),0)
    await field('variable 1 value').fill('2000')
    await choose('Revert')
    assert.equal(await draft(),undefined)
    await choose('Setup')
    await choose('Set task input')
    await radio('Shared input','Text').check()
    await field('Input text').fill('temporary')
    assert.deepEqual((await draft()).taskInput,{type:'text',value:'temporary'})
    await radio('Shared input','None').check()
    assert.equal(await draft(),undefined)
    await choose('Done')
    await cancel()

    await click('Quick Sort options')
    await ctx.page.getByRole('menuitem',{name:'Duplicate process',exact:true}).click()
    await field('Process name').fill('Quick Sort copy 2')
    await field('Process name').fill('Quick Sort copy')
    assert.equal((await draft()).spec.name,'Quick Sort copy','An unsaved copy keeps its recovery copy')
    await discard()

    await click('Configure')
    await field('Task name').fill('Recovered name')
    await launch()
    await dialog().getByText(/Recovered unsaved changes/).waitFor()
    await field('Task name').fill('Other name')
    await field('Task name').fill('Recovered name')
    assert.equal((await draft()).task.name,'Recovered name','A recovered draft stays until Discard or Save')
    await field('Task name').fill('Sorting algorithms')
    assert.equal((await draft()).task.name,'Sorting algorithms')
    await discard()

    await click('Configure')
    await field('Task name').fill('Unsaved')
    assert.equal((await draft()).task.name,'Unsaved')
    // A folder in place of the recovery copy makes removal fail.
    await rm(file)
    await mkdir(join(file,'locked'),{recursive:true})
    await field('Task name').fill('Sorting algorithms')
    await dialog().getByRole('alert').getByText(/Could not clear the draft/).waitFor()
    await choose('Cancel')
    await prompt().waitFor()
    await choose('Keep editing')
    await prompt().waitFor({state:'detached'})
    await rm(file,{recursive:true})
    await field('Task name').fill('Changed')
    await dialog().getByRole('alert').waitFor({state:'detached'})
    await field('Task name').fill('Sorting algorithms')
    assert.equal(await draft(),undefined)
    await cancel()

    await launch()
    assert.equal(await ctx.page.getByRole('dialog').count(),0)
    const final = await session()
    assert.equal(final.draft,undefined)
    assert.deepEqual(final.workspace.tasks,baseline.workspace.tasks)
    console.log('Verified restored edits, unfinished exit codes, Revert, new, recovered and failed recovery copies')
  }, {isolatedReleases:true})
}
