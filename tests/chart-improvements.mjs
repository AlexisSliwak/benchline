import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const load = createRequire(import.meta.url)
const { Storage } = load('../dist/desktop/storage.js')
const { makeRun } = load('../dist/desktop/runner.js')
const { validateReport } = load('../dist/desktop/reports.js')
const { machineInfo } = load('../dist/desktop/examples.js')
const { newTask, newProcess, pushSample } = load('../dist/shared/model.js')

function recorded() {
  const task = newTask('Chart navigation')
  task.options = { ...task.options, iterations:20, warmups:1 }
  task.processes = Array.from({length:16}, (_,index)=>({
    ...newProcess(index), name:'Candidate '+(index+1), command:'{{node}}'
  }))
  task.measurements = [{id:'score',name:'Score',unit:'pts',format:'number',source:'stdout',selector:'',min:'',max:''}]
  const run = makeRun(task,machineInfo(false,'test'))
  for (let i=0; i<=run.iterations; i++) for (const [index,spec] of task.processes.entries()) {
    const n=index+1
    const failed=i===0 ? n===2 : (i===3 && (n===2 || n===16)) || (i===12 && n===1)
    const value=i===0 ? 5000 : failed ? 1000 : n===16 && i===11 ? 100 : n===15 && i===15 ? 1 : n+10
    pushSample(run,{
      processId:spec.id, iteration:i||1, warmup:!i, startedAt:run.startedAt+i, wallMs:failed && n===16 ? null : value,
      rss:1048576, userMs:1, systemMs:1, faults:0, switches:0, code:failed ? 1 : 0, signal:null, stdout:null, stderr:null,
      file:null, resultBytes:0, errors:failed ? ['Failed reading'] : [], artifact:false,
      reported:n===1 || (failed && n===16) ? {} : {score:-value}
    })
  }
  run.endedAt=run.startedAt+100
  run.state='completed'
  validateReport(run)
  return run
}

