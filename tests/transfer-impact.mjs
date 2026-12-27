import assert from 'node:assert/strict'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyTransferImpact() {
  return exercise(async({app,page,data,session,pick,click,button,dialog})=>{
    const original=await session()
    const report=await page.evaluate(id=>window.benchline.getRun(id),original.history[0].id)
    const file=join(data,'run.json')
    const backup=join(data,'same-counts.benchline-backup')
    const openSettings=async()=>{
      await click('Settings')
      await click('Data & backups')
    }
    const fits=async()=>assert.ok(await dialog().locator('.modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth))
    const add=async run=>{
      await writeFile(file,JSON.stringify(run))
      await pick(file)
      return page.evaluate(async()=>{
        const review=await window.benchline.previewReport()
        return window.benchline.importReport(review.token)
      })
    }
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    Object.assign(report,{example:false,startedAt:Date.UTC(2024,0,8),name:'Same time',label:'private-label'})
    const complete=await add(report)
    Object.assign(report,{state:'stopped',completed:1,failed:1,previews:false})
    report.samples.splice(1)
    const sample=report.samples[0]
    Object.assign(sample,{warmup:true,artifact:true,errors:['private-check'],stdout:null,stderr:null,file:null})
    report.task.processes[0].command='private-executable'
    const stopped=await add(report)
    await page.reload()
    await openSettings()
    await pick(file)
    await click('Import run report')
    await button('Add to history').waitFor()
    const text=await dialog().innerText()
    assert.match(text,/2 runs in history have the same task and start time/)
    assert.match(text,/1 has a different outcome or sample count/)
    assert.match(text,/Measurements\s+0 recorded · 0 failed/)
    assert.match(text,/Warmups\s+1 recorded · 1 failed/)
    assert.match(text,/Output previews\s+None saved/)
    assert.match(text,/Retained files for 1 sample/)
    assert.match(text,/adds a copy without running commands/)
    assert.doesNotMatch(text,/private-/)
    await fits()
    await page.keyboard.press('Escape')
    const saved=await session()
    assert.equal(saved.history.length,original.history.length+2)
    await pick(backup)
    await click('Back up workspace')
    await dialog().getByText('Workspace backup saved.').waitFor()
    await click('Cancel',dialog())

    // Keep the same task and run counts, run dates and selected channel.
    await page.evaluate(id=>window.benchline.removeRun(id),complete.id)
    await add({...report,name:'Replacement run'})
    const current=saved.workspace
    current.tasks[0].processes[0].env=[{key:'SECRET',value:'private-environment'}]
    await page.evaluate(workspace=>window.benchline.save(workspace),current)
    await page.reload()
    await openSettings()
    const restore=async()=>{
      await pick(backup)
      await click('Restore workspace')
      await button('Replace workspace').waitFor()
      return dialog().locator('.transfer-impact')
    }
    const impact=await restore()
    const changes=await impact.innerText()
    assert.match(changes,/Removed\s+1 history entry/)
    assert.match(changes,/Replacement run/)
    assert.match(changes,/Replaced\s+1 task/)
    assert.ok(changes.includes(current.tasks[0].name))
    assert.match(changes,/Added\s+1 history entry/)
    assert.doesNotMatch(await dialog().innerText(),/private-|SECRET|newer saved/)
    await fits()
    await click('Cancel',dialog())
    const canceled=await session()
    assert.deepEqual(canceled.workspace.tasks,current.tasks)
    assert.equal(canceled.live,null)
    assert.equal(canceled.history.length,saved.history.length)

    // A missing file in a current record must not be mistaken for a removed run.
    const config=join(data,'workspace','runs',stopped.id,'config.json')
    await rename(config,config+'.unavailable')
    try {
      const partial=await restore()
      assert.match(await partial.innerText(),/Could not compare 1 history entry/)
      assert.match(await partial.innerText(),/Removed\s+1 history entry/)
      await click('Cancel',dialog())
    } finally { await rename(config+'.unavailable',config) }
    await click('Cancel',dialog())

    current.tasks=Array.from({length:6},(_,i)=>({...current.tasks[0],id:'local'+i,name:'Task'+i+'x'.repeat(112)}))
    current.current=current.tasks[0].id
    await page.evaluate(workspace=>window.benchline.save(workspace),current)
    await page.reload()
    await openSettings()
    const many=await restore()
    const summary=many.locator('summary')
    await summary.focus()
    await page.keyboard.press('Space')
    await many.getByText('and 3 more').waitFor()
    assert.ok((await many.innerText()).includes(current.tasks[0].name))
    await fits()
    await page.keyboard.press('Escape')
    assert.deepEqual((await session()).workspace.tasks,current.tasks)
  },{isolatedReleases:true})
}
