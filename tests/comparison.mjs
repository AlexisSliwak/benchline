import assert from 'node:assert/strict'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export async function verifyComparison() {
  await verifyCompleteness()
  await verifyStatistics()
}
function verifyCompleteness() {
  return exercise(async ({app,page,button,click,data,execute,pick,session}) => {
    const task = (await session()).workspace.tasks[0]
    task.checks = []
    task.options = {...task.options,iterations:3,warmups:1}
    task.processes = task.processes.slice(0,2).map((p,i) => ({
      ...p, name:i ? 'Complete' : 'Partial', command:'{{node}}',
      args:['-e',i ? 'process.exit(0)' : 'process.exit(+process.argv[1] > 1 ? 1 : 0)','{{iteration}}'],
      exitCodes:[0,1]
    }))
    const a = await execute(task,'Baseline')
    task.processes[0].exitCodes = [0]
    const b = await execute(task,'Comparison')
    assert.equal(a.failed,0)
    assert.equal(b.failed,2)
    await page.locator('.toast.error',{hasText:'2 failed executions'})
      .getByRole('button',{name:'Dismiss message'}).click()
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(980,660))
    await page.waitForFunction(() => innerWidth === 980 && innerHeight === 660)
    await click('Compare runs',page.locator('aside'))
    const partial = page.locator('.compare-row').filter({hasText:'Partial'})
    const complete = page.locator('.compare-row').filter({hasText:'Complete'})
    await partial.waitFor()
    assert.equal(await partial.locator('td').nth(3).innerText(),'—')
    const checkPartial = async (side,counts) => {
      const values = await partial.locator('.number').allInnerTexts()
      assert.match(values[0],/ ms$/)
      assert.match(values[1],/ ms$/)
      assert.deepEqual(values.slice(2),['—','—'])
      assert.deepEqual(await partial.locator('small').allInnerTexts(),counts)
      assert.equal(await partial.locator('.compare-reason').innerText(),side + ' · 2 failed iterations')
      assert.equal(await partial.locator('.delta-axis,.good,.red').count(),0)
    }
    await checkPartial('B',['3/3 samples','1/3 samples'])
    assert.deepEqual(await complete.locator('small').allInnerTexts(),['3/3 samples','3/3 samples'])
    assert.match(await complete.locator('.delta').innerText(),/%/)
    assert.equal(await complete.locator('.delta-axis').count(),1)
    assert.ok(await page.locator('.comparison').evaluate(el => [el,...el.querySelectorAll('th,td,small,.compare-reason')]
      .every(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().bottom <= innerHeight)))
    await button('Swap runs').press('Enter')
    await partial.waitFor()
    assert.equal(await page.getByLabel('Run A',{exact:true}).inputValue(),b.id)
    assert.equal(await page.getByLabel('Run B',{exact:true}).inputValue(),a.id)
    await checkPartial('A',['1/3 samples','3/3 samples'])


    // Keep an open comparison usable while visiting its reports. Once we leave, reopen from disk.
    const configs = [a,b].map(run => join(data,'workspace','runs',run.id,'config.json'))
    for (const path of configs) await rename(path,path+'.away')
    for (const [side,label] of [['A','Comparison'],['B','Baseline']]) {
      await click('Open run ' + side)
      await page.locator('.report-strip').getByText(label,{exact:true}).waitFor()
      await click('Back to comparison')
      await page.locator('.compare-row,.run-pair .issue').first().waitFor()
      assert.equal(await page.locator('.run-pair .issue').count(),0,'Returning should keep both open reports')
      await checkPartial('A',['1/3 samples','3/3 samples'])
      assert.ok(await button('Open run ' + side).evaluate(el=>el===document.activeElement))
    }
    await click('Run history',page.locator('aside'))
    await click('Compare runs',page.locator('aside'))
    await page.locator('.run-pair .issue').nth(1).waitFor()
    assert.equal(await page.locator('.compare-row').count(),0,'An unrelated visit must read the files again')
    for (const path of configs) await rename(path+'.away',path)
    await click('Open run B')
    await page.locator('.report-strip').getByText('Baseline',{exact:true}).waitFor()
    assert.equal(await page.locator('.toast.error').count(),0,'A successful retry must not surface an old read error')
    await click('Back to comparison')
    await partial.waitFor()
    await checkPartial('A',['1/3 samples','3/3 samples'])

    // An imported interruption can have completed samples and no error message.
    const getRun = id => page.evaluate(id => window.benchline.getRun(id),id)
    const statuses = {Baseline:'Passed',Comparison:'2 errors'}
    const importRun = async (run,label,status,notice) => {
      const path = join(data,label + '.json')
      await writeFile(path,JSON.stringify({...run,label}))
      await pick(path)
      await click('Settings')
      await click('Data & backups')
      await click('Import run report')
      await click('Add to history')
      const strip = page.locator('.report-strip').filter({hasText:label})
      await strip.waitFor()
      assert.equal(await strip.locator('.status').innerText(),status)
      assert.deepEqual(await page.locator('.run-notice strong').allInnerTexts(),notice ? [notice] : [])
      assert.equal(await button('Inspect error').count(),run.failed ? 1 : 0)
      statuses[label] = status
    }
    const failed = await getRun(b.id)
    const compact = await page.evaluate(id=>window.benchline.getRun(id,'compact'),b.id)
    assert.equal(typeof compact.samples,'string')
    assert.deepEqual({...compact,samples:JSON.parse(compact.samples)},failed)
    await assert.rejects(page.evaluate(id=>window.benchline.getRun(id,'raw'),b.id),/This run could not be opened/)
    await assert.rejects(page.evaluate(()=>window.benchline.getRun('../bad','compact')),/This run could not be opened/)
    await importRun({...await getRun(a.id),state:'interrupted'},'Recovered','Interrupted')
    await importRun({...failed,state:'interrupted'},'Broken','Interrupted · 2 errors','Benchmark interrupted · 2 failed executions')
    await importRun({...failed,state:'interrupted',error:'Benchline closed'},'Crashed','Interrupted · 2 errors','Benchline closed')
    await importRun({...failed,state:'stopped'},'Halted','Stopped · 2 errors','Benchmark stopped · 2 failed executions')
    await importRun(failed,'Failed','2 errors','Completed · 2 failed executions')
    await click('Run history',page.locator('aside'))
    for (const [name,status] of Object.entries(statuses)) {
      const row = page.locator('.history-table tbody tr').filter({has:page.locator('small',{hasText:new RegExp('^' + name + '$')})})
      assert.equal(await row.locator('.status').innerText(),status)
    }
    // Simulate a smaller display even when the host enforces the normal 980×660 minimum.
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setMinimumSize(800,600))
    for (const size of [[1366,768],[1200,760],[800,600]]) {
      await app.evaluate(({BrowserWindow},size) => BrowserWindow.getAllWindows()[0].setContentSize(...size),size)
      await page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h,size)
      assert.ok(await page.locator('.history-table .status').evaluateAll(all => all.every(s =>
        s.getBoundingClientRect().right <= s.closest('td').getBoundingClientRect().right + .5)),'History statuses fit at ' + size.join('x'))
    }
    const recovered = (await session()).history.find(r => r.label === 'Recovered')
    await click('Compare runs',page.locator('aside'))
    await page.getByLabel('Run B',{exact:true}).selectOption(recovered.id)
    await page.getByLabel('Run A',{exact:true}).selectOption(b.id)
    await complete.locator('.compare-reason',{hasText:'B · Run interrupted'}).waitFor()
    assert.equal(await page.locator('.run-caption .status').last().innerText(),'Interrupted')
    assert.equal(await complete.locator('.compare-reason').innerText(),'B · Run interrupted')
    assert.equal(await page.locator('.compare-row .delta-axis,.compare-row .good,.compare-row .red').count(),0)
    console.log('Verified complete and partial processes side by side and after swapping runs')
  },{isolatedReleases:true})
}

