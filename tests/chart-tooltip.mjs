import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { exercise } from './app-driver.mjs'

const load = createRequire(resolve('package.json'))
const { Storage } = load('./dist/desktop/storage.js')
const { makeRun } = load('./dist/desktop/runner.js')
const { machineInfo } = load('./dist/desktop/examples.js')
const { newProcess, newTask, pushSample } = load('./dist/shared/model.js')

const PROCESSES = 12, VARIABLES = 24, ITERATIONS = 40
const value = (j, iteration) => String(j * 1000 + (iteration - 1) % ITERATIONS)
// Twelve processes and 24 cycling variables need several pages, even in an expanded chart.
function crowdedRun() {
  const task = newTask('Crowded chart')
  task.options = { ...task.options, iterations: ITERATIONS, warmups: 0 }
  task.variables = Array.from({ length: VARIABLES }, (_, j) => ({ key: 'size' + j, cycle: true, value: Array.from({ length: ITERATIONS }, (_, i) => value(j, i + 1)).join('\n') }))
  task.processes = Array.from({ length: PROCESSES }, (_, index) => ({
    ...newProcess(index), name: index ? 'Candidate ' + (index + 1) : 'Candidate with a very long name that cannot fit in the tooltip',
    command: '/usr/bin/true', args: ['{{size0}}', '{{size23}}']
  }))
  const run = makeRun(task, machineInfo(false, 'test'), 'crowded')
  for (let i = 1; i <= ITERATIONS; i++) for (const [index, spec] of task.processes.entries()) {
    const failed = index === PROCESSES - 1
    pushSample(run, { processId: spec.id, iteration: i, warmup: false, startedAt: run.startedAt + i, wallMs: 10 + index / 10, rss: 1048576, userMs: 1, systemMs: 1,
      faults: 0, switches: 0, code: failed ? 1 : 0, signal: null, stdout: null, stderr: null, file: null, resultBytes: 0, errors: failed ? ['Expected 0'] : [], artifact: false })
  }
  run.state = 'completed'
  run.endedAt = run.startedAt + 1000
  return run
}
const reading = index => (index ? 'Candidate ' + (index + 1) : 'Candidate with a very long name that cannot fit in the tooltip') +
  (index === PROCESSES - 1 ? 'Error' : (10 + index / 10).toFixed(2) + ' ms')

