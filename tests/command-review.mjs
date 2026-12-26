import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'
import { verifySavedConfiguration } from './saved-configuration.mjs'

export function verifyCommandReview() {
  return exercise(async ({app,page,click,button,dialog,pick,session,data}) => {
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(980,660))
    const before = await session()
    // Installed-app tests can run in a fresh checkout without a local build.
    const example = before.workspace.tasks.find(task=>task.id===before.workspace.current)
    const recording = before.history.find(run=>run.taskId===example.id)
    const original = await page.evaluate(id=>window.benchline.getRun(id),recording.id)
    const file = join(data,'review.json')
    const marker = join(data,'started')
    const args = name => ['-e',`require('fs').appendFileSync(process.argv[1], '${name}')`,marker]
    const validator = (value,args) => ({kind:'custom',source:'result',value,args,extra:''})
    const load = async task => {
      await writeFile(file,JSON.stringify({format:'benchline.task',version:1,task}))
      await page.locator('.new-task').click()
      await click('Import JSON')
      await dialog().getByText('Review imported task').waitFor()
    }
    await pick(file)
    const review = dialog()
    const task = {...example,name:'Encoder comparison',checks:[]}
    task.options = {...task.options,iterations:3,warmups:1}
    task.cwd = 'image tools'
    task.input = {type:'file',value:'samples/banner.png'}
    const cycle = (key,value) => ({key,value,cycle:true})
    task.variables = [cycle('size','200\n400'),cycle('checker','verify-image\nverify-large')]
    task.processes = Array.from({length:100},(_,i)=>({
      ...example.processes[0],id:'encoder-'+i,name:'Encoder '+(i+1),command:'./encode-'+(i+1),args:['--size={{size}}'],
      cwd:'bin',output:'file',file:'results/{{iteration}}.webp',
      checks:i===99 ? [validator('{{checker}}',['{{result}}'])] : []
    }))
    await load(task)
    const first = await review.innerText()
    assert.match(first,/400 executions/)
    assert.match(first,/--size=200/)
    for (const text of ['image tools','samples/banner.png','bin','results/1.webp','Encoder 100','{{result}}'])
      assert.ok(first.includes(text),text)
    for (const command of ['./encode-1','verify-image']) {
      const program = review.getByText(command,{exact:true})
      assert.ok(await program.evaluate(el=>{
        const rect = el.getBoundingClientRect()
        return ['.modal-body','section'].every(selector=>{
          const box = el.closest(selector).getBoundingClientRect()
          return rect.top>=box.top && rect.bottom<=box.bottom
        })
      }),command+' must be visible before scrolling')
    }
    assert.match(first,/Executable can change/)
    await review.getByText(/Executable can change/).press('Enter')
    await review.getByText(/verify-large/).waitFor()
    const changing = review.getByText('Changing values in arguments and paths',{exact:true})
    await changing.press('Space')
    await review.getByText('200 → 400',{exact:true}).waitFor()
    assert.equal(await review.getByText('iteration',{exact:true}).count(),1)
    await page.keyboard.press('Escape')
    await review.waitFor({state:'hidden'})
    assert.deepEqual((await session()).workspace,before.workspace)
    assert.ok(await page.locator('.new-task').evaluate(el=>el===document.activeElement))

    const python = {...task.processes[0],command:'python',args:['{{script}}','--{{phase}}','\\{{escaped}}'],cwd:'{{folder}}',
      env:[{key:'PROFILE',value:'private-{{secret}}'}],checks:[validator('check',['--mode={{mode}}'])]}
    const disabled = {...task.processes[1],selected:false,args:['{{other}}','x'.repeat(241),'{{tail}}']}
    const source = 'source'.repeat(32)
    await load({...task,processes:[python,disabled],checks:[validator('python',['{{checker}}','{{result}}'])],
      input:{type:'file',value:'samples/{{'+source+'}}'},variables:[cycle('script','welcome.py\nlater.py'),
        cycle('checker','test-a.py\ntest-b.py'),cycle('folder','input-a\ninput-b'),cycle('mode','quick\nthorough'),
        cycle('escaped','one\ntwo'),cycle('other','unused-a\nunused-b'),cycle('tail','end-a\nend-b'),
        cycle(source,'first.png\nlast.png'),cycle('secret','hidden-a\nhidden-b')]})
    const preview = await review.textContent()
    assert.match(preview,/python welcome\.py --measure/)
    assert.match(preview,/python test-a\.py \{\{result\}\}/)
    assert.doesNotMatch(preview,/later\.py|test-b\.py|input-b|thorough|last\.png|hidden-|private-/)
    await changing.press('Enter')
    await review.getByText(/later\.py/).waitFor()
    const details = await review.innerText()
    for (const value of ['test-b.py','input-b','thorough','last.png','warmup, measure'])
      assert.ok(details.includes(value),value+' should be reviewable without opening JSON')
    assert.equal(details.includes('one → two'),before.platform==='win32')
    assert.doesNotMatch(details,/unused-|end-b/)
    assert.ok(await review.locator('.modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth))
    await review.getByText('1 process not selected').press('Enter')
    await changing.nth(1).press('Enter')
    await review.getByText(/unused-b/).waitFor()
    await review.getByText(/Full command/).press('Enter')
    await review.getByText(/end-b/).waitFor()
    assert.doesNotMatch(await review.textContent(),/hidden-|private-/)
    await click('Cancel',review)

    const long = 'folder/'.repeat(180)+'final argument'
    const candidate = {...example.processes[0],name:'Candidate',command:'{{node}}',args:args('P'),
      env:[{key:'COLOR_PROFILE',value:'private-value'}],checks:[validator('{{node}}',args('V'))]}
    const skipped = {...example.processes[1],name:'Skipped',selected:false,command:'unused\u202etxt.exe',args:[long,''],
      checks:[validator('unused-check',['{{stdout}}'])]}
    const saved = {...example,name:'Local test',variables:[],overrides:[],options:{...task.options,iterations:1,warmups:0},
      checks:[validator('{{node}}',args('T'))],processes:[candidate,skipped]}
    await load({...saved,processes:[skipped]})
    assert.match(await review.innerText(),/0 executions/)
    assert.match(await review.innerText(),/None will run until you select a process/)
    await click('Cancel',review)
    await load(saved)
    assert.match(await review.innerText(),/COLOR_PROFILE/)
    assert.doesNotMatch(await review.textContent(),/private-value/)
    assert.doesNotMatch(await review.innerText(),/unused-check/)
    const inactive = review.locator('details').filter({hasText:'1 process not selected'})
    await inactive.locator('summary').press('Enter')
    await inactive.getByText('unused-check',{exact:true}).waitFor()
    await inactive.getByText(/Full command/).press('Space')
    await inactive.getByText('Arg 2',{exact:true}).waitFor()
    assert.deepEqual(await inactive.locator('dd code').allTextContents(),['unused\\u202etxt.exe','"'+long+'"','""'])
    assert.ok(await review.locator('.modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth))
    const raw = review.locator('details').filter({hasText:'Full configuration as JSON'})
    await raw.locator('summary').press('Enter')
    const copy = JSON.parse(await raw.locator('pre').innerText())
    assert.notEqual(copy.id,saved.id)
    assert.deepEqual(copy.overrides,['iterations','warmups','units'],'Keep the full imported plan, including 600,000 work units')
    assert.notEqual(copy.processes[0].id,candidate.id)
    assert.equal(copy.processes[1].command,skipped.command)
    assert.equal(copy.processes[0].env[0].value,'private-value')
    await raw.locator('summary').press('Enter')
    await raw.locator('pre').waitFor({state:'detached'})
    await click('Import task',review)
    await page.getByRole('heading',{name:copy.name,exact:true}).waitFor()
    const imported = await session()
    assert.deepEqual(imported.workspace.tasks.at(-1),copy)
    assert.deepEqual(imported.history,before.history)
    assert.equal(existsSync(marker),false)

    // A report can share a task ID with a very different local configuration.
    const openReport = async task => {
      const report = {...original,task,taskId:task.id,name:task.name,example:false,state:'stopped',
        processes:1,iterations:1,total:1,completed:0,failed:0,samples:[]}
      await writeFile(file,JSON.stringify(report))
      await click('Settings')
      await click('Data & backups',review)
      await click('Import run report')
      await click('Add to history',review)
      await click('Run again')
    }
    await openReport(saved)
    const text = await review.innerText()
    assert.match(text,/current task stays unchanged/)
    assert.match(text,/1 execution\b/)
    assert.match(text,/All selected processes/)
    assert.match(text,/Candidate only/)
    assert.ok(text.includes(before.bundledPaths.node))
    assert.doesNotMatch(text,/private-value|unused-check|sort\.cjs/)
    await page.keyboard.press('Control+Enter')
    await click('Cancel',review)
    assert.ok(await button('Run again').evaluate(el=>el===document.activeElement))
    const canceled = await session()
    assert.equal(canceled.live,null)
    assert.equal(canceled.history.length,before.history.length+1)
    assert.equal(existsSync(marker),false)
    await page.keyboard.press('Control+Enter')
    await button('Run again',review).press('Enter')
    await page.getByText('Benchmark complete · Saved to history').waitFor()
    const after = await session()
    assert.equal(after.live,null)
    assert.equal(after.history.length,canceled.history.length+1)
    assert.equal(after.history[0].state,'completed')
    assert.equal(await readFile(marker,'utf8'),'PTV')
    assert.deepEqual(after.workspace.tasks,imported.workspace.tasks)
    const run = await page.evaluate(id=>window.benchline.getRun(id),after.history[0].id)
    assert.deepEqual(run.task,saved)
    assert.equal(run.failed,0)
    await openReport({...saved,id:'missing-task'})
    assert.match(await review.innerText(),/adds the saved task to your workspace/)
    await page.keyboard.press('Escape')
    assert.deepEqual((await session()).workspace.tasks,imported.workspace.tasks)
    assert.equal(await readFile(marker,'utf8'),'PTV')
    await verifySavedConfiguration({app,page,click,dialog,session,file,original})
    assert.equal(await readFile(marker,'utf8'),'PTV')
    const log = await page.evaluate(()=>window.benchline.diagnostics())
    assert.doesNotMatch(JSON.stringify(log),/COLOR_PROFILE|private-value|appendFileSync|verify-image/)

    const restored={...saved,id:'restored-defaults',checks:[],processes:[{
      ...candidate,env:[],args:['-e','console.log(1)'],checks:[]
    }]}
    await openReport(restored)
    await click('Run again',review)
    await page.getByText('Benchmark complete · Saved to history').waitFor()
    await click('Settings')
    await page.getByRole('switch',{name:'Compact layout'}).click()
    await click('Save changes',review)
    await review.waitFor({state:'hidden'})
    const tasks=(await session()).workspace.tasks
    for (const id of [copy.id,restored.id]) {
      const local=tasks.find(t=>t.id===id)
      assert.deepEqual(local.overrides,copy.overrides)
      assert.deepEqual(local.options,saved.options,'Changing appearance must not alter the reviewed plan')
    }
    assert.equal(await readFile(marker,'utf8'),'PTV')
    console.log('Reviewed task and report commands, validators, privacy, keyboard cancellation and explicit rerun')
  },{isolatedReleases:true})
}
