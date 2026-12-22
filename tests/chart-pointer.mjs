import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export function verifyChartPointer() {
  return exercise(async ({page,click,dialog}) => {
    const plot = page.locator('.line-plot')
    const tooltip = page.locator('.chart-tooltip')
    await plot.locator('.series').first().waitFor()
    // Reads the composited hover marks. The plotted series must stay in the main layer.
    const state = () => plot.evaluate(el => {
      const layers = [...el.querySelectorAll('svg *')].filter(node => getComputedStyle(node).willChange.includes('transform'))
      const marks = layers[0] ? [...layers[0].children] : []
      // Plotted vertices, whether drawn as circles or as path segment ends (lines and point markers).
      const plotted = [...el.querySelectorAll('.series circle[cx]')].map(c => c.getAttribute('cx') + ',' + c.getAttribute('cy'))
      for (const path of el.querySelectorAll('.series path[d]'))
        for (const segment of path.getAttribute('d').match(/[MLC][^MLCZ]+/g) ?? []) plotted.push(segment.slice(1).trim().split(/\s+/).at(-1))
      return {
        layers:layers.length,
        tags:marks.map(m => m.tagName),
        line:marks.find(m => m.tagName === 'line')?.getAttribute('x1'),
        dots:marks.filter(m => m.tagName === 'circle').map(c => c.getAttribute('cx') + ',' + c.getAttribute('cy')),
        plotted,
        series:el.querySelectorAll('.series').length,
        tip:el.querySelector('.chart-tooltip strong')?.textContent,
      }
    })
    const idle = async () => {
      await tooltip.waitFor({state:'hidden'})
      assert.equal((await state()).layers,0,'No compositing layer may remain without a hover')
    }
    await idle()
    const box = await plot.boundingBox()
    const sweep = async positions => {
      const seen = []
      for (const at of positions) {
        const clientX = box.x + box.width * at
        await page.mouse.move(clientX, box.y + box.height * .4)
        // Pointer moves render asynchronously, so wait for the iteration under the pointer.
        await page.waitForFunction(clientX => {
          const el = document.querySelector('.line-plot'), axis = el.querySelector('svg line')
          const left = +axis.getAttribute('x1'), right = +axis.getAttribute('x2')
          const n = +el.querySelector('svg').getAttribute('aria-label').match(/across (\d+) iterations/)[1]
          const expected = Math.max(1, Math.min(n, 1 + Math.round((clientX - el.getBoundingClientRect().left - left) / (right - left) * (n - 1))))
          return el.querySelector('.chart-tooltip strong')?.textContent === 'Iteration ' + expected
        }, clientX)
        const now = await state()
        assert.equal(now.layers,1)
        assert.equal(now.tags[0],'line')
        // Every bundled sample has a value, so each plotted series has exactly one hover mark.
        assert.ok(now.dots.length > 0 && now.dots.length === now.series,'Each plotted series needs one hover mark')
        for (const dot of now.dots) {
          assert.equal(dot.split(',')[0],now.line,'Hover marks must sit on the crosshair')
          assert.ok(now.plotted.includes(dot),'Hover marks must align with the plotted points')
        }
        seen.push({iteration:+now.tip.split(' ').pop(),x:+now.line})
      }
      return seen
    }
    const positions = [.12,.25,.38,.5,.63,.76,.88,.99]
    const forward = await sweep(positions)
    const back = await sweep(positions.toReversed())
    for (const [list,sign] of [[forward,1],[back,-1]]) {
      for (let j = 1; j < list.length; j++) {
        assert.ok(sign * (list[j].iteration - list[j - 1].iteration) > 0,'Hover must follow the pointer in both directions')
        assert.ok(sign * (list[j].x - list[j - 1].x) > 0)
      }
    }
    assert.deepEqual(back.toReversed(),forward,'Returning to a position must select the same iteration')
    await page.mouse.move(2,2)
    await idle()

    await plot.focus()
    await plot.press('ArrowRight')
    await plot.press('ArrowRight')
    await plot.press('ArrowLeft')
    assert.equal(await tooltip.locator('strong').innerText(),'Iteration 1')
    assert.equal((await state()).layers,1)
    await plot.press('Escape')
    await idle()

    await page.mouse.click(box.x + box.width * .5, box.y + box.height * .4)
    await dialog().waitFor()
    await click('Done',dialog())
    await dialog().waitFor({state:'hidden'})
    assert.equal((await sweep([.5]))[0].iteration,forward[3].iteration)
    await page.mouse.move(2,2)
    await idle()
    console.log('Chart hover marks stayed aligned in a temporary layer through pointer, keyboard and inspection')
  })
}
