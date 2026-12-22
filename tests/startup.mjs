import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

// The first session reuses what startup read. Every later session and reload must read the disk.
export function verifyStartup() {
  return exercise(async ({data,page,session}) => {
    const root=join(data,'workspace')
    const json=async(...path)=>JSON.parse(await readFile(join(root,...path),'utf8'))
    const first=await session()
    const saved=await json('workspace.json')
    assert.deepEqual(first.workspace,saved)
    assert.equal(first.history.length,4)
    const [run]=first.history
    saved.current='json'
    saved.tasks[1].name='Edited outside'
    saved.prefs.theme='light'
    await writeFile(join(root,'workspace.json'),JSON.stringify(saved))
    await writeFile(join(root,'runs',run.id,'info.json'),JSON.stringify({...await json('runs',run.id,'info.json'),label:'Relabelled outside'}))
    await writeFile(join(root,'view.json'),JSON.stringify({...first.view,page:'history',collapsed:true}))
    const later=await session()
    assert.deepEqual(later.workspace,saved)
    assert.equal(later.history.find(r=>r.id===run.id).label,'Relabelled outside')
    assert.equal(later.view.page,'history')
    assert.equal(later.view.collapsed,true)
    await page.reload()
    await page.locator('h1').waitFor()
    assert.deepEqual((await session()).workspace,saved)
    console.log('After the first session, sessions and reloads read workspace, run and layout changes from disk')
  })
}
