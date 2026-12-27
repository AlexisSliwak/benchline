import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const focused = locator => locator.evaluate(node => document.activeElement===node)
const fits = container => container.evaluate(el => el.scrollWidth<=el.clientWidth+1 &&
  [...el.querySelectorAll('.modal-actions,.modal-body,.once-status,.once-find,section,.once-output,.failure-pages,.failure-group')]
    .every(node => node.scrollWidth<=node.clientWidth+1))

async function checkLiveFailures({app,page,session,button,click,field,dialog}) {
  const {history} = await session()
  const saved = await page.evaluate(id => window.benchline.getRun(id),history[0].id)
  const {task,samples,machine,previews,...info} = saved
  const processes = task.processes.filter(p => p.selected).slice(0,2).map(p => ({...p,name:'Worker'}))
  const id = 'grouped-errors'
  const send = (...events) => app.evaluate(({BrowserWindow},events) => {
    for (const event of events) BrowserWindow.getAllWindows()[0].webContents.send('progress',event)
  },events)
  const failure = (i,iteration,errors,warmup=false) => ({
    ...samples[0],processId:processes[i].id,iteration,errors,warmup
  })
  const common = 'Repeated diagnostic'
  const initial = [failure(0,1,['Exit 7',common,common],true),failure(1,1,[common],true),
    ...Array.from({length:6},(_,i) => failure(1,i+1,['Other '+i,common]))]
  const run = {...info,id,task:{...task,processes},state:'running',endedAt:null,machine,previews,processes:2,
    total:2*(info.iterations+task.options.warmups),completed:initial.length,failed:initial.length,samples:initial}
  await send({type:'start',run})
  await page.locator('.run-notice').getByText(/2 · Worker · Iteration 6/).waitFor()
  await click('Copy latest error')
  await click('Review failures')
  const panel = page.getByRole('region',{name:'Failed executions'})
  await click('Group by error',panel)
  await panel.getByText('1–6 of 8 messages').waitFor()
  await click('Last page of messages',panel)
  await click('Show 1 execution · Other 5',panel)
  assert.ok(await focused(button('Back to messages',panel)))
  assert.match(await panel.locator('.failure-row').innerText(),/Iteration 6/)
  await click('Back to messages',panel)
  await panel.getByText('7–8 of 8 messages').waitFor()
  await click('First page of messages',panel)
  const entry = button('Show 8 executions · '+common,panel)
  await entry.press('Enter')
  await click('Copy grouped error',panel)
  assert.deepEqual(await app.evaluate(() => globalThis.copies.splice(0)),['Other 5',common])
  await click('Last page of failures',panel)
  const first = panel.locator('.failure-row').first()
  await first.focus()
  await send({type:'sample',id,sample:failure(0,1,[common])})
  await panel.getByText('7–9 of 9 failures').waitFor()
  assert.ok(await focused(first))
  await first.press('Enter')
  await dialog().getByText('Other 4',{exact:true}).waitFor()
  await click('Done',dialog())
  assert.ok(await focused(first))
  await click('Back to messages',panel)
  await field('Failure phase').selectOption('warmup')
  await field('Find failures').fill('rePEAted')
  await panel.getByText('1 message',{exact:true}).waitFor()
  await button('Show 2 executions · '+common,panel).waitFor()
  assert.ok(await fits(panel))
  await field('Find failures').evaluate(el => el.setSelectionRange(1,4))
  await send({type:'end',info:{...info,id,state:'stopped',completed:9,failed:9,total:run.total,processes:2}})
  await page.locator('.run-notice').getByText(/Benchmark stopped/).waitFor()
  assert.deepEqual(await field('Find failures').evaluate(el =>
    [document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,1,4])
  await click('Group by error',panel)
  assert.equal(await panel.locator('.failure-row').count(),2)
  await click('Dismiss notice')
  assert.deepEqual((await session()).history,history)
}

export function verifyQuickImprovements() {
  return exercise(async ctx => {
    const {app,page,data,session,click,button,dialog,pick} = ctx
    await app.evaluate(({BrowserWindow,clipboard}) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
      globalThis.copies = []
      clipboard.writeText = value => {
        if (globalThis.unavailable) throw Error('Unavailable')
        globalThis.copies.push(value)
      }
    })
    await page.waitForFunction(() => innerWidth===720 && innerHeight===540)
    await checkLiveFailures(ctx)
    const initial = await session()
    const example = initial.workspace.tasks.find(t => t.id===initial.workspace.current)
    const base = {...example,cwd:data,checks:[],preview:true,options:{...example.options,order:'grouped',timeoutMs:60000}}
    const spec = {...example.processes[0],command:'{{node}}',checks:[],output:'stdout',selected:true}
    const file = join(data,'quick-check.json')
    const modal = dialog()
    const current = modal.locator('section[aria-current=true]')
    const find = modal.getByRole('searchbox',{name:'Find results'})
    const result = name => modal.getByRole('region',{name,exact:true})
    const done = button('Back to task',modal)
    await pick(file)
    const load = async task => {
      await writeFile(file,JSON.stringify(task))
      await click('New task')
      await click('Import JSON')
      await click('Import task',modal)
      await page.getByRole('heading',{name:task.name,exact:true}).waitFor()
      return (await session()).workspace
    }
    const show = async name => {
      await current.getByText(name,{exact:true}).waitFor()
      assert.ok(await current.evaluate(el => {
        const area = el.closest('.modal-body').getBoundingClientRect()
        const row = el.querySelector('.row').getBoundingClientRect()
        return row.top>=area.top-1 && row.bottom<=area.bottom+1
      }))
    }
    const waiting = ['-e','setTimeout(()=>{},45000)']
    await load({...base,name:'Long selection',processes:Array.from({length:100},(_,i) =>
      ({...spec,id:'slot'+i,name:'Slot '+(i+1),args:i===98 ? waiting : ['{{unknown}}']}))})
    await click('Run once')
    await result('Slot 99').getByText('Running',{exact:true}).waitFor({timeout:20000})
    await click('Failures only',modal)
    await page.keyboard.press('Control+f')
    assert.ok(await focused(find))
    await find.fill('UNKNOWN variable')
    await modal.getByText('1 of 98',{exact:true}).waitFor()
    await find.press('Shift+Enter')
    await show('Slot 98')
    await find.press('Enter')
    await show('Slot 1')
    await click('Focus result',modal)
    assert.ok(await focused(current))
    await page.keyboard.press('Control+f')
    await find.fill('Slot 99')
    await modal.getByText('No matches',{exact:true}).waitFor()
    await find.press('Escape')
    assert.equal(await find.inputValue(),'')
    await click('Show running',modal)
    await show('Slot 99')
    assert.equal(await button('Failures only',modal).getAttribute('aria-pressed'),'false')
    await click('Stop',modal)
    await done.waitFor()
    assert.match(await modal.innerText(),/Stopped · 0 passed · 98 failed · 2 unfinished/)
    assert.ok(await fits(modal))
    await done.click()

    const flag = join(data,'mode')
    const calls = () => readFile(join(data,'calls'),'utf8')
    await writeFile(flag,'broken')
    await writeFile(join(data,'attempt.cjs'),[
      "const fs = require('node:fs')",
      "const mode = fs.readFileSync('mode','utf8')",
      "const id = process.argv[2]",
      "fs.appendFileSync('calls',id)",
      "if (id==='c' && mode==='wait') setTimeout(()=>{},45000)",
      "if (id==='a' && mode==='changed') process.exitCode=6",
      "if (id==='d' && mode==='broken') process.exitCode=7",
      "process.stdout.write(id==='b' ? Buffer.from([0,255,1]) : id==='c' && mode==='broken' ? 'wrong' :",
      "  id==='d' && mode==='broken' ? 'x'.repeat(4096)+'y' : 'base')"
    ].join('\n'))
    const same = {kind:'same',source:'result',value:'',args:[],extra:''}
    const processes = ['Duplicate','Binary','Duplicate','Recovered'].map((name,i) => ({
      ...spec,id:'abcd'[i],name,args:['attempt.cjs','abcd'[i]],checks:i===2 ? [same] : [],
      output:i===1 ? 'exit' : 'stdout',env:[{key:'PRIVATE',value:'private-value'}]
    }))
    const workspace = await load({...base,name:'Retry changes',processes})
    const retry = async mode => {
      await writeFile(flag,mode)
      await click('Review retry',modal)
      await click('Run retry',modal)
    }
    await click('Run once')
    await done.waitFor()
    await find.fill('private-value')
    await modal.getByText('No matches',{exact:true}).waitFor()
    await find.press('Escape')
    const recovered = result('Recovered')
    const binary = result('Binary')
    await click('Copy error',recovered)
    await recovered.getByText(/^stdout ·/).click()
    await click('Copy preview',recovered)
    await click('Copy SHA-256',recovered)
    await binary.getByText(/^stdout ·/).click()
    await click('Copy hex preview',binary)
    await click('Copy exit code',binary)
    const expected = ['Expected exit code 0, received 7.','x'.repeat(4096),
      createHash('sha256').update('x'.repeat(4096)+'y').digest('hex'),'00ff01','0']
    assert.deepEqual(await app.evaluate(() => globalThis.copies),expected)
    await app.evaluate(() => { globalThis.unavailable=true })
    await result('1 · Duplicate').getByText(/^stdout ·/).click()
    await click('Copy output',result('1 · Duplicate'))
    await result('1 · Duplicate').getByText('Copy unavailable').waitFor()
    assert.ok(await fits(modal))
    assert.equal(await calls(),'abcd')
    await retry('wait')
    await result('3 · Duplicate').getByText('Running',{exact:true}).waitFor()
    await click('Stop',modal)
    await done.waitFor()
    await modal.getByText('2 without a retry result').waitFor()
    assert.equal(await button('Compare attempts',result('3 · Duplicate')).count(),0)
    await click('2 without a retry result',modal)
    assert.equal(await button('Original results',modal).getAttribute('aria-pressed'),'true')
    assert.equal(await modal.getByRole('region').count(),2)
    await recovered.getByText('No result in the latest retry').waitFor()
    const partial = await calls()
    assert.ok(['abcda','abcdac'].includes(partial))
    await retry('changed')
    await done.waitFor()
    await modal.getByText('1 now passing').waitFor()
    await modal.getByText('1 still failing').waitFor()
    await modal.getByText('1 new failure').waitFor()
    await click('1 new failure',modal)
    assert.equal(await modal.getByRole('region').count(),1)
    await result('1 · Duplicate').getByText('Original passed').waitFor()
    await click('1 still failing',modal)
    await result('3 · Duplicate').getByText('Original failed').waitFor()
    await click('1 now passing',modal)
    assert.equal(await modal.getByRole('region').count(),1)
    assert.ok(await recovered.isVisible())
    await click('Review retry',modal)
    await modal.getByText('2 failed processes',{exact:true}).waitFor()
    await click('Cancel',modal)
    assert.equal(await button('1 now passing',modal).getAttribute('aria-pressed'),'true')
    await click('1 now passing',modal)
    assert.equal(await modal.getByRole('region').count(),3)
    await find.fill('duplicate')
    await find.press('Enter')
    await show('3 · Duplicate')
    await click('Original results',modal)
    await show('3 · Duplicate')
    await click('Retry results',modal)
    await show('3 · Duplicate')
    await find.press('Escape')
    await click('Compare attempts',recovered)
    const comparison = recovered.getByRole('group',{name:'Attempt comparison'})
    await comparison.getByText(/Size or SHA-256 differs/).waitFor()
    await comparison.getByLabel('Compare attempts by').selectOption('exit')
    await comparison.getByText('Exit codes differ').waitFor()
    assert.ok(await comparison.evaluate(el => {
      const box = el.getBoundingClientRect()
      const panel = el.closest('.modal-body').getBoundingClientRect()
      return box.top>=panel.top-1 && box.bottom<=panel.bottom+1
    }),'Opening a comparison at the bottom should bring it into view')
    await click('Compare output',modal)
    assert.match(await modal.getByLabel('Second process').locator('option').nth(1).innerText(),/^3 · Duplicate/)
    assert.ok(await fits(modal))
    assert.equal(await calls(),partial+'acd')
    await retry('fixed')
    await done.waitFor()
    await modal.getByText('1 now passing').waitFor()
    await modal.getByText('1 without a retry result').waitFor()
    await click('Original results',modal)
    await recovered.getByText('No result in the latest retry').waitFor()
    await click('Run selection again',modal)
    await done.waitFor()
    assert.equal(await button('Compare attempts',modal).count(),0)
    assert.equal(await calls(),partial+'acdacabcd')
    await done.click()
    assert.deepEqual((await session()).workspace,workspace)
    await writeFile(flag,'broken')
    await load({...base,name:'Private check',processes:[processes[3]],preview:false})
    await click('Run once')
    await done.waitFor()
    await retry('fixed')
    await done.waitFor()
    await click('Compare attempts',recovered)
    await comparison.getByText(/Output previews were disabled/).waitFor()
    assert.equal(await modal.locator('pre').count(),0)
    assert.equal(await modal.getByRole('button',{name:/^Copy/}).count(),0)
    assert.deepEqual(await app.evaluate(() => globalThis.copies),expected)
    await done.click()
    assert.deepEqual((await session()).history,initial.history)
    assert.doesNotMatch(JSON.stringify(await page.evaluate(() => window.benchline.diagnostics())),
      /attempt\.cjs|private-value|Repeated diagnostic|xxxx/)
    console.log('Grouped live errors, found long results, copied visible values and compared only the latest completed retry pairs')
  },{isolatedReleases:true})
}