export function verifyChartImprovements() {
  return exercise(async ctx=>{
    const {close,data,launch,button,click,field,dialog,session}=ctx
    await close()
    const store=new Storage(join(data,'workspace'))
    const workspace=await store.workspace()
    const run=recorded()
    workspace.tasks.unshift(run.task)
    workspace.current=run.task.id
    await store.save(workspace)
    await store.create(run)
    const page=await launch()
    const plot=page.locator('.line-plot')
    const tip=page.locator('.chart-tooltip')
    const series=plot.locator('.series')
    await series.nth(15).waitFor({state:'attached'})
    const before=await session()
    const focused=locator=>locator.evaluate(el=>el===document.activeElement)
    const point=async(iteration,name)=>{
      // A jump applies its request, then moves the cursor on the rendered plot.
      await tip.getByText('Iteration '+iteration,{exact:true}).waitFor()
      await tip.locator('[aria-current=true]').getByText(name,{exact:true}).waitFor()
      assert.equal(await tip.locator('strong').textContent(),'Iteration '+iteration)
      assert.equal(await tip.locator('[aria-current=true] .ellipsis').textContent(),name)
      assert.ok(await focused(plot))
    }
    await plot.press('Home')
    await plot.press('ArrowDown')
    await plot.press('Enter')
    await dialog().waitFor()
    assert.equal(await dialog().locator('h2 span[title]').textContent(),'Candidate 2')
    await click('Done',dialog())
    await plot.press('Escape')
    await plot.press('f')
    await tip.waitFor()
    assert.equal(await tip.count(),1,'F should find a failure even when its row is outside the tooltip')
    await point(3,'Candidate 2')
    const failures=page.getByRole('group',{name:'3 failures in view'})
    assert.ok(await failures.isVisible(),'Warmup failures must stay out of the chart count')
    await plot.press('f')
    await point(3,'Candidate 16')
    await plot.press('PageDown')
    await point(3,'Candidate 16')
    assert.equal(await tip.locator('[aria-current=true] b').textContent(),'Error','A failure without a timing remains reachable')
    await plot.press('Enter')
    await dialog().getByText('Failed reading',{exact:true}).waitFor()
    assert.equal(await dialog().locator('h2 span[title]').textContent(),'Candidate 16')
    assert.match(await dialog().getByRole('slider').getAttribute('aria-valuetext'),/^Iteration 3 · Failed/)
    await click('Done',dialog())
    await plot.press('f')
    await point(12,'Candidate 1')
    await click('Next chart failure')
    await point(3,'Candidate 2')
    await click('Previous chart failure')
    await point(12,'Candidate 1')
    await plot.press('Shift+f')
    await point(3,'Candidate 16')

    await plot.press('h')
    await point(11,'Candidate 16')
    await plot.press('l')
    await point(15,'Candidate 15')
    const range=button('Go to iteration or range')
    await plot.press('=')
    assert.equal(await range.innerText(),'10–19')
    await point(15,'Candidate 15')
    await plot.press('Shift+ArrowLeft')
    assert.equal(await range.innerText(),'1–10')
    await point(6,'Candidate 15')
    await plot.press('h')
    await point(1,'Candidate 16')
    await plot.press('Shift+ArrowRight')
    assert.equal(await range.innerText(),'11–20')
    await plot.press('f')
    await point(12,'Candidate 1')
    assert.ok(await page.getByRole('group',{name:'1 failure in view'}).isVisible())
    await plot.press('-')
    await point(12,'Candidate 1')
    assert.ok(await failures.isVisible())

    // Search changes the list only. Visibility changes are local to this chart.
    await plot.press('e')
    const input=field('Find a chart process')
    assert.ok(await focused(input))
    await input.fill('  no match  ')
    const matches=button('Show only matches')
    assert.ok(await matches.isDisabled())
    await input.press('Enter')
    assert.equal(await series.count(),16)
    await input.fill('CANDIDATE 1')
    const rows=dialog().locator('tbody tr')
    assert.equal(await rows.count(),8)
    await click('With failures',dialog())
    assert.equal(await rows.count(),2)
    await matches.click()
    assert.equal(await series.count(),2)
    await click('Done',dialog())
    await plot.press('Home')
    await plot.press('ArrowDown')
    await point(1,'Candidate 16')
    await plot.press('Enter')
    await dialog().getByRole('slider').waitFor()
    assert.equal(await dialog().locator('h2 span[title]').textContent(),'Candidate 16','Keyboard selection must work with no scrolling')
    await click('Done',dialog())
    await plot.press('l')
    await point(1,'Candidate 1')
    await plot.press('f')
    await point(3,'Candidate 16')
    await plot.press('f')
    await point(12,'Candidate 1')
    await click('Explore chart')
    await click('Show only Candidate 15')
    assert.equal(await series.count(),1)
    assert.ok(await dialog().getByRole('checkbox',{name:'Show Candidate 15 on chart'}).isDisabled())
    await dialog().getByRole('checkbox',{name:'Show Candidate 2 on chart'}).click()
    assert.equal(await series.count(),2)
    await dialog().getByRole('button',{name:/First failure for Candidate 16 · Iteration 3/}).click()
    await point(3,'Candidate 16')
    assert.equal(await series.count(),3,'Jumping to a hidden process must reveal it')
    await click('Show all chart processes')
    await click('More metrics')
    await page.getByRole('menuitem',{name:'Score'}).click()
    // Candidate 1 has no reading. Candidate 16 failed at the same iteration without a value.
    const marker=series.last().locator('path[marker-start$="-error)"]')
    const [x,y]=await marker.evaluate(el=>el.getAttribute('d').split('M')[1].split(',').map(Number))
    await plot.click({position:{x,y}})
    await dialog().getByRole('slider').waitFor()
    assert.equal(await dialog().locator('h2 span[title]').textContent(),'Candidate 16','An invisible missing reading must not intercept a failed point')
    assert.match(await dialog().getByRole('slider').getAttribute('aria-valuetext'),/^Iteration 3 · Failed/)
    await click('Done',dialog())
    await plot.press('l')
    await point(11,'Candidate 16')
    await plot.press('h')
    await point(15,'Candidate 15')
    await click('Expand chart')
    await click('Explore chart')
    assert.equal(await rows.first().locator('td').last().innerText(),'—','Missing metric data has no maximum')
    const names=()=>rows.locator('span[title]').allTextContents()
    await click('Lowest',dialog())
    assert.equal((await names())[0],'Candidate 16')
    assert.equal((await names()).at(-1),'Candidate 1','Unavailable values stay last')
    await click('Lowest',dialog())
    assert.equal((await names())[0],'Candidate 2')
    assert.equal((await names()).at(-1),'Candidate 1')
    await click('Lowest',dialog())
    assert.deepEqual(await names(),run.task.processes.map(spec=>spec.name))
    await click('Highest',dialog())
    assert.equal((await names())[0],'Candidate 15')
    await click('Failures',dialog())
    assert.deepEqual((await names()).slice(0,3),['Candidate 1','Candidate 2','Candidate 16'])
    await dialog().getByRole('button',{name:/Lowest for Candidate 16 · -100.00 pts · Iteration 11/}).click()
    await point(11,'Candidate 16')
    assert.equal(await page.getByRole('dialog').count(),1,'Jumping keeps the expanded chart open')
    await plot.press('Escape')
    await click('Close full screen')

    await ctx.app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    await click('Explore chart')
    assert.ok(await dialog().evaluate(el=>[el,...el.querySelectorAll('.modal-body,.chart-filters,.chart-readings')].every(item=>item.scrollWidth<=item.clientWidth)))
    await input.fill('Candidate 16')
    await input.press('Enter')
    await click('Done',dialog())
    await plot.press('Home')
    await plot.press('=')
    assert.equal(await range.innerText(),'1–10')
    await ctx.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(860,660))
    await page.waitForFunction(()=>innerWidth===860)
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    const isolated=page.locator('.legend [aria-pressed=true]')
    assert.ok(await isolated.evaluate(el=>{
      const box=el.getBoundingClientRect(), list=el.closest('.legend').getBoundingClientRect()
      return box.top>=list.top && box.bottom<=list.bottom
    }),'The chosen process must remain visible when range controls reflow the legend')
    assert.ok(await page.locator('.chart-panel').evaluate(el=>[el,...el.querySelectorAll('.chart-heading,.chart-legend,.legend')].every(item=>item.scrollWidth<=item.clientWidth)))
    await click('Show averages')
    await page.locator('.bars button').first().press('e')
    assert.ok(await focused(input))
    await dialog().getByRole('button',{name:/Lowest for Candidate 16 · -100.00 pts · Iteration 11/}).click()
    await point(11,'Candidate 16')
    assert.equal(await button('Show iterations').getAttribute('aria-pressed'),'true')
    await click('Show all chart processes')
    const after=await session()
    assert.deepEqual(after.workspace,before.workspace)
    assert.deepEqual(after.history,before.history)
    // Live reports arrive while the reader types. Preserve the query and ignore the warmup error.
    const warmup=run.samples.find(s=>s.warmup && s.errors.length)
    const missing=run.samples.find(s=>!s.warmup && s.processId===run.task.processes[0].id)
    const newest=run.samples.find(s=>s.iteration===3 && s.processId===run.task.processes[15].id)
    const live={...run,id:'chart-live',state:'running',endedAt:null,samples:[warmup,missing],completed:2,failed:1}
    const send=event=>ctx.app.evaluate(({BrowserWindow},event)=>BrowserWindow.getAllWindows()[0].webContents.send('progress',event),event)
    await send({type:'start',run:live})
    await plot.locator('.empty-plot').waitFor()
    await ctx.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(720,540))
    await page.waitForFunction(()=>innerWidth===720)
    await click('Collapse sidebar')
    await send({type:'pause',id:live.id,pause:{phase:'paused',since:Date.now()}})
    await page.locator('.live-pill').filter({hasText:'Paused'}).waitFor()
    assert.ok(await button('Expand chart').evaluate(el=>el.getBoundingClientRect().right<=el.closest('.chart-panel').getBoundingClientRect().right),
      'The paused status, custom metric and chart controls must fit together')
    await send({type:'pause',id:live.id,pause:null})
    assert.equal(await button('Next chart failure').count(),0,'Warmup errors have no chart marker')
    await click('Explore chart')
    await input.fill('16')
    await click('With failures',dialog())
    await dialog().getByText('No matching processes.').waitFor()
    await input.focus()
    await send({type:'sample',id:live.id,sample:newest})
    await dialog().getByRole('button',{name:/First failure for Candidate 16/}).waitFor()
    assert.ok(await focused(input))
    assert.equal(await input.inputValue(),'16')
    await click('Done',dialog())
    await plot.press('f')
    await point(3,'Candidate 16')
    await plot.press('h')
    await point(3,'Candidate 16')
    assert.deepEqual((await session()).history,before.history)
    console.log('Chart process search, measured failures, extrema, keyboard selection, zoom and live updates passed')
  },{isolatedReleases:true})
}

