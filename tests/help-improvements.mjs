import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export function verifyHelpImprovements() {
  return exercise(async ctx=>{
    const {button,click,dialog,field,check,launch,session}=ctx
    const press=key=>ctx.page.keyboard.press(key)
    const before=await session()
    await ctx.app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    const fits=async()=>assert.ok(await dialog().evaluate(el=>
      [...el.querySelectorAll('.modal-top,.modal-body,.modal-actions,dl')].every(item=>item.scrollWidth<=item.clientWidth+1)))
    await press('F1')
    const help=field('Search help')
    await help.waitFor()
    await click('Shortcuts',dialog())
    await fits()
    await help.fill('⌘H')
    assert.deepEqual(await dialog().locator('dt').allTextContents(),['Run history','Replace text in arguments'],
      'The same key has separate workspace and argument editor actions')
    await help.fill('chart failure')
    assert.deepEqual(await dialog().locator('kbd').allTextContents(),['F','Shift F'])
    await click('Customize shortcuts')
    await dialog().locator('.key-list').waitFor()
    await press('F1')
    assert.equal(await help.count(),0,'Do not open a global dialog over a settings edit')
    await click('Cancel',dialog())

    await press('F1')
    await click('Report a bug or suggest a feature')
    assert.ok(await button('Keep for later').isDisabled())
    await field('Feedback type').selectOption('suggestion')
    await field('Feedback title').fill('A local report')
    const value='Do not put this draft in the workspace'
    await field('Feedback details').fill(value)
    await check('Include recent diagnostics').click()
    await click('Keep for later')
    await dialog().waitFor({state:'hidden'})
    assert.ok(!JSON.stringify(await session()).includes(value))
    await click('Help & shortcuts')
    await click('Resume feedback draft')
    await fits()
    assert.equal(await field('Feedback type').inputValue(),'suggestion')
    assert.equal(await field('Feedback details').inputValue(),value)
    assert.ok(!await check('Include recent diagnostics').isChecked())
    await field('Feedback details').fill('界'.repeat(500))
    await dialog().getByText(/characters over the limit/).waitFor()
    assert.ok(await button('Open draft on GitHub').isDisabled())
    await click('Cancel',dialog())
    await press('F1')
    await click('Report a bug or suggest a feature')
    assert.equal(await field('Feedback details').inputValue(),'')
    await field('Feedback title').fill('Temporary')
    await click('Keep for later')
    assert.deepEqual(await ctx.app.evaluate(()=>globalThis.testLinks),[])
    await launch()
    await press('F1')
    await click('Report a bug or suggest a feature')
    assert.equal(await field('Feedback title').inputValue(),'')
    assert.deepEqual((await session()).workspace,before.workspace)
    console.log('Contextual shortcut search, F1 and private, session-only feedback drafts without diagnostic consent')
  },{isolatedReleases:true})
}
