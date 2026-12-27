import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { verifyChartTooltip } from './chart-tooltip.mjs'

const data = await mkdtemp(join(tmpdir(), 'benchline-check-'))
let app
try {
  const headless = process.platform === 'linux' && !process.env.USE_DISPLAY
  const env = {...process.env,BENCHLINE_DATA_DIR:data,BENCHLINE_RELEASE_DIR:data}
  delete env.ELECTRON_RUN_AS_NODE
  const executablePath = process.env.BENCHLINE_EXECUTABLE
  app = await electron.launch({
    executablePath,
    args: [...(headless ? ['--disable-gpu','--disable-dev-shm-usage','--ozone-platform=headless'] : []),
      ...(executablePath ? [] : [resolve('.')])],
    env, timeout:20000
  })
  const page = await app.firstWindow({timeout:12000})
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{ if(m.type()==='error') errors.push(m.text().slice(0,300)) })
  await page.locator('.line-plot .series').first().waitFor({timeout:7000})
  await page.evaluate(()=>document.fonts.ready.then(()=>true))
  const decline=page.getByRole('button',{name:'No thanks',exact:true})
  if (await decline.isVisible()) {
    await decline.click()
    await decline.waitFor({state:'hidden'})
  }
  assert.equal(await page.locator('.process-name code').first().textContent(),'sort.cjs quick 600000 1')
  await page.emulateMedia({reducedMotion:'no-preference'})
  const instantMeters = await page.evaluate(()=>[...document.querySelectorAll('.meter span')].map(bar=>{
    const original = bar.style.width
    bar.style.width = '0%'
    const empty = bar.offsetWidth
    bar.style.width = '100%'
    const full = bar.offsetWidth
    bar.style.width = original
    return empty === 0 && full > 0 && full === bar.parentElement.clientWidth
  }))
  assert.deepEqual(instantMeters,[true,true],'CPU and memory bars should reflect new readings immediately')
  await page.emulateMedia({reducedMotion:null})
  await mkdir('test-results',{recursive:true})
  const sizes = [[1440,940],[1366,881],[1280,811],[1280,800],[1152,760],[1024,700],[980,660]]
  const resize = async (w,h) => {
    await app.evaluate(({BrowserWindow},[w,h])=>BrowserWindow.getAllWindows()[0].setContentSize(w,h),[w,h])
    await page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h,[w,h],{timeout:5000})
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))
  }
  for(const [w,h] of sizes) {
    await resize(w,h)
    const layout = await page.evaluate(()=>{
      const rect = selector => document.querySelector(selector).getBoundingClientRect()
      const main = document.querySelector('main')
      const rows = [...document.querySelectorAll('.process-table tbody tr')]
      const controls = [...document.querySelectorAll('.chart-heading,.run-summary,.summary-main,.summary-value,.summary-stats,.task-link .ellipsis,.process-heading,.command-note')]
      if (innerWidth >= 1152) controls.push(...document.querySelectorAll('.process-name code'))
      return {
        rows:rows.length, series:document.querySelectorAll('.line-plot .series').length,
        overflow:Math.max(...[main,...document.querySelectorAll('.process-actions')].map(el=>el.scrollWidth-el.clientWidth)),
        belowFold:main.scrollHeight-main.clientHeight,
        clipped:controls.filter(el=>el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight).map(el=>el.className),
        summaryGap:rect('.run-summary').left-rect('.chart-panel').right,
        rowBottom:Math.ceil(rows.at(-1).getBoundingClientRect().bottom),
        plotHeight:rect('.line-plot').height,
        titleGap:rect('.head-actions').left-rect('h1').right,
        actionRight:rect('.run-button').right,
        legendItems:document.querySelectorAll('.legend button').length
      }
    })
    await page.screenshot({path:'test-results/look-'+w+'x'+h+'.png'})
    const detail = w + '×' + h + ' ' + JSON.stringify(layout)
    assert.equal(layout.rows,4,detail)
    assert.equal(layout.series,4,detail)
    assert.equal(layout.legendItems,4,detail)
    assert.equal(layout.overflow,0,detail)
    assert.equal(layout.belowFold,0,detail)
    assert.deepEqual(layout.clipped,[],detail)
    assert.ok(layout.summaryGap>=8,detail)
    assert.ok(layout.rowBottom<=h,detail)
    assert.ok(layout.titleGap>=8 && layout.actionRight<=w,detail)
    assert.ok(layout.plotHeight>=120,detail)
    console.log('Dashboard fits at',w + '×' + h)
  }
  const click = name => page.getByRole('button',{name,exact:true}).click()
  // Small or scaled displays lower the window minimum to the work area.
  const reachable = () => page.evaluate(()=>{
    const box = el => el.getBoundingClientRect()
    const meet = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const main = document.querySelector('main')
    const head = document.querySelector('.page-head'), side = box(head.lastElementChild)
    const problems = [...head.querySelectorAll(':scope>div:first-child :is(h1,p,.metadata span)')]
      .filter(el=>meet(box(el),side)).map(el=>'under actions: '+el.textContent)
    for (const control of document.querySelectorAll('main :is(.page-head,.report-strip,.panel-heading,.run-pair) :is(button,select)')) {
      // Scroll the page to the control, but never clipped panels that a pointer cannot scroll.
      const view = box(main), start = box(control)
      if (start.top < view.top || start.bottom > view.bottom) main.scrollTop += start.top - view.top
      const r = box(control), area = box(control.closest('.panel,.page-head,.report-strip,.run-pair'))
      const name = control.getAttribute('aria-label') || control.textContent.trim()
      const hit = document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2)
      if (!name || !control.contains(hit) || r.left < area.left - 1 || r.right > area.right + 1) problems.push('unreachable: '+(name || control.className))
    }
    main.scrollTop = 0
    for (const label of document.querySelectorAll('main th')) {
      if (label.scrollWidth > label.clientWidth + 1) problems.push('cut label: '+label.textContent)
    }
    for (const name of document.querySelectorAll('.process-name')) {
      if (box(name.parentElement).width < 96) problems.push('process name squeezed: '+name.textContent)
    }
    if (main.scrollWidth > main.clientWidth) problems.push('main scrolls sideways')
    return problems
  })
  // A short saved run with the widest timeout gives the header, report and comparison real content.
  const sidebar = page.locator('aside')
  await sidebar.getByRole('button',{name:'Text search',exact:true}).click()
  await click('Configure')
  await page.getByLabel('Iterations',{exact:true}).fill('2')
  await page.getByLabel('Warmups',{exact:true}).fill('0')
  await page.getByLabel('Timeout per execution',{exact:true}).fill('86400000')
  await click('Save changes')
  await click('Run benchmark')
  await page.locator('.run-picker').getByText('Latest run').waitFor({timeout:60000})
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setMinimumSize(720,540))
  await sidebar.getByRole('button',{name:'Run history',exact:true}).click()
  for (const [width,height] of [[720,540],[820,660],[980,660],[1100,700]]) {
    await resize(width,height)
    const clipped=await page.locator('.history-table th,.history-table td').evaluateAll(cells=>cells
      .filter(cell=>cell.clientWidth && cell.scrollWidth>cell.clientWidth+1).map(cell=>cell.textContent))
    assert.deepEqual(clipped,[],'Clipped run history at '+width)
    assert.equal(await page.locator('.history-process-count').first().isVisible(),width<860)
    assert.ok(await page.locator('.history-table th:nth-child(2)').evaluate(cell=>cell.clientWidth>=120))
  }
  await sidebar.getByRole('button',{name:'Text search',exact:true}).click()
  for (const view of ['task','report','compare']) {
    if (view === 'report') {
      await sidebar.getByRole('button',{name:'Run history',exact:true}).click()
      await page.locator('.history-name').first().click()
      await page.locator('.report-strip').waitFor()
    }
    if (view === 'compare') {
      await page.locator('.head-actions').getByRole('button',{name:'Compare',exact:true}).click()
      await page.locator('.compare-row').first().waitFor()
    }
    for (const collapsed of [false,true]) {
      if (collapsed) await click('Collapse sidebar')
      for (const [w,h] of [[720,540],[760,660],[800,660],[860,660],[940,660],[979,660]]) {
        await resize(w,h)
        assert.deepEqual(await reachable(),[],view+' at '+w+'×'+h+(collapsed ? ' with the sidebar collapsed' : ''))
        if (w === 720) await page.screenshot({path:'test-results/narrow-'+view+(collapsed ? '-collapsed' : '')+'.png'})
      }
      if (collapsed) await click('Expand sidebar')
    }
    if (view !== 'compare') {
      await resize(720,540)
      const averages = page.getByRole('button',{name:'Show averages',exact:true})
      await averages.click()
      await page.locator('.bars').waitFor()
      const iterations = page.getByRole('button',{name:'Show iterations',exact:true})
      await iterations.focus()
      await page.keyboard.press('Enter')
      await page.locator('.line-plot').waitFor()
      assert.equal(await iterations.getAttribute('aria-pressed'),'true')
      await page.getByRole('button',{name:'Expand chart',exact:true}).focus()
      await page.keyboard.press('Space')
      await page.getByRole('dialog',{name:'Expanded chart'}).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('dialog',{name:'Expanded chart'}).waitFor({state:'hidden'})
    }
  }
  await sidebar.getByRole('button',{name:'Sorting algorithms',exact:true}).click()
  await page.locator('.line-plot .series').first().waitFor()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setMinimumSize(980,660))
  console.log('Task, report and comparison controls stay reachable from 720×540 to 979×660')
  for (const [open,close,panes] of [
    ['Configure','Cancel','.task-general,.plan-column,.run-plan,.task-overrides'],
    ['Inspect Radix Sort','Done','.statistics,.inspector,.timeline,.sample-picker,.process-preview']
  ]) {
    await click(open)
    for (const [w,h] of sizes) {
      await resize(w,h)
      const geometry = await page.getByRole('dialog').evaluate((el,panes)=>{
        const sections = [...el.querySelectorAll(panes)]
        const footer = el.querySelector('.modal-actions').getBoundingClientRect()
        return {
          sections:sections.length,
          overflow:Math.max(...[el,...sections].map(p=>p.scrollWidth-p.clientWidth)),
          visible:el.getBoundingClientRect().top>=0 && footer.bottom<=innerHeight,
          firstRow:Math.max(...sections.map(p=>p.getBoundingClientRect().top))<footer.top
        }
      },panes)
      const detail = open+' '+w+'×'+h+' '+JSON.stringify(geometry)
      assert.equal(geometry.sections,panes.split(',').length,detail)
      assert.equal(geometry.overflow,0,detail)
      assert.ok(geometry.visible && geometry.firstRow,detail)
    }
    await click(close)
    console.log(open,'fits at all seven sizes')
  }
  await click('File compression')
  for (const theme of ['dark','light']) {
    if (theme === 'light') {
      await click('Settings')
      await page.getByLabel('Appearance',{exact:true}).selectOption('light')
      await click('Save changes')
    }
    await click('Gzip · Fast options')
    await page.getByRole('menuitem',{name:'Edit process'}).click()
    await page.getByText('Path in argument 4').waitFor()
    if (theme === 'light') {
      await page.getByRole('radiogroup',{name:'Standard input'}).getByRole('radio',{name:'File'}).check()
      await page.getByLabel('Input file',{exact:true}).fill('data/long file name with spaces '.repeat(15))
      await page.getByLabel('Output file location').selectOption('custom')
      await page.getByLabel('Output file path',{exact:true}).fill('a'.repeat(400)+'.bin')
    }
    for(const [w,h] of sizes) {
      await resize(w,h)
      const geometry = await page.getByRole('dialog').evaluate(el=>{
        const rect = selector => el.querySelector(selector).getBoundingClientRect()
        const panes = [...el.querySelectorAll('.process-command,.process-io,.process-preview,.modal-actions')]
        return {
          overflow:Math.max(...[el,...panes].map(p=>p.scrollWidth-p.clientWidth)),
          visible:el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight,
          input:rect('[aria-label="Standard input"]').bottom,
          result:rect('[aria-label="Process result"]').bottom,
          preview:rect('.process-preview').top,
          previewBottom:rect('.process-preview').bottom,
          footer:rect('.modal-actions').top
        }
      })
      const detail = theme+' '+w+'×'+h+' '+JSON.stringify(geometry)
      assert.equal(geometry.overflow,0,detail)
      assert.ok(geometry.visible && geometry.input < geometry.result && geometry.result <= geometry.preview,detail)
      assert.ok(geometry.previewBottom <= geometry.footer,detail)
      if (w === 1280 && h === 800 || w === 980) await page.screenshot({path:'test-results/setup-'+theme+'-'+w+'.png'})
    }
    await click('Cancel')
    if (theme === 'light') await click('Discard changes')
    await click('Edit Gzip · Fast setup')
    const checkDialog = async name => {
      const dialog = page.getByRole('dialog',{name,exact:true})
      const fits = await dialog.evaluate(el=>{
        const bounds = el.getBoundingClientRect()
        return bounds.top>=0 && bounds.bottom<=innerHeight && bounds.left>=0 && bounds.right<=innerWidth &&
          [el,...el.querySelectorAll('.variable-fields,.value-sequence,.variable-option,.modal-body,.modal-actions,.value-field')]
            .every(item=>item.scrollWidth<=item.clientWidth)
      })
      assert.ok(fits,theme+' '+name+' at 980×660')
    }
    await click('Show paths')
    await checkDialog('Edit process')
    await click('Use variable')
    await checkDialog('Use a variable')
    await click('New variable')
    await page.getByLabel('variable 1 name',{exact:true}).fill('length')
    await click('Cycle values for variable 1')
    await page.getByLabel('Values for variable 1',{exact:true}).fill('x'.repeat(400)+'\n100\n500')
    await checkDialog('New task variable')
    await page.getByRole('dialog',{name:'New task variable'}).getByRole('button',{name:'Cancel'}).click()
    await click('Cancel')
    await page.getByRole('dialog').waitFor({state:'hidden',timeout:3000})
    console.log('Process setup fits at all seven sizes in',theme,'mode')
  }
  await writeFile(join(data,'Benchline-0.2.0-nightly.20261218.1-'+process.platform+'-'+process.arch+'.blupdate'),'discovery only')
  await click('Settings')
  await click('Updates')
  await page.getByLabel('Release channel',{exact:true}).selectOption('nightly')
  await page.getByText('Nightly 0.2.0-nightly.20261218.1 is available').waitFor()
  await click('Save changes')
  await sidebar.getByRole('button',{name:'Sorting algorithms',exact:true}).click()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setMinimumSize(720,540))
  await resize(720,540)
  const checkNotice=async()=>{
    const version=page.locator('.update-notice .ellipsis')
    assert.equal(await version.innerText(),'0.2.0-nightly.20261218.1')
    assert.ok(await version.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Display the full Nightly version')
    assert.ok(await page.locator('.titlebar').evaluate(bar=>bar.scrollWidth<=bar.clientWidth &&
      [...bar.querySelectorAll('button')].every(button=>{
        const box=button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
      })),'All title bar controls must be reachable')
  }
  await checkNotice()
  await click('Run benchmark')
  await sidebar.getByRole('button',{name:'Run history',exact:true}).click()
  await page.locator('.live-link').waitFor()
  await checkNotice()
  await page.screenshot({path:'test-results/narrow-update.png'})
  await page.locator('.live-link').click()
  await page.evaluate(()=>window.benchline.stop())
  await page.locator('.progress-box').waitFor({state:'hidden'})
  await page.locator('.update-notice').click()
  await page.getByText('Nightly 0.2.0-nightly.20261218.1 is available').waitFor()
  assert.ok(await page.locator('.settings-content').evaluate(el=>el.scrollWidth<=el.clientWidth))
  await click('Cancel')
  await click('Dismiss update')
  console.log('Run history, a full Nightly version and update controls fit at 720×540, including during a run')
  assert.deepEqual(errors,[])
} finally {
  await app?.close()
  await rm(data,{recursive:true,force:true})
}
await verifyChartTooltip()
