import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { exercise } from './app-driver.mjs'

const { newRule } = createRequire(import.meta.url)('../dist/shared/model.js')

export async function verifyOutputTrial() {
  await exercise(async ctx => {
    const { click, button, dialog, field, session, launch } = ctx
    const { workspace } = await session()
    const task = workspace.tasks.find(t=>t.id===workspace.current)
    task.checks = [
      { ...newRule('exact'), value:'ready\r\n' },
      { ...newRule('regex'), value:'^(a+)+$', source:'stderr' },
      { ...newRule('sha256'), value:createHash('sha256').update('ready\r\n').digest('hex') },
      { ...newRule('custom'), value:'never-run-validator', args:['private-argument'] },
      { ...newRule('reference'), value:'never-open-file' },
      { ...newRule('exact'), value:'{{input}}', expand:true },
      newRule('same')
    ]
    task.measurements = [
      { id:'speed', name:'Speed', unit:'fps', format:'pointer', selector:'/fps', source:'result', min:'', max:'' },
      { id:'score', name:'Score', unit:'pts', format:'regex', selector:'score=(\\d+)', source:'stdout', min:'1', max:'' }
    ]
    task.processes[0].checks = [newRule('empty')]
    // Extra properties on imported metrics do not turn them into check rules.
    task.measurements[0].kind='custom'
    task.measurements[1].kind='__proto__'
    await ctx.page.evaluate(value=>window.benchline.save(value),workspace)
    const page = await launch()
    const before = await session()
    await page.evaluate(()=>{
      window.trials = { started:0, active:0, progress:0, leaked:false }
      window.benchline.onProgress(()=>window.trials.progress++)
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          window.trials.started++
          window.trials.active++
        }
        postMessage(value) {
          if (/never-run-validator|never-open-file|private-argument|\{\{input\}\}/.test(JSON.stringify(value)))
            window.trials.leaked = true
          super.postMessage(value)
        }
        terminate() {
          window.trials.active--
          super.terminate()
        }
      }
    })
    const monitor = () => page.evaluate(()=>window.trials)
    const choose = name => click(name,dialog())
    const panel = dialog().getByRole('region',{name:'Sample output'})
    const toggle = () => choose('Test with sample output')
    const result = field('Process result sample')
    const stderr = field('Standard error sample')
    const rows = panel.getByRole('listitem')
    const results = async name => {
      await choose(name)
      await rows.first().waitFor()
      assert.equal((await monitor()).active,0)
      return rows.allInnerTexts()
    }

    await click('Configure')
    await choose('Checks (7)')
    assert.equal(await panel.locator('textarea').count(),0)
    await toggle()
    assert.equal(await panel.locator('textarea').count(),2)
    await result.fill('ready\n')
    await stderr.fill('aaa')
    assert.equal((await monitor()).started,0)
    assert.equal(await rows.count(),0)
    const first = await results('Test checks')
    assert.match(first[0],/Failed.*Mismatch at character/s)
    assert.match(first[1],/Passed/)
    assert.match(first[2],/Failed.*SHA-256/s)
    assert.ok(first.slice(3).every(text=>text.includes('Skipped')))
    assert.doesNotMatch(first.join(' '),/never-run|never-open|private-argument|\{\{input\}\}/)
    await field('Process result sample line endings').selectOption('crlf')
    assert.equal(await rows.count(),0)
    const corrected = await results('Test checks')
    assert.ok(corrected.slice(0,3).every(row=>row.includes('Passed')))
    await result.fill('x'.repeat(65537))
    await panel.getByText(/65,536/).waitFor()
    assert.equal(await result.inputValue(),'ready\n','Never test a silently shortened paste')
    assert.equal((await monitor()).started,2)
    assert.equal((await session()).draft,undefined)

    // A pathological pattern must leave the editor responsive and release its worker.
    await stderr.fill('a'.repeat(40)+'!')
    await choose('Test checks')
    await panel.getByText(/stopped after 2 seconds/).waitFor()
    assert.equal((await monitor()).active,0)
    await choose('Test checks')
    await choose('Stop test')
    assert.equal((await monitor()).active,0)
    await choose('Test checks')
    await stderr.fill('aa')
    assert.equal((await monitor()).active,0)
    assert.match((await results('Test checks'))[1],/Passed/)
    await toggle()
    assert.equal(await rows.count(),0)
    await toggle()
    assert.equal(await result.inputValue(),'')
    await stderr.fill('a'.repeat(40)+'!')
    await choose('Test checks')
    await choose('Metrics (2)')
    assert.equal((await monitor()).active,0)
    await toggle()
    await result.fill('{"fps":59.75}')
    await field('Standard output sample').fill('score=0')
    const metrics = await results('Test metrics')
    assert.match(metrics[0],/Passed.*59.75 fps/s)
    assert.match(metrics[1],/Failed.*0 pts.*at least 1/s)
    assert.equal((await session()).draft,undefined)
    await field('Metric minimum').nth(1).fill('0')
    assert.equal(await rows.count(),0)
    assert.equal(await result.inputValue(),'{"fps":59.75}')
    assert.match((await results('Test metrics'))[1],/Passed.*0 pts/s)
    assert.doesNotMatch(JSON.stringify((await session()).draft),/59\.75|score=0/)
    await choose('Remove metric 2')
    assert.equal(await rows.count(),0)
    assert.equal(await result.inputValue(),'{"fps":59.75}')
    await choose('Cancel')
    await choose('Discard changes')

    await click('Edit '+task.processes[0].name+' setup')
    await choose('Checks (8)')
    await toggle()
    const local = await results('Test checks')
    assert.equal(local.length,1,'Only test the process checks in this editor')
    assert.match(local[0],/Passed.*Is empty/s)
    await result.fill('no longer empty')
    assert.match((await results('Test checks'))[0],/Expected no output/)
    await field('Check 1').selectOption('same')
    assert.equal(await result.count(),0)
    assert.match(await rows.first().innerText(),/Skipped.*first process/s)
    assert.equal(await button('Test checks',panel).count(),0)
    await field('Check 1').selectOption('empty')
    await choose('Cancel')
    await dialog().waitFor({state:'hidden'})
    const after = await session()
    assert.equal(after.draft,undefined)
    assert.deepEqual(after.workspace,before.workspace)
    assert.deepEqual(after.history,before.history)
    assert.deepEqual(await monitor(),{ started:11, active:0, progress:0, leaked:false })
    console.log('Verified local checks and metric previews, worker timeout, edit invalidation and draft isolation')
  },{isolatedReleases:true})
}
