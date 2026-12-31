import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyTargetedOnce() {
  return exercise(async ctx=>{
    const {session,dialog,click,button,field,data}=ctx
    const {workspace,history}=await session()
    const folder=join(data,'workspace','runs')
    const files=await readdir(folder)
    const task=workspace.tasks.find(t=>t.id===workspace.current)
    const calls=join(data,'calls')
    const log=async()=> (await readFile(calls,'utf8')).trim().split('\n')
    const marker=join(data,'fixed')
    await writeFile(join(data,'trial.cjs'),[
      "const fs=require('node:fs')",
      "const [name,phase,n,size]=process.argv.slice(2)",
      "fs.appendFileSync('calls',[name,phase,n,size,process.env.VALUE].join('|')+'\\n')",
      "if (size==='wait') setTimeout(()=>{},30000)",
      "process.stdout.write(name==='Candidate' && !fs.existsSync('fixed') ? 'different' : size)"
    ].join('\n'))
    await writeFile(join(data,'validate.cjs'),"require('node:fs').appendFileSync('calls',process.argv.slice(2).join('|')+'\\n')")
    const rule={...task.checks[0],kind:'same',source:'result'}
    task.cwd=data
    task.preview=false
    task.checks=[rule,{...rule,kind:'custom',value:'{{node}}',args:['validate.cjs','check','{{phase}}','{{iteration}}','{{size}}']}]
    task.variables=[{key:'size',cycle:true,value:'red\nblue sky\nwait'}]
    Object.assign(task.options,{iterations:10000,warmups:2,order:'grouped',keep:'all',timeoutMs:60000})
    task.processes=['Reference','Unrelated','Candidate','Off'].map((name,i)=>({
      ...task.processes[i],name,selected:i<3,command:'{{node}}',output:'stdout',
      args:['trial.cjs','{{process}}','{{phase}}','{{iteration}}','{{size}}'],
      env:[{key:'VALUE',value:'{{phase}}-{{iteration}}'},{key:'SECRET',value:'hidden-environment-text'}]
    }))
    const save=async()=>{
      await ctx.page.evaluate(value=>window.benchline.save(value),workspace)
      await ctx.launch()
    }
    await save()
    const before=await session()
    for (const bad of [null,{},true,{iteration:0,warmup:false},{iteration:3,warmup:true},
      {iteration:10001,warmup:false},{iteration:1,warmup:'0'},{iteration:'2',warmup:false},{iteration:1.5,warmup:false}]) {
      await assert.rejects(ctx.page.evaluate(([task,step])=>window.benchline.runOnce(task,()=>{},step),[task,bad]),/within the task plan/)
    }
    async function narrow() {
      await ctx.app.evaluate(({BrowserWindow})=>{
        const win=BrowserWindow.getAllWindows()[0]
        win.setMinimumSize(720,540)
        win.setContentSize(720,540)
      })
      await ctx.page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    }
    await narrow()
    const fits=async()=>assert.ok(await dialog().evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight &&
      [el,...el.querySelectorAll('.modal-body,.modal-actions,.trial-step,.review-finder')].every(p=>p.scrollWidth<=p.clientWidth+1)))
    const review=async()=>{
      await click('Run options')
      await ctx.page.getByRole('menuitem',{name:'Run one iteration',exact:true}).click()
      await field('Trial number').waitFor()
    }
    await review()
    for (const value of ['','0','-1','1.5','10001']) {
      await field('Trial number').fill(value)
      assert.ok(await button('Run iteration',dialog()).isDisabled())
      assert.equal(await dialog().locator('.review-program').count(),0)
    }
    await click('Last iteration',dialog())
    assert.match(await dialog().innerText(),/measure 10000 red/)
    await field('Trial phase').selectOption('warmup')
    assert.equal(await field('Trial number').inputValue(),'1')
    await click('Next trial number',dialog())
    assert.match(await dialog().innerText(),/Candidate warmup 2 "blue sky"/)
    assert.match(await dialog().innerText(),/check warmup 2 "blue sky"/)
    assert.doesNotMatch(await dialog().innerText(),/hidden-environment-text|measure 1 |Off measure/)
    await field('Trial number').press('Enter')
    await field('Trial number').press('Control+Enter')
    await fits()
    await click('Cancel',dialog())
    assert.equal(existsSync(calls),false,'Invalid calls, review and cancellation must never execute anything')
    await ctx.page.keyboard.press('Control+k')
    await field('Search tasks').fill('run one iteration')
    await field('Search tasks').press('Enter')
    await field('Trial phase').selectOption('warmup')
    await click('Last warmup',dialog())
    assert.equal(existsSync(calls),false)
    await click('Run warmup',dialog())
    await button('Back to task',dialog()).waitFor()
    const expected=name=>[name+'|warmup|2|blue sky|warmup-2','check|warmup|2|blue sky']
    const original=['Reference','Unrelated','Candidate'].flatMap(expected)
    assert.deepEqual(await log(),original)
    assert.match(await dialog().innerText(),/2 passed · 1 failed/)
    assert.match(await dialog().innerText(),/Warmup 2 only/)
    await click('Review retry',dialog())
    await dialog().getByText(/provide fresh output/).waitFor()
    assert.match(await dialog().innerText(),/Candidate warmup 2 "blue sky"/)
    assert.doesNotMatch(await dialog().innerText(),/Unrelated|No warmups|Iteration 1/)
    await writeFile(marker,'fixed')
    await click('Run retry',dialog())
    await button('Back to task',dialog()).waitFor()
    assert.match(await dialog().innerText(),/1 now passing/)
    const retried=[...original,...expected('Reference'),...expected('Candidate')]
    assert.deepEqual(await log(),retried)
    await click('Run selection again',dialog())
    await button('Back to task',dialog()).waitFor()
    assert.deepEqual(await log(),[...retried,...original])
    await click('Back to task',dialog())
    await review()
    await field('Trial number').fill('5')
    await click('Run iteration',dialog())
    await button('Back to task',dialog()).waitFor()
    assert.deepEqual((await log()).slice(-2),['Candidate|measure|5|blue sky|measure-5','check|measure|5|blue sky'])
    await click('Back to task',dialog())
    await review()
    await field('Trial number').fill('3')
    await click('Run iteration',dialog())
    await button('Stop',dialog()).waitFor()
    await ctx.page.keyboard.press('Escape')
    await dialog().waitFor({state:'hidden'})
    assert.deepEqual((await session()).workspace,before.workspace)
    assert.deepEqual((await session()).history,history)
    assert.deepEqual(await readdir(folder),files)

    // Reproduce a recorded round even after the task's inputs and selection have changed.
    Object.assign(task.options,{iterations:1,warmups:2})
    await save()
    const recorded=await ctx.execute(task,'Saved inputs')
    assert.equal(recorded.failed,0)
    task.variables[0].value='new value'
    task.processes[0].selected=false
    task.processes[2].args=['-e',"throw Error('Wrong configuration')"]
    await save()
    const previous=await session()
    const saved=()=>ctx.page.evaluate(id=>window.benchline.getRun(id),recorded.id)
    const snapshot=await saved()
    const baseline=await log()
    await narrow()
    await click('Inspect Candidate')
    await field('Filter samples').selectOption('warmup')
    await click('Next sample',dialog())
    await fits()
    assert.ok(await dialog().locator('.process-preview').evaluate(el=>
      el.querySelector('code').clientWidth>el.clientWidth*.8 && /Standard output/.test(el.innerText)),
      'At the minimum width the command gets a full row and the result source is still visible')
    await click('Review sample run',dialog())
    await button('Run sample',dialog()).waitFor()
    const text=await dialog().innerText()
    assert.match(text,/saved configuration/)
    assert.match(text,/Warmup 2 only/)
    assert.match(text,/Reference warmup 2 "blue sky"/)
    assert.match(text,/Candidate warmup 2 "blue sky"/)
    assert.match(text,/Output previews off/)
    assert.doesNotMatch(text,/Unrelated|Wrong configuration|new value|hidden-environment-text/)
    await fits()
    await ctx.page.keyboard.press('Escape')
    await button('Review sample run',dialog()).waitFor()
    assert.deepEqual(await log(),baseline)
    await click('Review sample run',dialog())
    await click('Run sample',dialog())
    await button('Back to sample',dialog()).waitFor()
    assert.deepEqual(await log(),[...baseline,...expected('Reference'),...expected('Candidate')])
    assert.match(await dialog().innerText(),/2 passed · 0 failed/)
    await click('Back to sample',dialog())
    assert.ok(await button('Review sample run',dialog()).evaluate(el=>el===document.activeElement))
    assert.equal(await field('Selected sample').inputValue(),'1')
    await click('Done',dialog())
    assert.deepEqual(await saved(),snapshot)
    assert.deepEqual((await session()).workspace,previous.workspace)
    assert.deepEqual((await session()).history,previous.history)
    console.log('Reviewed and reran one iteration, a warmup and an exact saved sample with its reference, without changing history')
  },{isolatedReleases:true})
}
