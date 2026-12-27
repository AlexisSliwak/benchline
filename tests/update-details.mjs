import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export function verifyUpdateDetails() {
  return exercise(async ({app,page,session,click,button,dialog})=>{
    const {updates}=await session()
    const running={channel:'nightly',version:'0.11.0-nightly.20261218.1'}
    const candidate={channel:'stable',version:'0.10.0'}
    const deb='Benchline-0.10.0-linux-x64.deb'
    const rpm='Benchline-0.10.0-linux-x64.rpm'
    // Exercise installed and installer-only displays without starting a transfer.
    const send=fields=>app.evaluate(({BrowserWindow},state)=>{
      BrowserWindow.getAllWindows()[0].webContents.send('updates',{state,alert:false})
    },{...updates,packaged:true,source:'github',selected:'stable',running,candidate,phase:'available',downgrade:true,
      downloadBytes:2097152,installers:[deb,rpm],installerBytes:{[rpm]:104857600,[deb]:52428800},...fields})
    await click('Settings')
    await click('Updates')
    const card=dialog().locator('.release-card')
    const download=button('Download update',card)
    const fits=async()=>assert.ok(await dialog().locator('.settings-content').evaluate(el=>el.scrollWidth<=el.clientWidth))
    await send({})
    await download.waitFor()
    assert.match(await download.innerText(),/2\.0 MiB/)
    assert.match(await download.getAttribute('aria-description'),/2\.0 MiB/)
    assert.match(await button('Download Debian / Ubuntu (.deb)',card).innerText(),/50\.0 MiB/)
    assert.match(await button('Download Fedora (.rpm)',card).innerText(),/100\.0 MiB/)
    assert.match(await card.innerText(),/older than.*Nightly/)
    assert.match(await card.innerText(),/Stable for future checks.*Update and Restart/)
    await fits()
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    await fits()
    await download.focus()
    await send({downloadBytes:undefined,installerBytes:undefined,downloadCanceled:true})
    await card.getByText(/Download canceled/).waitFor()
    assert.match(await card.innerText(),/start over.*Stable stays selected/)
    assert.doesNotMatch(await card.innerText(),/MiB|undefined|NaN/)
    assert.equal(await download.getAttribute('aria-description'),null)
    assert.ok(await download.evaluate(el=>el===document.activeElement))
    assert.ok(await download.isEnabled())
    await send({installerOnly:true,source:'folder',downloadBytes:undefined,installerBytes:{[rpm]:2048}})
    await button('Show Fedora (.rpm)',card).waitFor()
    assert.match(await button('Show Fedora (.rpm)',card).innerText(),/2\.0 KiB/)
    assert.doesNotMatch(await button('Show Debian / Ubuntu (.deb)',card).innerText(),/KiB|undefined/)
    assert.match(await card.innerText(),/Save changes to check Stable/)
    assert.equal(await download.count(),0)
    await fits()
    await send({phase:'installing',progress:{received:1024}})
    await card.getByText('1.0 KiB downloaded').waitFor()
    assert.doesNotMatch(await card.innerText(),/MiB|%/)
    await send({phase:'ready',error:'Could not reach the release source.'})
    await card.getByText(/offline/).waitFor()
    assert.match(await card.innerText(),/older than.*Nightly/)
    assert.ok(await button('Update and Restart',card).isEnabled())
    assert.ok(await button('Later',card).isEnabled())
    await fits()
    assert.deepEqual((await session()).updates,updates)
    console.log('Verified release sizes, channel changes, canceled and offline reviews at narrow widths')
  },{isolatedReleases:true})
}
