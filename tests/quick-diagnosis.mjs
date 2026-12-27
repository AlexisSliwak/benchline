import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyQuickDiagnosis() {
  return exercise(async ({app,page,data,session,dialog,button,click,pick}) => {
    const resize = async (width,height) => {
      await app.evaluate(({BrowserWindow},[w,h]) => {
        const win = BrowserWindow.getAllWindows()[0]
        win.setMinimumSize(720,540)
        win.setContentSize(w,h)
      },[width,height])
      await page.waitForFunction(([w,h]) => innerWidth===w && innerHeight===h,[width,height])
    }
    const modal = dialog()
    const fits = async () => assert.ok(await modal.evaluate(el => el.getBoundingClientRect().bottom<=innerHeight &&
      [el,...el.querySelectorAll('.modal-actions,.modal-body,.once-status,.once-compare,.review-finder,section')]
        .every(node => node.scrollWidth<=node.clientWidth)))
    const initial = await session()
    const example = initial.workspace.tasks.find(t => t.id===initial.workspace.current)
    const file = join(data,'quick.json')
    const calls = join(data,'invocations')
    const flag = join(data,'mode')
    const log = () => readFile(calls,'utf8')
    const load = async task => {
      await writeFile(file,JSON.stringify(task))
      await click('New task')
      await click('Import JSON')
      await click('Import task',modal)
      await page.getByRole('heading',{name:task.name,exact:true}).waitFor()
      return session()
    }
    await pick(file)
    await writeFile(flag,'broken')
    await writeFile(join(data,'check.cjs'),`
      const fs = require('node:fs')
      const [name,phase,iteration,size] = process.argv.slice(2)
      fs.appendFileSync('invocations', [name,phase,iteration,size].join('|')+'\\n')
      const mode = fs.readFileSync('mode','utf8')
      const candidate = name==='Candidate'
      if (candidate && mode==='wait') setTimeout(()=>{},30000)
      if (candidate && mode==='exit') process.exitCode = 7
      process.stdout.write('x'.repeat(4096) + (candidate && mode!=='fixed' ? 'a' : 'b'))
      process.stderr.write(candidate ? 'candidate detail' : 'common detail')
    `)
    await writeFile(join(data,'validate.cjs'),`
      const [kind,name] = process.argv.slice(2)
      require('node:fs').appendFileSync('invocations',kind+'|'+name+'\\n')
    `)
    const validator = kind => ({kind:'custom',source:'result',value:'{{node}}',extra:'',
      args:['validate.cjs',kind,'{{process}}','{{result}}']})
    const same = {kind:'same',source:'result',value:'',extra:'',args:[]}
    const task = {...example,name:'Diagnose output',cwd:data,checks:[validator('shared')],preview:true,
      variables:[{key:'size',value:'small\nunused-cycle',cycle:true}],
      options:{...example.options,order:'grouped',keep:'all',iterations:5,warmups:2,timeoutMs:30000},
      processes:['Inactive','Reference','Passed peer','Candidate'].map((name,i) => ({
        ...example.processes[0],name,id:'check-'+i,selected:i!==0,command:'{{node}}',output:'stdout',
        args:['check.cjs','{{process}}','{{phase}}','{{iteration}}','{{size}}'],
        env:[{key:'PROFILE',value:'hidden-profile'}],checks:i===3 ? [same,validator('specific')] : []
      }))}
    await resize(1200,800)
    const imported = await load(task)
    assert.equal(existsSync(calls),false)
    const command = name => name+'|measure|1|small\n'
    const checked = name => command(name)+'shared|'+name+'\n'
    const candidate = checked('Candidate')+'specific|Candidate\n'
    const all = checked('Reference')+checked('Passed peer')+candidate
    const retry = button('Review retry',modal)
    const finished = button('Back to task',modal)
    await click('Run once')
    await finished.waitFor()
    assert.equal(await log(),all)
    assert.ok(await retry.isVisible(),'Completed failures need a reviewable, scoped retry')
    await click('Compare output',modal)
    const comparison = modal.locator('.output-comparison')
    await comparison.getByText(/Size or SHA-256 differs/).waitFor()
    assert.match(await comparison.innerText(),/Candidate · Failed/)
    assert.equal(await comparison.locator('mark').count(),0,'The first 4 KiB cannot explain this difference')
    const source = modal.getByRole('combobox',{name:'Compare source'})
    await source.selectOption('stderr')
    await comparison.getByText(/Line 1, column 2/).waitFor()
    await source.selectOption('exit')
    await comparison.getByText(/Exit codes match/).waitFor()
    await source.selectOption('result')
    await modal.getByRole('combobox',{name:'Second process'}).selectOption({index:1})
    await comparison.getByText(/Size and SHA-256 match/).waitFor()
    await fits()
    await click('Compare output',modal)
    await click('Failures only',modal)
    await modal.getByRole('region',{name:'Candidate'}).getByText(/^stderr ·/).click()
    await retry.press('Control+Enter')
    assert.equal(await log(),all)
    await retry.press('Enter')
    await modal.getByRole('heading',{name:'Review retry',exact:true}).waitFor()
    const review = await modal.innerText()
    assert.match(review,/2 executions/)
    assert.match(review,/Matches first process/)
    assert.match(review,/check.cjs Candidate measure 1 small/)
    assert.match(review,/validate.cjs shared Reference \{\{result\}\}/)
    assert.match(review,/validate.cjs shared Candidate \{\{result\}\}/)
    assert.match(review,/validate.cjs specific Candidate \{\{result\}\}/)
    assert.ok(review.includes(initial.bundledPaths.node))
    const process = modal.getByRole('region',{name:'Selected processes'}).locator('article').filter({hasText:'Candidate'})
    await process.getByText(/^Full command/).press('Enter')
    await process.getByText('Arg 5',{exact:true}).waitFor()
    await process.getByText('small',{exact:true}).waitFor()
    assert.doesNotMatch(await modal.textContent(),/Passed peer|Inactive|hidden-profile|unused-cycle/)
    await page.keyboard.press('Control+f')
    const find = modal.getByRole('searchbox',{name:'Find a command'})
    assert.ok(await find.evaluate(el => el===document.activeElement))
    await find.fill('specific')
    await modal.locator('article[aria-current=true]').getByText(/validate.cjs specific/).waitFor()
    await find.press('Control+Enter')
    await find.press('Escape')
    await fits()
    await page.keyboard.press('Escape')
    await retry.waitFor()
    assert.ok(await retry.evaluate(el => el===document.activeElement))
    assert.equal(await button('Failures only',modal).getAttribute('aria-pressed'),'true')
    await modal.getByText('candidate detail',{exact:true}).waitFor()
    assert.equal(await log(),all,'Reviewing and cancelling never execute anything')

    await resize(720,540)
    await writeFile(flag,'wait')
    await retry.click()
    await button('Run retry',modal).waitFor()
    assert.ok(await modal.locator('.review-columns h3').evaluateAll(headings => headings.length===2 && headings.every(h =>
      h.getBoundingClientRect().bottom<=h.closest('.modal-body').getBoundingClientRect().bottom)),
    'Both command groups should be visible at narrow widths')
    await find.fill('specific')
    assert.ok(await modal.locator('article[aria-current=true] .review-program').evaluate(node => {
      const {top,bottom} = node.getBoundingClientRect()
      return ['section','.modal-body'].every(selector => {
        const bounds = node.closest(selector).getBoundingClientRect()
        return top>=bounds.top && bottom<=bounds.bottom
      })
    }))
    await fits()
    await click('Run retry',modal)
    await modal.getByRole('region',{name:'Candidate'}).getByText('Running',{exact:true}).waitFor()
    await page.waitForFunction(() => document.querySelector('.once-dialog .status.good'))
    await click('Stop',modal)
    await finished.waitFor()
    assert.match(await modal.innerText(),/Stopped · 1 passed · 0 failed/)
    assert.equal(await retry.count(),0,'Stopping a command must not turn it into a failed check')
    await click('Original results',modal)
    await modal.getByText('2 passed · 1 failed').waitFor()
    await retry.click()
    await click('Cancel',modal)
    const partial = await log()
    assert.ok([all+checked('Reference'),all+checked('Reference')+command('Candidate')].includes(partial))
    const pair = checked('Reference')+candidate
    await writeFile(flag,'broken')
    await retry.click()
    await click('Run retry',modal)
    await modal.getByText('1 passed · 1 failed').waitFor()
    assert.match(await modal.innerText(),/Matches first process · Different from/)
    assert.equal(await log(),partial+pair)
    await writeFile(flag,'fixed')
    await retry.click()
    await modal.getByText(/replaces the previous retry results/).waitFor()
    await click('Run retry',modal)
    await modal.getByText('2 passed · 0 failed').waitFor()
    assert.equal(await log(),partial+pair.repeat(2))
    assert.doesNotMatch(await modal.innerText(),/Passed peer|Inactive/)
    await click('Original results',modal)
    await modal.getByText('2 passed · 1 failed').waitFor()
    await click('Retry results',modal)
    await click('Compare output',modal)
    await comparison.getByText(/Size and SHA-256 match/).waitFor()
    await fits()
    await click('Run selection again',modal)
    await modal.getByText('3 passed · 0 failed').waitFor()
    assert.equal(await button('Original results',modal).count(),0)
    assert.equal(await log(),partial+pair.repeat(2)+all)
    await finished.click()
    assert.deepEqual((await session()).workspace,imported.workspace)

    await writeFile(flag,'exit')
    const noPreview = await load({...task,name:'No previews',preview:false,checks:[],
      processes:task.processes.map(p => ({...p,checks:[],output:p.name==='Passed peer' ? 'exit' : 'stdout'}))})
    await click('Run once')
    await finished.waitFor()
    await click('Compare output',modal)
    await comparison.getByText(/Output previews were disabled/).waitFor()
    assert.doesNotMatch(await modal.textContent(),/candidate detail|common detail/)
    const second = modal.getByRole('combobox',{name:'Second process'})
    await second.selectOption({index:1})
    await comparison.getByText(/Choose two exit codes or two captured outputs/).waitFor()
    await modal.getByRole('combobox',{name:'First process'}).selectOption({index:1})
    assert.equal(await second.inputValue(),'0','Choosing the opposite side should swap the processes')
    await source.selectOption('exit')
    await second.selectOption({index:2})
    await comparison.getByText(/Exit codes differ/).waitFor()
    await fits()
    const previous = await log()
    await retry.click()
    await modal.getByText('1 execution',{exact:true}).waitFor()
    assert.doesNotMatch(await modal.textContent(),/Reference|Passed peer|Inactive|hidden-profile/)
    await click('Run retry',modal)
    await modal.getByText('0 passed · 1 failed').waitFor()
    await fits()
    assert.equal(await log(),previous+command('Candidate'))
    await finished.click()
    assert.deepEqual((await session()).workspace,noPreview.workspace)

    // A setup error has no captured output. A rule on the reference itself has no candidate.
    const unavailable = await load({...task,name:'Missing output',checks:[
      validator('first'),{...validator('last'),args:['validate.cjs','last','literal','{{result}}']}
    ],processes:[
      {...task.processes[1],args:['{{undefinedInput}}'],checks:[same]},
      task.processes[2]
    ]})
    await click('Run once')
    await finished.waitFor()
    await click('Compare output',modal)
    await comparison.getByText(/Missing output for this sample/).waitFor()
    await retry.click()
    await modal.getByText(/No comparison will run/).waitFor()
    const validators = await modal.getByRole('region',{name:'Custom validators'}).locator('.review-program').allTextContents()
    assert.equal(validators.length,2)
    assert.match(validators[0],/validate.cjs first Reference/)
    assert.match(validators[1],/validate.cjs last literal/)
    const beforeRetry = await log()
    await click('Run retry',modal)
    await finished.waitFor()
    assert.match(await modal.innerText(),/Matches first process has no other output to compare/)
    assert.match(await modal.innerText(),/Unknown variable/)
    assert.equal(await log(),beforeRetry,'A setup failure must not run the unrelated process')
    await finished.click()
    const after = await session()
    assert.equal(after.live,null)
    assert.deepEqual(after.workspace,unavailable.workspace)
    assert.deepEqual(after.history,initial.history)
    assert.doesNotMatch(JSON.stringify(await page.evaluate(() => window.benchline.diagnostics())),
      /hidden-profile|validate\.cjs|candidate detail|unused-cycle/)
    console.log('Compared temporary outputs, reviewed scoped commands, stopped and retried without altering the selection or history')
  },{isolatedReleases:true})
}
