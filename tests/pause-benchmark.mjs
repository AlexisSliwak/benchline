import assert from 'node:assert/strict'
import { unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyPauseBenchmark() {
  return exercise(async ({page,session,click,button,app,data})=>{
    const {history,workspace:{tasks:[task]}}=await session()
    const unlock=join(data,'finish-first')
    task.processes=task.processes.slice(0,2).map((p,i)=>({...p,command:'{{node}}',args:['-e',
      'const fs=require("node:fs");function finish(){if (fs.existsSync(process.argv[1])) console.log("same");else setTimeout(finish,20)}finish()',unlock],
      name:'Runner '+(i+1)}))
    task.options={...task.options,iterations:1,warmups:1,order:'rotate'}
    const start=async label=>{
      await page.evaluate(({task,label})=>window.benchline.start(task,label),{task,label})
      await page.getByText('Warmup 1 of 1',{exact:true}).waitFor()
      return (await session()).live.id
    }
    const id=await start('Pause and resume')
    assert.equal(await button('Pause benchmark').count(),1)
    const request=(id,hold)=>page.evaluate(([id,hold])=>window.benchline.setPaused(id,hold),[id,hold])
    await assert.rejects(request(id,'no'),/Invalid/)
    await assert.rejects(request('other-run',true),/active benchmark/i)
    await click('Pause benchmark')
    await button('Cancel pause').waitFor()
    const pending=await session()
    assert.equal(pending.pause.phase,'pending')
    assert.equal(pending.live.completed,0)
    assert.equal(pending.active.processId,task.processes[0].id)
    await click('Cancel pause')
    assert.equal((await session()).pause,null)
    await click('Pause benchmark')
    await button('Cancel pause').waitFor()
    await writeFile(unlock,'go')
    await button('Resume benchmark').waitFor()
    assert.equal((await session()).live.completed,1)
    await click('Run history',page.locator('aside'))
    await page.locator('.live-link').getByText('Paused').waitFor()
    await session()
    await page.reload()
    await page.locator('.live-link').click()
    await button('Resume benchmark').waitFor()
    const paused=await session()
    assert.equal(paused.live.completed,1)
    assert.equal(paused.active,null)
    assert.equal(paused.live.samples[0].code,0)
    assert.deepEqual(paused.history,history)
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    for (const name of ['Resume benchmark','Stop benchmark']) {
      const box=await button(name).boundingBox()
      assert.ok(box && box.x>=0 && box.x+box.width<=721 && box.y>=0 && box.y+box.height<=540)
    }
    await click('Resume benchmark')
    await page.locator('.progress-box').waitFor({state:'hidden',timeout:30000})
    const report=await page.evaluate(id=>window.benchline.getRun(id),id)
    assert.equal(report.state,'completed')
    assert.equal(report.failed,0)
    assert.ok(report.pausedMs>0)
    assert.equal(report.completed,4)
    assert.deepEqual(report.samples.map(s=>[s.processId,s.warmup]),[true,false].flatMap(warmup=>task.processes.map(p=>[p.id,warmup])))
    assert.deepEqual(report.task,task)
    await assert.rejects(request(id,true),/active benchmark/i)
    task.options.delayMs=2500
    await unlink(unlock)
    const stopId=await start('Stop while paused')
    await click('Pause benchmark')
    await button('Cancel pause').waitFor()
    await writeFile(unlock,'go')
    await button('Resume benchmark').waitFor()
    const completed=(await session()).live.completed
    await click('Stop benchmark')
    await page.locator('.progress-box').waitFor({state:'hidden'})
    const after=await session()
    assert.equal(after.pause,null)
    assert.equal(after.live,null)
    assert.equal(after.history.length,history.length+2)
    assert.equal(after.history[0].id,stopId)
    assert.equal(after.history[0].state,'stopped')
    assert.equal(after.history[0].completed,completed)
    console.log('Paused only between executions, reconnected, resumed in order and stopped safely while paused')
  },{isolatedReleases:true})
}
