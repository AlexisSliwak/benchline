import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyProcessVariants() {
  return exercise(async ctx=>{
    const {session,launch,click,field,button,dialog,data}=ctx
    const log=join(data,'calls')
    await writeFile(join(data,'variant.cjs'),[
      "const fs=require('node:fs')",
      "const [flag,value,output]=process.argv.slice(2)",
      "const input=fs.readFileSync(0,'utf8')",
      "fs.appendFileSync('calls',JSON.stringify([flag,value,process.env.TEST_NAME,input])+'\\n')",
      "fs.writeFileSync(output,'ok')"
    ].join('\n'))
    const {workspace}=await session()
    const task=workspace.tasks[0]
    const p=task.processes[0]
    task.processes=[p]
    const [rule]=task.checks
    task.checks=[]
    Object.assign(task.options,{iterations:1,warmups:0,keep:'none'})
    task.overrides=Object.keys(task.options)
    Object.assign(p,{name:'Tool',cwd:data,args:['variant.cjs','--value','base','{{output}}'],
      stdin:{type:'text',value:'kept'},output:'file',file:'{{output}}',env:[{key:'TEST_NAME',value:'private-override'}],
      checks:[{...rule,kind:'exact',value:'ok'}]})
    await ctx.page.evaluate(w=>window.benchline.save(w),workspace)
    const page=await launch()
    const before=await session()
    await ctx.app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    await click('Tool options')
    await page.getByRole('menuitem',{name:'Create variants'}).click()
    const values=field('Argument values')
    const target=field('Argument to vary')
    assert.ok(await button('Review variants').isDisabled())
    assert.equal(await target.inputValue(),'3')
    await target.selectOption('2')
    await click('Generate range')
    await field('Start').fill('1')
    await field('End').fill('3')
    await field('Step').fill('1')
    await click('Use values')
    assert.equal(await values.inputValue(),'1\n2\n3')
    await values.fill('1\n2\u202e\n3')
    await click('Review variants')
    await dialog().getByText(/Line 2.*direction/).waitFor()
    assert.equal(await values.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'2\u202e')
    await values.fill('base')
    await click('Review variants')
    await dialog().getByText('Matches original',{exact:true}).waitFor()
    assert.ok(await button('Add 1 process').isEnabled())
    assert.equal(await dialog().getByRole('button',{name:/unique process/}).count(),0)
    await click('Back to values')
    await values.fill('1\n2\n{{missingSize}}')
    await click('Review variants')
    await dialog().getByText(/missingSize.*has no value/).waitFor()
    await click('Back to values')
    const list='1\n2\n  x "quoted" | y  \n2\nbase'
    await values.fill(list)
    await page.reload()
    await values.waitFor()
    assert.equal(await values.inputValue(),list)
    assert.equal(await field('Argument to vary').inputValue(),'2')
    await click('Review variants')
    const name=field('Process name on line 1')
    await name.fill('First variation')
    await page.getByRole('checkbox',{name:'Select line 2 for the next run'}).click()
    assert.match(await dialog().innerText(),/2 repeated lines/)
    assert.match(await dialog().innerText(),/Matches original/)
    assert.ok(await button('Add 5 processes').isEnabled())
    assert.doesNotMatch(await dialog().innerText(),/private-override/)
    assert.ok(await dialog().evaluate(el=>[el,...el.querySelectorAll('.batch-row,.modal-actions')].every(e=>e.scrollWidth<=e.clientWidth)))
    const choice=(await session()).draft
    assert.deepEqual(choice.variant,{processId:p.id,argument:2})
    assert.doesNotMatch(JSON.stringify(choice),/private-override/)
    await page.reload()
    await name.waitFor()
    assert.equal(await name.inputValue(),'First variation')
    await click('Back to values')
    assert.equal(await target.inputValue(),'2')
    await click('Review variants')
    await dialog().locator('.batch-row summary').nth(2).click()
    const json=JSON.parse(await dialog().locator('pre').innerText())
    assert.deepEqual(json.args,['variant.cjs','--value','  x "quoted" | y  ','{{output}}'])
    await click('Add 3 unique processes')
    await dialog().waitFor({state:'hidden'})
    const saved=await session()
    assert.equal(saved.draft,undefined)
    assert.deepEqual(saved.history,before.history)
    assert.equal(existsSync(log),false)
    assert.equal(saved.workspace.tasks[0].processes.length,4)
    const [original,first,second,third]=saved.workspace.tasks[0].processes
    assert.deepEqual(original,p)
    assert.equal(first.id,choice.choices[0].id)
    assert.equal(first.name,'First variation')
    assert.equal(second.selected,false)
    assert.deepEqual(third.checks,p.checks)
    assert.deepEqual(third.env,p.env)
    await click('Undo task edit')
    assert.deepEqual((await session()).workspace,before.workspace)
    await click('Redo task edit')
    assert.deepEqual((await session()).workspace,saved.workspace)
    assert.equal(existsSync(log),false)
    await click('Run benchmark')
    await page.locator('.run-picker').getByText('Latest run',{exact:true}).waitFor({timeout:60000})
    const {history}=await session()
    assert.equal(history.length,before.history.length+1)
    const [completed]=history
    assert.equal(completed.state,'completed')
    assert.equal(completed.completed,3)
    assert.equal(completed.failed,0)
    const calls=(await readFile(log,'utf8')).trim().split('\n').map(line=>JSON.parse(line))
    assert.deepEqual(calls,['base','1','  x "quoted" | y  '].map(value=>['--value',value,'private-override','kept']))
    await click('Tool options')
    await page.getByRole('menuitem',{name:'Create variants'}).click()
    await target.selectOption('4')
    await values.fill('--extra')
    await click('Review variants')
    await dialog().locator('summary').click()
    assert.deepEqual(JSON.parse(await dialog().locator('pre').innerText()).args,[...p.args,'--extra'])
    await click('Cancel',dialog())
    await click('Discard changes')
    assert.deepEqual((await session()).workspace,saved.workspace)
    assert.equal((await session()).draft,undefined)
    console.log('Verified process variants, recovered edits, command boundaries, explicit execution and single-step undo')
  },{isolatedReleases:true})
}