export function verifyChartTooltip() {
  return exercise(async ctx => {
    const { data, close, launch, click } = ctx
    let page = ctx.page
    const frames = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    const resize = async (w, h) => {
      await ctx.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h])
      await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [w, h])
      await frames()
    }
    const tooltip = () => page.locator('.chart-tooltip')
    const read = () => tooltip().evaluate(tip => {
      const box = tip.getBoundingClientRect(), panel = tip.closest('.panel').getBoundingClientRect()
      const lines = [...tip.querySelectorAll('small')]
      return {
        inside: box.top >= panel.top && box.bottom <= panel.bottom && box.left >= panel.left && box.right <= panel.right,
        cropped: lines.some(line => line.scrollWidth > line.clientWidth),
        iteration: Number(tip.querySelector('strong').textContent.replace('Iteration ', '')),
        rows: [...tip.querySelectorAll(':scope > div, :scope > p')].map(row => row.textContent),
        errors: tip.querySelector('small .red')?.textContent ?? null,
        footer: lines.at(-1)?.textContent ?? null
      }
    })
    const hover = async (fraction = .3) => {
      const box = await page.locator('.line-plot').boundingBox()
      await page.mouse.move(box.x + box.width * fraction, box.y + 30)
      await tooltip().waitFor()
      return read()
    }
    const range = footer => footer.match(/^(\d+)–(\d+) of (\d+) · (?:Shift\+scroll|Scroll) or ↑↓$/).slice(1).map(Number)
    const startsAt = from => page.waitForFunction(from => document.querySelector('.chart-tooltip small:last-child')?.textContent.startsWith(from + '–'), from)
    // Every row on a page must be the reading or variable at its position, for the shown iteration.
    const expectPage = (state, label) => {
      assert.ok(state.inside && !state.cropped, label + ' ' + JSON.stringify(state))
      const [from, to, total] = range(state.footer)
      assert.equal(total, PROCESSES + VARIABLES, label)
      assert.deepEqual(state.rows, Array.from({ length: to - from + 1 }, (_, k) => {
        const row = from - 1 + k
        return row < PROCESSES ? reading(row) : 'size' + (row - PROCESSES) + ' = ' + value(row - PROCESSES, state.iteration)
      }), label)
      assert.equal(state.errors, from <= PROCESSES && to >= PROCESSES ? null : '1 hidden error', label)
      return [from, to]
    }
    const sweep = async label => {
      for (let pages = 0; ; pages++) {
        const [, to] = expectPage(await read(), label + ' page ' + (pages + 1))
        if (to === PROCESSES + VARIABLES) return pages
        await page.keyboard.press('PageDown')
      }
    }

    // A small chart keeps its compact tooltip without paging.
    await resize(1440, 940)
    await page.locator('.line-plot .series').first().waitFor({ state: 'attached' })
    const ordinary = await hover()
    assert.equal(ordinary.footer, null)
    assert.equal(ordinary.rows.length, 4)
    assert.ok(ordinary.inside)

    await close()
    const run = crowdedRun()
    const store = new Storage(join(data, 'workspace'))
    const workspace = await store.workspace()
    workspace.tasks.unshift(run.task)
    workspace.current = run.task.id
    await store.save(workspace)
    await store.create(run)
    // create writes the supplied samples. Re-appending them would make every reading ambiguous.
    assert.deepEqual((await store.read(run.id)).samples,run.samples)
    page = await launch()
    await resize(1440, 940)
    await page.locator('.line-plot').waitFor()
    await page.waitForFunction(count => document.querySelectorAll('.line-plot .series').length === count, PROCESSES)

    const first = await hover()
    const [, shown] = expectPage(first, 'first page')
    assert.ok(shown >= 5, 'Readings come before variables')

    // A plain wheel keeps scrolling the page. Shift+wheel pages the readings instead.
    assert.match(first.footer, / · Shift\+scroll or ↑↓$/)
    const main = page.locator('main'), scrollTop = () => main.evaluate(main => main.scrollTop)
    const before = await scrollTop()
    await page.mouse.wheel(0, 120)
    await page.waitForFunction(before => document.querySelector('main').scrollTop > before, before)
    await main.evaluate((main, before) => { main.scrollTop = before }, before)
    await page.mouse.move(1, 1)
    const again = await hover()
    assert.equal(range(again.footer)[0], 1, 'A plain wheel must not page the readings')
    await page.keyboard.down('Shift')
    await page.mouse.wheel(0, 44)
    await page.keyboard.up('Shift')
    await startsAt(3)
    assert.equal(await scrollTop(), before)
    assert.equal((await read()).iteration, again.iteration, 'Scrolling must keep the inspected iteration')

    // Escape closes the tooltip. The next one starts from the top again.
    await page.locator('.line-plot').focus()
    await page.keyboard.press('Escape')
    await tooltip().waitFor({ state: 'hidden' })
    await page.keyboard.press('ArrowRight')
    assert.equal(range((await read()).footer)[0], 1)
    await page.keyboard.press('ArrowDown')
    assert.equal(range((await read()).footer)[0], 2)
    await page.keyboard.press('ArrowUp')
    assert.ok(await sweep('keyboard') >= 3, 'Variables need several pages')
    await page.keyboard.press('ArrowRight')
    const next = await read()
    assert.equal(next.iteration, 2)
    expectPage(next, 'next iteration keeps the page')

    // Enter inspects the top process on the page and does nothing on a page of variables.
    await page.keyboard.press('Enter')
    assert.equal(await page.getByRole('dialog').count(), 0)
    await page.keyboard.press('PageUp')
    await page.keyboard.press('PageUp')
    while (range((await read()).footer)[0] > PROCESSES) await page.keyboard.press('ArrowUp')
    const top = range((await read()).footer)[0]
    assert.ok(top > 1)
    await page.keyboard.press('Enter')
    await page.getByRole('dialog').locator(`span[title="Candidate ${top}"]`).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })

    // Resizing while the tooltip is open keeps every page inside the smaller panel.
    await page.locator('.line-plot').focus()
    await page.keyboard.press('ArrowRight')
    await resize(980, 660)
    expectPage(await read(), 'after resize')
    await sweep('980×660')
    await resize(1440, 940)
    expectPage(await read(), 'after growing')

    // More rows fit when the chart is expanded, and a plain wheel pages them.
    await click('Expand chart')
    const expanded = await hover()
    expectPage(expanded, 'expanded')
    assert.ok(expanded.rows.length > first.rows.length)
    assert.match(expanded.footer, / · Scroll or ↑↓$/)
    await page.mouse.wheel(0, 44)
    await startsAt(3)
    await page.locator('.line-plot').focus()
    await sweep('expanded')
    await click('Close full screen')
    await page.mouse.move(1, 1)
    await tooltip().waitFor({ state: 'hidden' })
    console.log('Crowded chart tooltips stay inside the panel and page through every reading')
  })
}
