import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const require = createRequire(import.meta.url)
const { Storage } = require('../dist/desktop/storage.js')
const { makeRun } = require('../dist/desktop/runner.js')
const { newTask, newProcess, pushSample } = require('../dist/shared/model.js')
const machine = { native: true, platform: 'Linux', cpu: 'Example CPU', arch: 'x64', cores: 8, ram: 8 * 1024 ** 3, version: '0.1.2' }

// Each process has constant times for successes and failures, so every group of marks has zero height.
async function seed(store, name, iterations, failed, reading=(i,p)=>(p ? 5 : 10) + (failed(i,p) ? 10 : 0)) {
  const task = newTask(name)
  task.options = { ...task.options, iterations, warmups: 0 }
  task.processes = [0, 1].map(index => ({ ...newProcess(index), name: 'Candidate ' + (index + 1), command: 'node' }))
  const run = makeRun(task, machine)
  for (let i = 1; i <= iterations; i++) task.processes.forEach((spec, p) => pushSample(run, {
    processId: spec.id, iteration: i, warmup: false, startedAt: run.startedAt + i, wallMs: reading(i,p),
    rss: 1048576, userMs: 1, systemMs: 1, faults: 0, switches: 0, code: failed(i, p) ? 1 : 0, signal: null, stdout: null,
    stderr: null, file: null, resultBytes: 0, errors: failed(i, p) ? ['Expected 0'] : [], artifact: false
  }))
  run.state = 'completed'
  run.endedAt = run.startedAt + iterations
  await store.create(run)
  return task
}

async function drawn(page) {
  const plot = page.locator('.line-plot')
  await plot.locator('.series').nth(1).waitFor({ state: 'attached' })
  await page.evaluate(() => document.fonts.ready.then(() => true))
  const shape = await plot.evaluate(plot => ({
    width:plot.clientWidth,
    axisEnd:plot.querySelector('svg line').x2.baseVal.value,
    elements: plot.querySelectorAll('*').length,
    series: [...plot.querySelectorAll('.series')].map(series => {
      // A marked path may end with an unmarked repeat of its last point.
      const marks = kind => [...series.querySelectorAll(`path[marker-start$="-${kind})"]`)].flatMap(path => {
        const points = path.getAttribute('d').match(/M[^M]+/g)
        return (points.at(-1) === points.at(-2) ? points.slice(0, -1) : points).map(m => m.slice(1).split(',').map(Number))
      })
      return { dots: marks('dot'), errors: marks('error'), lines: series.querySelectorAll('path[stroke="currentColor"]').length }
    })
  }))
  assert.equal(shape.axisEnd,shape.width-14,'The first chart frame must use the measured panel width')
  // Read rendered pixels, not only the document, at the given chart positions.
  const colors = async points => {
    const box = await plot.boundingBox()
    const image = await page.screenshot({ clip: box })
    return page.evaluate(async ({ bytes, width, points }) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
      const scale = bitmap.width / width
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
      canvas.drawImage(bitmap, 0, 0)
      const rgb = value => {
        const probe = document.createElement('i')
        probe.style.color = value
        document.body.append(probe)
        const color = getComputedStyle(probe).color.match(/\d+/g).slice(0, 3).map(Number)
        probe.remove()
        return color
      }
      const css = name => rgb(getComputedStyle(document.documentElement).getPropertyValue(name))
      return {
        bad: css('--bad'), canvas: css('--canvas'),
        lines: [...document.querySelectorAll('.line-plot .series')].map(series => rgb(getComputedStyle(series).color)),
        at: points.map(([x, y]) => [...canvas.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data].slice(0, 3))
      }
    }, { bytes: [...image], width: box.width, points })
  }
  return { ...shape, colors }
}
const distance = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
const near = (actual, expected, message) => assert.ok(distance(actual, expected) < 24, `${message}: found ${actual}, expected ${expected}`)

