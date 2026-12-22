import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

// Use actual invocations, including a validator, to distinguish a check from a preview.
function fixture(task, cwd) {
  const command = `
    const fs = require('node:fs')
    const [name, phase, iteration, size, output] = process.argv.slice(1)
    const input = fs.readFileSync(0, 'utf8')
    fs.appendFileSync('calls', [name,phase,iteration,size,input].join('|') + '\\n')
    if (name === 'Wrong') {
      console.error('diagnostic on stderr')
      console.log('wrong result')
      process.exitCode = 7
    } else fs.writeFileSync(output, input + ' ' + size)
  `
  const validator = `
    const fs = require('node:fs')
    const result = fs.readFileSync(process.argv[1], 'utf8').trim()
    fs.appendFileSync('calls', 'checked|' + result + '\\n')
    if (result !== 'seed small box') { console.error('validator rejected result'); process.exitCode = 2 }
  `
  const [wrong, file, skipped] = task.processes.map(p => ({
    ...p, args:['-e',command,'{{process}}','{{phase}}','{{iteration}}','{{size}}','{{output}}']
  }))
  return {
    ...task, name:'Check input', cwd, options:{...task.options,keep:'all'},
    input:{type:'file',value:'input with spaces.txt'}, variables:[{key:'size',value:'small box\nlarge',cycle:true}],
    checks:[
      {...task.checks[0],kind:'exact',value:'seed {{size}}',expand:true},
      {...task.checks[0],kind:'custom',value:'{{node}}',args:['-e',validator,'{{result}}']}
    ],
    processes:[
      {...wrong,name:'Wrong',selected:true},
      {...file,name:'File',selected:true,output:'file'},
      {...skipped,name:'Skipped',selected:false}
    ]
  }
}

async function verifyLiveResults(ctx) {
  const {button, click, dialog, session, data} = ctx
  const {workspace, history} = await session()
  const task = workspace.tasks.at(-1)
  // Setup failures can arrive in a burst, without spawning a child between events.
  await ctx.page.evaluate(w => {
    const t = w.tasks.at(-1)
    t.processes = Array.from({length:100},(_,i) => ({...t.processes[0],id:String(i),args:['{{missing}}']}))
    return window.benchline.save(w)
  },workspace)
  await ctx.page.reload()
  await click('Run once')
  await button('Back to task').waitFor()
  assert.equal(await dialog().getByRole('status').innerText(),'0 passed · 100 failed')
  assert.equal(await dialog().getByText(/Unknown variable/).count(),100)
  await click('Back to task')

  task.processes[1].args = ['-e',"setTimeout(()=>{},30000)"]
  task.processes[2].selected = true
  await ctx.page.evaluate(w => window.benchline.save(w),workspace)
  await ctx.launch()
  const {page} = ctx
  const start = async () => {
    await click('Run once')
    await dialog().getByText('Failed',{exact:true}).waitFor()
    await dialog().getByText('Running',{exact:true}).waitFor()
    await dialog().getByText('Queued',{exact:true}).waitFor()
    assert.match(await dialog().innerText(),/validator rejected result/)
  }
  await start()
  assert.equal((await session()).live,null)
  await assert.rejects(page.evaluate(t => window.benchline.start(t,''),task),/current operation/)
  await assert.rejects(page.evaluate(t => window.benchline.runOnce(t,()=>{}),task),/current operation/)
  await assert.rejects(page.evaluate(() => window.benchline.backup()),/current operation/)
  await ctx.app.evaluate(({BrowserWindow,dialog}) => {
    dialog.showMessageBoxSync = (_parent,options) => { globalThis.closePrompt = options; return 0 }
    BrowserWindow.getAllWindows()[0].close()
  })
  const prompt = await ctx.app.evaluate(() => globalThis.closePrompt)
  assert.match(prompt.message,/Run once/)
  assert.doesNotMatch(prompt.detail,/stay in history/)
  await click('Stop',dialog())
  await button('Back to task').waitFor({timeout:3000})
  assert.match(await dialog().innerText(),/Stopped · 0 passed · 1 failed/)
  assert.match(await dialog().innerText(),/Not run/)
  await click('Back to task')
  await start()
  await page.keyboard.press('Escape')
  await dialog().waitFor({state:'hidden',timeout:3000})
  assert.doesNotMatch(await readFile(join(data,'calls'),'utf8'),/Skipped/)
  assert.deepEqual((await session()).history,history)
  assert.deepEqual((await session()).workspace,workspace)
  await click('Run benchmark')
  await button('Stop benchmark').waitFor()
  assert.equal(await button('Run once').count(),0)
  await assert.rejects(page.evaluate(t => window.benchline.runOnce(t,()=>{}),task),/benchmark to finish/)
  await click('Stop benchmark')
  await button('Run benchmark').waitFor()
  assert.equal((await session()).history[0].state,'stopped')
  await click('Run history',page.locator('aside'))
  await page.locator('.history-name').first().click()
  await button('Run again').waitFor()
  assert.equal(await button('Run once').count(),0,'Saved reports only offer replay')
  console.log('Run once showed failures live, excluded simultaneous work and stopped without affecting the next benchmark')
}

