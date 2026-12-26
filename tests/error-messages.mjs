import assert from 'node:assert/strict'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const missing = 'The file or folder is missing. Check the path and choose it again.'

// Electron prefixes every rejected IPC call with its channel. Only the actionable sentence may reach the user.
export function verifyErrorMessages() {
  return exercise(async ({page,data,session,click,dialog,pick}) => {
    const {history} = await session()
    assert.ok(history.length > 1 && history.every(h => h.example))
    const names = page.locator('.history-name'), report = page.locator('.process-name').first()
    const open = async index => {
      await click('Run history',page.locator('aside'))
      await names.nth(index).click()
    }
    await open(0)
    await report.waitFor()

    const config = join(data,'workspace','runs',history[1].id,'config.json')
    await rename(config,config + '.held')
    try {
      await open(1)
      assert.equal(await page.locator('main .empty',{hasNotText:'Opening report'}).innerText(),missing)
      assert.equal(await page.locator('.toast.error').innerText(),missing)
    } finally { await rename(config + '.held',config) }
    await click('Retry opening report')
    await report.waitFor()
    assert.equal(await page.locator('.toast.error').count(),0,'Dismiss the old failure once the report opens')
    assert.ok(await page.locator('.report-back').evaluate(el=>el===document.activeElement))
    assert.equal((await session()).view.target,history[1].id)
    await open(0)
    await open(1)
    await report.waitFor()
    const rejected = await page.evaluate(ids => Promise.all(ids.map(id => window.benchline.getRun(id).then(() => [], e => [e instanceof Error, e.message]))),['absent-run','../outside'])
    assert.deepEqual(rejected,[[true,missing],[true,'This run could not be opened. Try another saved run or restore a workspace backup.']])

    await pick(join(data,'absent report.json'))
    await click('Settings')
    await click('Data & backups',dialog())
    await click('Import run report')
    assert.equal(await dialog().getByRole('alert').innerText(),missing)
    assert.doesNotMatch(await page.locator('body').innerText(),/remote method|absent report/)
  })
}
