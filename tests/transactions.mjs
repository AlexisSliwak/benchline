import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export async function verifyTransactions() {
  await exercise(async ({app,page,session,data,execute})=>{
    const {workspace,history}=await session()
    const errors=await page.evaluate(async()=>{
      const api=window.benchline
      return Promise.all([
        api.feedback({kind:'bug',title:'Test',details:'界'.repeat(900),includeLogs:false}),
        api.openInstaller('stale.exe')
      ].map(p=>p.catch(e=>e.message)))
    })
    assert.match(errors[0],/draft is too long/)
    assert.match(errors[1],/Check for updates again/)

    // Hold the first save until the second has entered the queue. The second
    // change must still roll back to the first if channel activation fails.
    await app.evaluate(({app})=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
      const {Updater}=load('./dist/desktop/updates.js')
      const configure=Updater.prototype.configure
      let calls=0
      load('node:test').mock.method(Updater.prototype,'configure',async function(prefs){
        if (++calls===1) await new Promise(resolve=>setTimeout(resolve,120))
        if (calls===2) throw Object.assign(Error('locked'),{code:'EBUSY'})
        return configure.call(this,prefs)
      },{times:2})
    })
    const failed=await page.evaluate(async w=>{
      const save=channel=>window.benchline.save({...w,prefs:{...w.prefs,channel}})
      return Promise.all([save('nightly'),save('stable').catch(e=>e.message)])
    },workspace)
    assert.match(failed[1],/in use/)
    const file=join(data,'workspace','workspace.json')
    assert.equal(JSON.parse(await readFile(file,'utf8')).prefs.channel,'nightly')
    assert.equal((await session()).updates.selected,'nightly')

    const task=structuredClone(workspace.tasks[0])
    task.processes=[{...task.processes[0],command:'{{node}}',args:['-e','process.exit(0)']}]
    // Stop must work before either kind of background write releases its files.
    for (const busy of ['download','backup']) {
      await app.evaluate(({app},busy)=>{
        const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
        const [target,method]=busy==='download'
          ? [load('./dist/desktop/updates.js').Updater.prototype,'pauseAutomaticDownload']
          : [load('./dist/desktop/backup.js').BackupManager.prototype,'flush']
        load('node:test').mock.method(target,method,()=>new Promise(resolve=>setTimeout(resolve,150)),{times:2})
      },busy)
      const canceled=await page.evaluate(async task=>{
        const events=[]
        const done=window.benchline.runOnce(task,event=>events.push(event))
        await window.benchline.stop()
        return {state:(await done).state,events}
      },task)
      assert.deepEqual(canceled,{state:'stopped',events:[]})
      await page.evaluate(async task=>{
        const starting=window.benchline.start(task,'Canceled before launch')
        await window.benchline.stop()
        await starting
      },task)
      const afterStop=await session()
      assert.equal(afterStop.live,null)
      assert.deepEqual(afterStop.history,history)
    }

    // A row written before a failed flush is part of the interrupted run.
    await app.evaluate(({app})=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
      const {Storage}=load('./dist/desktop/storage.js')
      const journal=Storage.prototype.journal
      load('node:test').mock.method(Storage.prototype,'journal',async function(id){
        const writer=await journal.call(this,id)
        writer.checkpoint=async()=>{ throw Object.assign(Error('disk full'),{code:'ENOSPC'}) }
        return writer
      },{times:1})
    })
    const interrupted=await execute(task,'Sync failure')
    assert.equal(interrupted.state,'interrupted')
    assert.equal(interrupted.completed,1)
    assert.match(interrupted.error,/sync history/)
    assert.deepEqual((await session()).history.find(h=>h.id===interrupted.id),interrupted)
    assert.equal((await page.evaluate(id=>window.benchline.getRun(id),interrupted.id)).samples.length,1)
    task.processes=[{...task.processes[0],command:'{{node}}',args:['-e','setTimeout(()=>{},30000)']}]
    await page.evaluate(task=>window.benchline.start(task,'Active export'),task)
    const {live}=await session()
    await assert.rejects(page.evaluate(id=>window.benchline.exportRun(id,'json'),live.id),/finish before exporting/)
    await assert.rejects(page.evaluate(id=>window.benchline.removeRun(id),live.id),/Stop the benchmark/)
    assert.equal(await page.evaluate(id=>window.benchline.exportRun(id,'csv'),history[1].id),false)
    await page.evaluate(()=>new Promise((resolve,reject)=>{
      const off=window.benchline.onProgress(event=>{
        if (event.type==='end') { off(); resolve() }
      })
      window.benchline.stop().catch(reject)
    }))

    await app.evaluate(({app})=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
      const {Storage}=load('./dist/desktop/storage.js')
      const remove=Storage.prototype.remove
      load('node:test').mock.method(Storage.prototype,'remove',async function(id){
        await new Promise(resolve=>setTimeout(resolve,200))
        return remove.call(this,id)
      },{times:1})
    })
    const [removed,backup,save]=await page.evaluate(async({id,workspace})=>Promise.all([
      window.benchline.removeRun(id).then(()=>true),
      window.benchline.backup().catch(e=>e.message),
      window.benchline.save(workspace).catch(e=>e.message)
    ]),{id:history[0].id,workspace})
    assert.equal(removed,true)
    assert.match(backup,/current operation/)
    assert.match(save,/current operation/)
    assert.ok(!(await session()).history.some(r=>r.id===history[0].id))
  },{isolatedReleases:true})
}