export function verifyRunOnce() {
  return exercise(async ctx => {
    const {button, click, dialog, session, data, field} = ctx
    await ctx.app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(980,660))
    await ctx.page.waitForFunction(() => innerWidth === 980 && innerHeight === 660)
    await ctx.page.locator('.line-plot').waitFor()
    const once = button('Run once')
    assert.ok(await once.isVisible(), 'The task needs an explicit way to run the current selection once')
    assert.ok(await ctx.page.evaluate(() => document.querySelector('.metadata').getBoundingClientRect().right <
      document.querySelector('.head-actions').getBoundingClientRect().left))
    const all = ctx.page.getByRole('checkbox',{name:'Select all processes'})
    await all.click()
    assert.ok(await once.isDisabled())
    await ctx.page.getByRole('checkbox',{name:'Select Quick Sort'}).click()
    const before = await session()
    const summary = await ctx.page.locator('.run-summary').innerText()
    const runId = before.history.find(r => r.taskId === before.workspace.current).id
    const savedRun = () => ctx.page.evaluate(id => window.benchline.getRun(id),runId)
    const original = await savedRun()
    await once.press('Enter')
    await dialog().getByText('Passed',{exact:true}).waitFor()
    assert.equal(await dialog().getByText('Quick Sort',{exact:true}).count(),1)
    assert.doesNotMatch(await dialog().innerText(),/Radix Sort|Fastest|warmup 1/i)
    await ctx.page.keyboard.press('Escape')
    assert.ok(await once.evaluate(el => el === document.activeElement))
    assert.equal(await ctx.page.locator('.run-summary').innerText(),summary)
    assert.deepEqual((await session()).workspace,before.workspace)
    assert.deepEqual((await session()).history,before.history)
    await click('Undo task edit')
    assert.ok(await once.isDisabled(), 'Undo must still reverse the previous selection edit')
    await click('Redo task edit')
    assert.deepEqual((await session()).workspace,before.workspace)

    const task = fixture(before.workspace.tasks[0],data)
    const calls = join(data,'calls')
    const files = () => readdir(join(data,'workspace','runs'))
    const runs = await files()
    const invalid = input => ctx.page.evaluate(t => window.benchline.runOnce(t,()=>{}),input)
    await assert.rejects(invalid({...task,options:{...task.options,iterations:0}}),/iterations/)
    await assert.rejects(invalid({...task,processes:[]}),/Select at least one/)
    await assert.rejects(invalid({...task,processes:[{...task.processes[0],args:[false]}]}),/Invalid arguments/)

    const path = join(data,'commands.json')
    await writeFile(path,JSON.stringify(task))
    await writeFile(join(data,task.input.value),'seed')
    await ctx.pick(path)
    await click('New task')
    await click('Import JSON')
    await dialog().getByText('Review imported task').waitFor()
    await ctx.page.keyboard.press('Control+Enter')
    await click('Import task',dialog())
    await click('Edit Wrong setup')
    await click('Preview next iteration')
    await ctx.page.keyboard.press('Control+Enter')
    await click('Cancel',dialog())
    assert.equal(existsSync(calls),false)
    const imported = await session()
    await click('Run once')
    await button('Back to task').waitFor()
    assert.match(await dialog().innerText(),/1 passed · 1 failed/)
    assert.match(await dialog().innerText(),/Expected exit code 0, received 7/)
    assert.match(await dialog().innerText(),/Mismatch at character/)
    assert.match(await dialog().innerText(),/validator rejected result/)
    assert.doesNotMatch(await dialog().innerText(),/Skipped|Fastest/)
    await dialog().getByText(/^stderr ·/).click()
    await dialog().getByText(/^Output file ·/).press('Enter')
    await dialog().getByText('diagnostic on stderr',{exact:true}).waitFor()
    await dialog().getByText('seed small box',{exact:true}).waitFor()
    assert.ok(await dialog().evaluate(el => el.getBoundingClientRect().bottom <= innerHeight &&
      [...el.querySelectorAll('.modal-body,.modal-actions,section')].every(n => n.scrollWidth <= n.clientWidth)))
    assert.equal(await readFile(calls,'utf8'),
      'Wrong|measure|1|small box|seed\nchecked|wrong result\nFile|measure|1|small box|seed\nchecked|seed small box\n')
    await ctx.page.keyboard.press('Control+Enter')
    await ctx.page.keyboard.press('Control+z')
    await ctx.page.keyboard.press('Control+h')
    await click('Back to task')
    assert.deepEqual((await session()).workspace,imported.workspace)
    assert.equal(await ctx.page.locator('.run-summary').count(),0)
    await click('Settings')
    await click('Task defaults')
    await ctx.check('Save output previews').click()
    await click('Save changes')
    await click('Run once')
    await button('Back to task').waitFor()
    assert.match(await dialog().innerText(),/Output previews are off/)
    assert.equal(await dialog().locator('pre').count(),0)
    assert.doesNotMatch(await dialog().innerText(),/diagnostic on stderr/)
    await click('Back to task')
    await click('Configure')
    await field('Task output previews').selectOption('on')
    await click('Save changes')
    await click('Run once')
    await button('Back to task').waitFor()
    await dialog().getByText(/^Output file ·/).click()
    await dialog().getByText('seed small box',{exact:true}).waitFor()
    await click('Back to task')
    const checked = await session()
    await ctx.launch()
    const restarted = await session()
    assert.deepEqual(restarted.workspace,checked.workspace)
    assert.deepEqual(restarted.history,before.history)
    assert.deepEqual(await savedRun(),original)
    assert.deepEqual(await files(),runs)
    assert.equal(existsSync(join(data,'workspace','artifacts')),false)
    assert.equal(await dialog().count(),0)
    assert.doesNotMatch(JSON.stringify(await ctx.page.evaluate(() => window.benchline.diagnostics())),
      /diagnostic on stderr|validator rejected result|input with spaces|small box|Check input/)
    console.log('Run once verified real input, selection, checks, previews, undo and unchanged history after restart')
    await verifyLiveResults(ctx)
  },{isolatedReleases:true})
}
