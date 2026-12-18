import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const data = await mkdtemp(join(tmpdir(), 'benchline-check-'))
let app
try {
  const headless = process.platform === 'linux' && !process.env.USE_DISPLAY
  const env = {...process.env,BENCHLINE_DATA_DIR:data}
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
  await mkdir('test-results',{recursive:true})
  for(const [w,h] of [[1440,940],[1366,881],[1280,811],[1280,800],[1152,760],[1024,700],[980,660]]) {
    await app.evaluate(({BrowserWindow},[w,h])=>BrowserWindow.getAllWindows()[0].setContentSize(w,h),[w,h])
    await page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h,[w,h],{timeout:5000})
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))
    const layout = await page.evaluate(()=>{
      const rect = selector => document.querySelector(selector).getBoundingClientRect()
      const main = document.querySelector('main')
      const rows = [...document.querySelectorAll('.process-table tbody tr')]
      return {
        rows:rows.length, series:document.querySelectorAll('.line-plot .series').length,
        overflow:main.scrollWidth-main.clientWidth,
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
    assert.ok(layout.rowBottom<=h,detail)
    assert.ok(layout.titleGap>=8 && layout.actionRight<=w,detail)
    assert.ok(layout.plotHeight>=120,detail)
    console.log('Dashboard fits at',w + '×' + h)
  }
  assert.deepEqual(errors,[])
} finally {
  await app?.close()
  await rm(data,{recursive:true,force:true})
}
