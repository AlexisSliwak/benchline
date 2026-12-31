import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyPlanReview() {
  return exercise(async ctx=>{
    const {session,button,click,field,dialog,data,launch}=ctx
    const marker=join(data,'explicit-run')
    const {workspace,history}=await session()
    const task=workspace.tasks[0]
    task.name='Plan review'
    task.checks=[]
    task.preview=false
    task.variables=[{key:'size',cycle:true,value:'one\ntwo\nthree'}]
    Object.assign(task.options,{iterations:3,warmups:1,delayMs:100,keep:'none'})
    task.processes=task.processes.slice(0,3).map((p,i)=>({
      ...p,name:['First','Second','Skipped'][i],selected:i<2,
      env:[{key:'LOCAL_TAG',value:'sensitive-value'}],
      args:['-e',"require('fs').appendFileSync(process.argv[1],process.argv.slice(2).join(' ')+String.fromCharCode(10))",
        marker,'{{process}}','{{phase}}','{{iteration}}',i===2?'{{unused}}':'{{size}}']
    }))
    const prepare=async()=>{
      await ctx.page.evaluate(w=>window.benchline.save(w),workspace)
      await launch()
      await ctx.app.evaluate(({BrowserWindow})=>{
        const win=BrowserWindow.getAllWindows()[0]
        win.setMinimumSize(720,540)
        win.setContentSize(720,540)
      })
      await ctx.page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    }
    const menu=name=>ctx.page.getByRole('menuitem',{name,exact:true})
    const review=async()=>{
      await click('Run options')
      await menu('Review run plan').click()
      await dialog().getByRole('heading',{name:'Review run plan'}).waitFor()
    }
    await prepare()
    await review()
    const summary=await dialog().innerText()
    assert.match(summary,/8 executions/)
    assert.match(summary,/700 ms total delay/)
    assert.match(summary,/Output previews off/)
    assert.match(summary,/LOCAL_TAG/)
    assert.doesNotMatch(summary,/sensitive-value|unused|has no value/)
    await dialog().getByText('Preview execution order',{exact:true}).click()
    const sequence=dialog().locator('.review-sequence')
    await field('Execution number').waitFor()
    assert.match(await sequence.innerText(),/Warmup 1 · First/)
    await click('First measurement')
    assert.equal(await field('Execution number').inputValue(),'3')
    await field('Execution number').fill('5')
    assert.match(await sequence.innerText(),/Iteration 2 · Second/)
    assert.match(await sequence.innerText(),/Second measure 2 two/)
    await field('Execution number').fill('9')
    assert.equal(await field('Execution number').getAttribute('aria-invalid'),'true')
    assert.ok(await button('Next execution').isDisabled())
    await click('Last execution')
    assert.match(await sequence.innerText(),/Iteration 3 · Second/)
    await click('Previous execution')
    assert.match(await sequence.innerText(),/Iteration 3 · First/)
    assert.ok(await dialog().evaluate(el=>[el,...el.querySelectorAll('.modal-actions,.modal-body,.review-sequence')].every(part=>part.scrollWidth<=part.clientWidth+1)))
    await click('Cancel',dialog())
    await ctx.page.keyboard.press('Control+k')
    await field('Search tasks').fill('review run plan')
    await field('Search tasks').press('Enter')
    await dialog().getByRole('heading',{name:'Review run plan'}).waitFor()
    await field('Run label').fill('Trial A')
    await field('Run label').press('Enter')
    assert.equal(existsSync(marker),false,'Reviewing or entering a label must never execute a command')
    assert.deepEqual((await session()).history,history)
    assert.equal((await session()).draft,undefined)
    await click('Run benchmark',dialog())
    await dialog().waitFor({state:'hidden'})
    await ctx.page.locator('.run-picker').getByText('Trial A').waitFor({timeout:60000})
    const after=await session()
    assert.equal(after.history.length,history.length+1)
    assert.equal(after.history[0].failed,0)
    assert.deepEqual((await readFile(marker,'utf8')).trim().split('\n'),[
      'First warmup 1 one','Second warmup 1 one',
      'First measure 1 one','Second measure 1 one',
      'Second measure 2 two','First measure 2 two',
      'First measure 3 three','Second measure 3 three'
    ])
    await review()
    await click('Recent run labels')
    await menu('Trial A').click()
    assert.equal(await field('Run label').inputValue(),'Trial A')
    assert.ok(await field('Run label').evaluate(el=>el===document.activeElement && el.selectionEnd-el.selectionStart===el.value.length))
    await click('Cancel',dialog())
    for (const p of task.processes) p.selected=false
    await prepare()
    await review()
    assert.ok(await button('Run benchmark',dialog()).isDisabled())
    assert.match(await dialog().innerText(),/Select at least one process/)
    await click('Cancel',dialog())
    for (const p of task.processes) p.selected=true
    task.options.iterations=10000
    await prepare()
    await review()
    assert.ok(await button('Run benchmark',dialog()).isDisabled())
    assert.match(await dialog().innerText(),/20,000 executions or fewer/)
    assert.match(await dialog().innerText(),/“unused” has no value/)
    await click('Configure',dialog())
    await field('Iterations').waitFor()
    assert.equal(await field('Iterations').inputValue(),'10000')
    await click('Cancel',dialog())
    assert.deepEqual((await session()).history,after.history)
    console.log('Plan preview matches real execution order, blocks invalid sizes and reuses labels only on request')
  },{isolatedReleases:true})
}

export function verifyEstimatedWork() {
  return exercise(async ({app,page,session})=>{
    const {history}=await session()
    const run=await page.evaluate(id=>window.benchline.getRun(id),history[0].id)
    const sample=run.samples[0]
    run.task.processes=run.task.processes.slice(0,2)
    Object.assign(run.task.options,{iterations:3,warmups:0,delayMs:1000})
    Object.assign(run,{id:'estimate-test',startedAt:Date.now(),endedAt:null,iterations:3,processes:2,
      completed:0,failed:0,total:6,samples:[],state:'running'})
    const send=event=>app.evaluate(({BrowserWindow},event)=>BrowserWindow.getAllWindows()[0].webContents.send('progress',event),event)
    const add=(process,iteration,wallMs,errors=[])=>send({type:'sample',id:run.id,
      sample:{...sample,processId:run.task.processes[process].id,iteration,warmup:false,wallMs,errors}})
    const estimate=page.locator('.progress-box span[title^="Estimated from"] b')
    await send({type:'start',run})
    await add(0,1,1000)
    await page.getByText('5 executions remaining').waitFor()
    assert.equal(await estimate.count(),0)
    await add(1,1,2000)
    await page.getByText('4 executions remaining').waitFor()
    assert.equal(await estimate.innerText(),'9 s')
    await send({type:'pause',id:run.id,pause:{phase:'paused',since:Date.now()}})
    await page.getByText('Ready to resume').waitFor()
    assert.equal(await estimate.innerText(),'9 s')
    await send({type:'pause',id:run.id,pause:null})
    await add(1,2,800,['Failed check'])
    await page.getByText('3 executions remaining').waitFor()
    assert.equal(await estimate.count(),0)
    assert.deepEqual((await session()).history,history)
    console.log('Work estimates wait for measured timings, hold through pauses and stop on failure')
  },{isolatedReleases:true})
}