await exercise(async ({ data, close, launch, click }) => {
  await close()
  const store = new Storage(join(data, 'workspace'))
  const workspace = await store.workspace()
  // The first process fails every other sample. The second fails every thousandth.
  const long = await seed(store, 'Long failure chart', 10000, (i, p) => p ? i % 1000 === 0 : i % 2 === 0)
  const single = await seed(store, 'Single sample chart', 1, (_, p) => !p)
  const dense = await seed(store, 'Dense chart', 10000, ()=>false, (i,p)=>p ? 5 : i===5001 ? 100 : i===5002 ? 1 : 10)
  workspace.tasks.push(long, single, dense)
  workspace.current = long.id
  await store.save(workspace)
  await store.saveView({ page: 'task', filter: 'all', historyQuery: '', historyStatus: 'all' })
  const page = await launch()

  const chart = await drawn(page)
  const reports=await store.list()
  const ids=[long,dense].map(task=>reports.find(r=>r.taskId===task.id).id)
  const reads=await page.evaluate(ids=>Promise.all(ids.map(async id=>{
    const entries=[]
    let batches=0
    const report=await window.benchline.getRun(id,'compact',text=>{
      entries.push(...JSON.parse(text))
      batches++
    })
    entries.push(...(typeof report.samples==='string' ? JSON.parse(report.samples) : report.samples))
    return {batches,count:entries.length,failed:entries.filter(s=>s.errors.length).length,
      ordered:entries.every((s,i)=>s.iteration===1+Math.floor(i/2) && s.processId===report.task.processes[i%2].id)}
  })),ids)
  assert.ok(reads.every(r=>r.batches>1 && r.ordered && r.count===20000),'Concurrent reads must deliver each report in order')
  assert.deepEqual(reads.map(r=>r.failed),[5010,0])
  await assert.rejects(page.evaluate(()=>window.benchline.getRun('../bad','compact',()=>{})),/This run could not be opened/)
  assert.ok(chart.elements < 100, `A long chart with failures must not create an element per sample, found ${chart.elements}`)
  const [first, second] = chart.series
  assert.deepEqual([first.errors.length, first.dots.length, first.lines], [5000, 5000, 0], 'Every failed and isolated sample must be drawn')
  assert.deepEqual([second.errors.length, second.dots.length, second.lines], [10, 0, 10], 'Gaps must not connect runs or hide failures')
  // Markers keep their order: each failure covers the cross of the failure before it.
  const [x, y] = first.errors.at(-1), [dx, dy] = first.dots.at(-1)
  const pixels = await chart.colors([[x + 4, y], [x - 4, y], [x, y], [dx, dy]])
  const [after, before, center, dot] = pixels.at
  near(after, pixels.bad, 'Failure marker fill')
  near(before, pixels.bad, 'A later failure must cover the earlier cross')
  assert.ok(distance(center, pixels.canvas) < distance(center, pixels.bad), `The last failure must show its cross, found ${center}`)
  near(dot, pixels.lines[0], 'An isolated success must use its series color')

  const plot = page.locator('.line-plot')
  await plot.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  assert.match(await page.locator('.chart-tooltip').innerText(), /Iteration 2[\s\S]*Candidate 1\s*Error[\s\S]*Candidate 2\s*5/)
  await page.keyboard.press('Escape')

  // A single iteration draws one failure and one success with no extent at all.
  await click('Single sample chart', page.locator('aside'))
  await page.locator('.line-plot svg[aria-label$=" 1 iteration"]').waitFor()
  assert.equal(await page.locator('.run-summary .summary-name').innerText(),'Candidate 2')
  assert.equal(await page.locator('.run-summary').getByText('1 of 2 processes ranked',{exact:true}).count(),1)
  assert.equal(await page.locator('.run-notice strong').innerText(),'Completed · 1 failed execution')
  const one = await drawn(page)
  assert.deepEqual(one.series.map(s => [s.errors.length, s.dots.length]), [[1, 0], [0, 1]])
  const [[ex, ey]] = one.series[0].errors, [[sx, sy]] = one.series[1].dots
  const lone = await one.colors([[ex + 4, ey], [ex, ey], [sx, sy]])
  near(lone.at[0], lone.bad, 'A lone failure must paint its marker')
  assert.ok(distance(lone.at[1], lone.canvas) < distance(lone.at[1], lone.bad), `A lone failure must show its cross, found ${lone.at[1]}`)
  near(lone.at[2], lone.lines[1], 'A lone success must paint its point')
  await click('Dense chart', page.locator('aside'))
  await page.locator('.line-plot svg[aria-label$=" 10000 iterations"]').waitFor()
  const points=await plot.locator('.series path[stroke="currentColor"]').first().evaluate(el=>
    el.getAttribute('d').slice(1).split('L').map(pair=>pair.split(',').map(Number)))
  const width=await plot.evaluate(el=>el.clientWidth)
  assert.ok(points.length<=4*(width+1),'Retain the boundary and extreme values of each dense column')
  const peak=points.reduce((a,b)=>a[1]<b[1] ? a : b)
  const dip=points.reduce((a,b)=>a[1]>b[1] ? a : b)
  assert.ok(peak[0]<dip[0] && dip[0]-peak[0]<1 && dip[1]-peak[1]>50,'Adjacent spikes and dips must remain visible')
  await plot.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  assert.match(await page.locator('.chart-tooltip').innerText(),/Iteration 2[\s\S]*Candidate 1\s*10/)
  console.log('Dense lines, individual readings and long and single-sample failure charts passed')
})