// Recorded times and a reported metric where the mean, median and slow tail disagree.
export function verifyStatistics() {
  return exercise(async ctx => {
    const {click,field,data,execute,session,launch,close,capture} = ctx
    const quality = 'Perceptual quality of the encoded output'
    const task = (await session()).workspace.tasks[0]
    task.checks = []
    task.options = {...task.options,iterations:5,warmups:1}
    task.measurements = [{id:'quality',name:quality,unit:'pts',source:'stdout',format:'number',selector:'',min:'',max:''}]
    const process = task.processes[0]
    const record = async (label,scores,times) => {
      task.processes = ['Steady','No warmup'].map((name,i) => ({...process,id:'p'+i,name,selected:true,checks:[],command:'{{node}}',
        args:['-e',`console.log([${scores}][process.argv[1]-1])`,'{{iteration}}']}))
      const run = await execute(task,label)
      assert.equal(run.failed,0)
      // Times vary between machines. Record known ones, with a warmup that would shift every statistic.
      const path = join(data,'workspace','runs',run.id,'samples.ndjson')
      const samples = (await readFile(path,'utf8')).trim().split('\n').map(line => JSON.parse(line))
      for (const s of samples) s.wallMs = s.warmup ? 5000 : times[s.iteration - 1]
      const saved = samples.filter(s => label === 'Baseline' || s.processId !== 'p1' || !s.warmup)
      await writeFile(path,saved.map(s => JSON.stringify(s) + '\n').join(''))
      return run
    }
    const other = {...task,id:'other',name:'Second task',options:{...task.options,iterations:1,warmups:0},
      processes:[{...process,command:'{{node}}',args:['-e','console.log(1)'],checks:[]}]}
    for (const label of ['Earlier','Later']) await execute(other,label)
    const a = await record('Baseline',[0,50,0,0,0],[14,10,12,11,13])
    const b = await record('Optimized',[10,0,5,0,10],[9,62,8,11,10])
    const resize = async (width,height) => {
      await ctx.app.evaluate(({BrowserWindow},[w,h]) => {
        const window = BrowserWindow.getAllWindows()[0]
        window.setMinimumSize(Math.min(w,980),Math.min(h,660))
        window.setContentSize(w,h)
      },[width,height])
      await ctx.page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h,[width,height])
    }
    const row = name => ctx.page.locator('.compare-row').filter({hasText:name})
    const statistic = () => field('Statistic')
    const names = {mean:'Mean',median:'Median',p95:'95th percentile'}
    // The incomplete process shows the same readings, but never a change.
    const shows = async (id,numbers,look,reason = '',side = 'B') => {
      await ctx.page.getByRole('table',{name:'Performance change · ' + names[id],exact:true}).waitFor()
      assert.equal(await statistic().inputValue(),id)
      const complete = row('Steady'), partial = row('No warmup')
      assert.deepEqual(await complete.locator('.number').allInnerTexts(),numbers)
      assert.deepEqual(await complete.locator('.compare-reason').allInnerTexts(),reason ? [reason] : [])
      assert.equal(await complete.locator('.delta').getAttribute('class'),('delta ' + look))
      assert.deepEqual(await partial.locator('.number').allInnerTexts(),[...numbers.slice(0,2),'—','—'])
      assert.equal(await partial.locator('.compare-reason').innerText(),side + ' · Incomplete warmups')
      assert.equal(await partial.locator('.delta-axis,.good,.red').count(),0)
      assert.deepEqual(await ctx.page.locator('.compare-row small').allInnerTexts(),Array(4).fill('5/5 samples'))
      assert.match(await ctx.page.locator('.comparison .note').innerText(),new RegExp('^' + names[id] + 's use successful measured samples\\.'))
    }
    const mean = ['12.00 ms','20.00 ms','+8.00 ms','+66.7%']
    const median = ['12.00 ms','10.00 ms','-2.00 ms','-16.7%']
    const p95 = ['13.80 ms','51.80 ms','+38.00 ms','+275.4%']
    const pair = async (before,after) => {
      assert.equal(await field('Run A').inputValue(),before.id)
      assert.equal(await field('Run B').inputValue(),after.id)
    }
    await resize(980,660)
    await click('Compare runs',ctx.page.locator('aside'))
    await pair(a,b)
    assert.deepEqual(await statistic().locator('option').allInnerTexts(),Object.values(names))
    await shows('mean',mean,'red')
    await capture('comparison-mean')
    // Arrow keys change a closed picker at once, which must keep its focus.
    await statistic().focus()
    await ctx.page.keyboard.press('ArrowDown')
    await shows('median',median,'good')
    await capture('comparison-median')
    await ctx.page.keyboard.press('ArrowDown')
    await shows('p95',p95,'red')
    assert.ok(await statistic().evaluate(el => el === document.activeElement))
    await capture('comparison-p95')
    await click('More metrics')
    await ctx.page.getByRole('menuitem',{name:'Throughput',exact:true}).click()
    await ctx.page.locator('.comparison .note').filter({hasText:/Higher throughput means faster samples/}).waitFor()
    await resize(720,540)
    const split = await ctx.page.locator('.compare-row td:nth-child(2) .number').first().evaluate(el => {
      const number = el.innerText.split(' ')[0]
      const range = document.createRange()
      range.setStart(el.firstChild,0)
      range.setEnd(el.firstChild,number.length)
      return range.getClientRects().length > 1
    })
    assert.equal(split,false,'Keep the digits of a large throughput reading on one line')
    await resize(980,660)
    await click('Time')
    await shows('p95',p95,'red')
    assert.doesNotMatch(await ctx.page.locator('.comparison .note').innerText(),/Higher throughput/)

    await click('Swap runs')
    await pair(b,a)
    await shows('p95',['51.80 ms','13.80 ms','-38.00 ms','-73.4%'],'good','','A')
    await click('Swap runs')
    await click('More metrics')
    await ctx.page.getByRole('menuitem',{name:quality,exact:true}).click()
    // Higher is not always better for a custom metric, so it gets no direction hint.
    await shows('p95',['40.00 pts','10.00 pts','-30.00 pts','-75.0%'],'')
    await statistic().selectOption('mean')
    await shows('mean',['10.00 pts','5.00 pts','-5.00 pts','-50.0%'],'')
    await statistic().selectOption('median')
    const zero = ['0.00 pts','5.00 pts','+5.00 pts','—']
    await shows('median',zero,'','Zero baseline')

    await click('Open run B')
    await ctx.page.locator('.report-strip').getByText('Optimized',{exact:true}).waitFor()
    await launch()
    await click('Back to comparison')
    await pair(a,b)
    await shows('median',zero,'','Zero baseline')

    // The longest labels stay whole and reachable beside a long metric name.
    await statistic().selectOption('p95')
    for (const collapsed of [false,true]) {
      if (collapsed) await click('Collapse sidebar')
      for (const [w,h] of [[720,540],[860,660],[980,660],[1366,768]]) {
        await resize(w,h)
        const problems = await ctx.page.locator('.comparison-panel .panel-heading').evaluate(heading => {
          const box = el => el.getBoundingClientRect(), area = box(heading), main = document.querySelector('main')
          const items = [...heading.querySelectorAll('h2,select,button')], found = []
          const select = heading.querySelector('select'), style = getComputedStyle(select)
          const text = document.createElement('canvas').getContext('2d')
          text.font = style.font
          const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
          if (text.measureText(select.selectedOptions[0].text).width > room) found.push('cut statistic')
          for (const [i,el] of items.entries()) {
            const r = box(el), name = el.getAttribute('aria-label') || el.textContent
            if (r.left < area.left || r.right > area.right || r.top < area.top || r.bottom > area.bottom) found.push('outside: ' + name)
            for (const other of items.slice(i + 1).map(box))
              if (r.left < other.right && r.right > other.left && r.top < other.bottom && r.bottom > other.top) found.push('overlap: ' + name)
          }
          if (main.scrollWidth > main.clientWidth) found.push('main scrolls sideways')
          return found
        })
        assert.deepEqual(problems,[],w + '×' + h + (collapsed ? ' with the sidebar collapsed' : ''))
        if (w === 720) {
          await ctx.page.locator('.comparison-panel').scrollIntoViewIfNeeded()
          await capture('comparison-narrow' + (collapsed ? '-collapsed' : ''))
        }
      }
    }
    await click('Expand sidebar')

    // Views from other versions can lack the statistic or hold one this build does not know.
    const view = join(data,'workspace','view.json')
    for (const stored of [undefined,'p99',['median']]) {
      await close()
      const saved = JSON.parse(await readFile(view,'utf8'))
      assert.equal(saved.comparison.metric,'output:quality')
      saved.comparison.statistic = stored
      await writeFile(view,JSON.stringify(saved))
      await launch()
      await pair(a,b)
      await shows('mean',['10.00 pts','5.00 pts','-5.00 pts','-50.0%'],'')
      assert.equal(await ctx.page.locator('.toast').count(),0)
    }

    await statistic().selectOption('p95')
    await field('Comparison task').selectOption(other.id)
    await ctx.page.getByRole('table',{name:'Performance change · 95th percentile',exact:true}).waitFor()
    assert.equal((await session()).view.comparison.metric,'output:quality')
    await field('Comparison task').selectOption(task.id)
    await pair(a,b)
    // A comparison picked from history starts over, as its metric does.
    await click('Run history',ctx.page.locator('aside'))
    await click('Compare runs',ctx.page.locator('aside'))
    await shows('p95',['40.00 pts','10.00 pts','-30.00 pts','-75.0%'],'')
    await click('Run history',ctx.page.locator('aside'))
    for (const label of ['Baseline','Optimized']) await ctx.page.getByRole('checkbox',{name:new RegExp(label + ' ·')}).click()
    await click('Compare selected')
    await pair(a,b)
    await shows('mean',mean,'red')
    console.log('Verified mean, median and 95th percentile comparisons with keyboard, swaps, restarts, narrow layouts and a missing warmup')
  },{isolatedReleases:true})
}