export function verifyRecoveredReadings() {
  return exercise(async ctx=>{
    const {close,data,launch,click,button,dialog,field}=ctx
    await close()
    const store=new Storage(join(data,'workspace'))
    const workspace=await store.workspace()
    const run=recorded()
    const sample=run.samples.find(s=>!s.warmup && s.iteration===1)
    run.state='interrupted'
    run.label=null
    run.samples=[
      {...sample,errors:['First recovered error']},
      {...sample,errors:['Another recovered error']},
      {...sample,wallMs:800},
      {...sample,iteration:2,wallMs:6},
      {...sample,iteration:3,wallMs:1},
      {...sample,iteration:3,wallMs:2}
    ]
    run.completed=run.samples.length
    run.failed=2
    workspace.tasks.unshift(run.task)
    workspace.current=run.task.id
    await store.save(workspace)
    await store.create(run)
    const page=await launch()
    const plot=page.locator('.line-plot')
    await plot.waitFor()
    assert.equal(await page.getByRole('group',{name:'2 failures in view'}).count(),1,
      'A later duplicate must not hide recovered failures')
    await click('Explore chart')
    await dialog().getByRole('button',{name:/First failure for Candidate 1 · Iteration 1 · 2 failures/}).click()
    const tip=page.locator('.chart-tooltip [aria-current=true] b')
    assert.equal(await tip.innerText(),'Error 1/2')
    await plot.press('f')
    // Both errors have the same process and iteration. Wait for the exact sample.
    await tip.filter({hasText:'Error 2/2'}).waitFor()
    assert.equal(await tip.innerText(),'Error 2/2')
    await plot.press('Enter')
    await dialog().getByText('Another recovered error',{exact:true}).waitFor()
    await click('Done',dialog())
    for (const key of ['l','h']) {
      await plot.press(key)
      await page.locator('.chart-tooltip strong').filter({hasText:'Iteration 2'}).waitFor()
      assert.equal(await page.locator('.chart-tooltip strong').innerText(),'Iteration 2','Exclude ambiguous readings')
    }
    await click('Run options')
    await page.getByRole('menuitem',{name:'Review run plan'}).click()
    await field('Run label').waitFor()
    assert.equal(await button('Recent run labels').count(),0,'Skip unavailable labels')
    await click('Cancel',dialog())
    console.log('Recovered duplicate readings retain each failed sample and ambiguous timings stay out of chart extrema')
  },{isolatedReleases:true})
}
