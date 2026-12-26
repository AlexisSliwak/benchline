import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export function verifyUpdateProgress() {
  return exercise(async ({app,page,session,button,click,field,dialog})=>{
    const {updates}=await session()
    const candidate={channel:'stable',version:'0.3.0'}
    // Exercise the existing update subscription without looking up or installing a release.
    const send=fields=>app.evaluate(({BrowserWindow},state)=>{
      BrowserWindow.getAllWindows()[0].webContents.send('updates',{state,alert:false})
    },{...updates,candidate,phase:'installing',...fields})
    const progress={received:1,total:2048}
    await click('Configure')
    const edit=field('Task name')
    await edit.fill('Editing during download')
    await edit.evaluate(input=>input.setSelectionRange(8,14))
    await send({progress})
    await page.getByRole('button',{name:/Downloading update/}).waitFor()
    assert.deepEqual(await edit.evaluate(input=>[input===document.activeElement,input.value,input.selectionStart,input.selectionEnd]),
      [true,'Editing during download',8,14])
    await click('Cancel',dialog())
    await click('Discard changes')
    await click('Dismiss update')
    await click('Settings')
    await click('Updates')
    const card=dialog().locator('.release-card')
    const bar=card.getByRole('progressbar',{name:'Update download'})
    await card.getByText('<1% · 1 B of 2.0 KiB').waitFor()
    await send({progress:{received:512,total:2048}})
    await card.getByText('25% · 512 B of 2.0 KiB').waitFor()
    assert.deepEqual(await bar.evaluate(el=>[el.value,el.max]),[512,2048])
    assert.equal(await bar.getAttribute('aria-valuetext'),'25% · 512 B of 2.0 KiB')
    const cancel=button('Cancel download',card)
    await cancel.focus()
    await send({progress:{received:2047,total:2048}})
    await card.getByText('99% · 1 B remaining').waitFor()
    assert.ok(await cancel.evaluate(el=>el===document.activeElement))
    assert.equal(await page.locator('.update-notice').count(),0,'progress must not restore a dismissed notice')
    await send({progress:{received:4096}})
    await card.getByText('4.0 KiB downloaded').waitFor()
    assert.equal(await bar.count(),0)
    assert.doesNotMatch(await card.innerText(),/%/)
    assert.ok(await cancel.isEnabled())
    await send({verifying:true,progress})
    await card.getByText('Verifying the update…').waitFor()
    assert.equal(await bar.count(),0)
    assert.doesNotMatch(await card.innerText(),/KiB|%/)
    assert.ok(await cancel.isDisabled())
    await send({phase:'ready'})
    await button('Update and Restart',card).waitFor()
    assert.equal(await bar.count(),0)
    await click('Later',card)
    await dialog().waitFor({state:'hidden'})
    await page.getByRole('button',{name:/Update ready/}).waitFor()
    assert.deepEqual((await session()).updates,updates)
    console.log('Verified update progress, unknown lengths, focus and verification in Settings')
  },{isolatedReleases:true})
}
