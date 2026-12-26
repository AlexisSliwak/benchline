import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyTransferReview() {
  return exercise(async ctx=>{
    const {app,page,button,click,data,dialog,pick,session}=ctx
    const original=await session()
    const sample=original.history.find(run=>run.example)
    const report=await page.evaluate(id=>window.benchline.getRun(id),sample.id)
    const backup=join(data,'examples.benchline-backup')
    const file=join(data,'report.json')
    const settings=async()=>{
      await click('Settings')
      await click('Data & backups')
    }
    const preview=async()=>{
      await writeFile(file,JSON.stringify(report))
      await pick(file)
      await click('Import run report')
      await button('Add to history').waitFor()
      return dialog().innerText()
    }
    const fits=async()=>assert.ok(await dialog().locator('.modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth))
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    await settings()
    assert.match(await dialog().innerText(),/0 saved runs/)
    await pick(backup)
    await click('Back up workspace')
    await dialog().getByText('Workspace backup saved.').waitFor()

    const example=await preview()
    assert.match(example,/Example run/)
    assert.match(example,/Possible duplicate/)
    assert.match(example,/Passed/)
    await page.keyboard.press('Escape')
    assert.deepEqual((await session()).history,original.history)

    // Same task at a different time. Only the summary belongs in the review.
    Object.assign(report,{startedAt:Date.UTC(2024,0,2,12),example:false,state:'stopped',completed:1,failed:1})
    report.samples.splice(1)
    report.samples[0].artifact=true
    report.samples[0].errors=['private check text']
    const stopped=await preview()
    assert.doesNotMatch(stopped,/Possible duplicate|private check text/)
    assert.match(stopped,/Stopped/)
    assert.ok(stopped.includes('1 of '+report.total+' samples'))
    assert.match(stopped,/1 failure/)
    assert.match(stopped,/Retained files/)
    assert.equal(await dialog().locator('time').getAttribute('datetime'),new Date(report.startedAt).toISOString())
    await fits()
    await click('Add to history')
    await button('Run again').waitFor()
    const imported=await session()
    assert.equal(imported.live,null)
    assert.equal(imported.history.length,original.history.length+1)
    assert.notEqual(imported.history[0].id,report.id)
    await settings()
    assert.match(await preview(),/Possible duplicate/)
    await click('Cancel',dialog())
    report.taskId=report.task.id='different-task'
    assert.doesNotMatch(await preview(),/Possible duplicate/)
    await click('Cancel',dialog())

    await pick(backup)
    await click('Restore workspace')
    await button('Replace workspace').waitFor()
    const row=name=>dialog().getByRole('row').filter({hasText:name}).getByRole('cell').allTextContents()
    assert.deepEqual(await row('Tasks'),Array(2).fill(String(original.workspace.tasks.length)))
    assert.deepEqual(await row('Saved runs'),['1','0'])
    assert.deepEqual(await row('Examples'),Array(2).fill(String(original.history.length)))
    assert.equal(await dialog().locator('time').getAttribute('datetime'),new Date(report.startedAt).toISOString())
    assert.match(await dialog().innerText(),/This backup contains no saved runs/)
    await fits()
    await click('Cancel',dialog())
    const canceled=await session()
    assert.deepEqual(canceled.workspace,imported.workspace)
    assert.deepEqual(canceled.history,imported.history)
    assert.equal(canceled.live,null)

    // An archived import can lack local outputs. Newer examples must not hide a newer saved run.
    await click('Back up workspace')
    await dialog().getByText('Workspace backup saved.').waitFor()
    report.startedAt+=1000
    await preview()
    await click('Add to history')
    await button('Run again').waitFor()
    await settings()
    await pick(backup)
    await click('Restore workspace')
    await button('Replace workspace').waitFor()
    assert.deepEqual(await row('Saved runs'),['2','1'])
    assert.match(await dialog().innerText(),/1 newer saved run is missing/)
    await fits()
    await click('Cancel',dialog())
    assert.equal((await session()).history.length,original.history.length+2)
  },{isolatedReleases:true})
}
