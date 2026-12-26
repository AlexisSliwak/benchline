import assert from 'node:assert/strict'
import { readFile,stat } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const focused=locator=>locator.evaluate(el=>el===document.activeElement)
const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))

export function verifyTaskNavigation() {
  return exercise(async ctx=>{
    const {page,data,click,session}=ctx
    const file=join(data,'workspace','workspace.json')
    const before=await stat(file,{bigint:true})
    const sidebar=page.locator('aside')
    const plot=page.locator('.line-plot .series').first()
    await plot.waitFor()
    const main=await page.locator('main').elementHandle()
    for (const task of ['JSON parsing','File compression','Sorting algorithms','JSON parsing']) {
      await click(task,sidebar)
      await page.getByRole('heading',{name:task,exact:true}).waitFor()
      await plot.waitFor()
    }
    assert.ok(await main.evaluate(el=>el===document.querySelector('main')))
    assert.equal((await session()).workspace.current,'json')
    assert.equal((await stat(file,{bigint:true})).mtimeNs,before.mtimeNs)
    assert.equal(JSON.parse(await readFile(file,'utf8')).current,'sort')
    await click('Configure')
    await ctx.field('Task name').fill('Pending JSON task')
    await ctx.launch()
    assert.equal(await ctx.field('Task name').inputValue(),'Pending JSON task')
    assert.equal((await session()).workspace.current,'json')
    await click('Cancel',ctx.dialog())
    await click('Discard changes')
    assert.equal(await ctx.page.locator('h1').textContent(),'JSON parsing')
  })
}

export function verifyPlot() {
  return exercise(async ({page,click,button})=>{
    await click('Expand chart')
    const chart=page.getByRole('dialog',{name:'Expanded chart'})
    const plot=chart.locator('.line-plot')
    const tooltip=plot.locator('.chart-tooltip')
    await plot.focus()
    await page.keyboard.press('ArrowRight')
    await tooltip.waitFor()
    await page.keyboard.press('Escape')
    await tooltip.waitFor({state:'hidden'})
    assert.ok(await chart.isVisible(),'Dismiss the reading before leaving the expanded chart')
    await page.keyboard.press('Escape')
    await chart.waitFor({state:'hidden'})
    await click('More metrics')
    await page.getByRole('menuitem',{name:'Total CPU time'}).click()
    assert.ok(await focused(button('More metrics')))
    await page.mouse.move(1,1)
    const reads=await page.locator('.line-plot').evaluate(el=>{
      const rect=el.getBoundingClientRect()
      const measure=Element.prototype.getBoundingClientRect
      let reads=0
      Element.prototype.getBoundingClientRect=function(){reads++;return measure.call(this)}
      try {
        for (let i=0;i<500;i++) el.dispatchEvent(new MouseEvent('mousemove',{
          bubbles:true,clientX:rect.left+rect.width/2+(i%2),clientY:rect.top+80
        }))
        return reads
      } finally { Element.prototype.getBoundingClientRect=measure }
    })
    assert.ok(reads<10,'Moving within one iteration forced '+reads+' layout reads')
  })
}

export function verifyInspectorCopy() {
  return exercise(async ({page,app,click,dialog})=>{
    // Capture the main-process write without changing the system clipboard.
    await app.evaluate(({clipboard})=>{clipboard.writeText=value=>{globalThis.copied=value}})
    await click('Inspect Quick Sort')
    await dialog().locator('.output-tabs button').filter({hasText:'Exit code'}).click()
    await click('Copy',dialog())
    await dialog().getByText('Copied',{exact:true}).waitFor()
    assert.equal(await app.evaluate(()=>globalThis.copied),'0')
    await click('Done')
  })
}

export function verifyExtremeMetrics() {
  return exercise(async ({page,app,session,click,field})=>{
    const {history}=await session()
    const run=await page.evaluate(id=>window.benchline.getRun(id),history[0].id)
    const [spec]=run.task.processes
    run.task.processes=[spec]
    run.task.measurements=['Huge','Mixed','Small','Negative','toString'].map(id=>({
      id,name:id,source:'stdout',format:'number',selector:'',unit:'ops',min:'',max:''
    }))
    run.samples=[-1,1].map((sign,i)=>({...run.samples[0],processId:spec.id,iteration:i+1,warmup:false,
      reported:{Huge:Number.MAX_VALUE,Mixed:sign*Number.MAX_VALUE,Small:(i+1)*Number.MIN_VALUE,Negative:-12000*(i+1)}}))
    Object.assign(run,{state:'running',id:'extremes',completed:2,iterations:2,failed:0})
    await app.evaluate(({BrowserWindow},run)=>{
      BrowserWindow.getAllWindows()[0].webContents.send('progress',{type:'start',run})
    },run)
    const plot=page.locator('.line-plot')
    await plot.locator('svg[aria-label$="2 iterations"]').waitFor()
    for (const name of ['Negative','Small','Mixed','Huge']) {
      await click('More metrics')
      await page.getByRole('menuitem',{name,exact:true}).click()
      const svg=plot.locator('svg').first()
      await svg.getByText(/ops/).first().waitFor()
      const ticks=await svg.locator('text[text-anchor=end]').allTextContents()
      assert.ok(ticks.length>=2 && ticks.length<20 && ticks.every(s=>s.length<22),ticks.join(' '))
      assert.doesNotMatch(await svg.innerHTML(),/NaN|Infinity/)
      if (name==='Negative') assert.ok(ticks.some(s=>s.includes('K')))
    }
    await click('Show averages')
    assert.equal(await page.locator('.bars button span:last-child').last().innerText(),'—')
    await page.locator('.bars button').first().click()
    await field('Statistics metric').selectOption('output:Huge')
    assert.equal((await page.locator('.stat-mean b').textContent()).trim(),'—')
    assert.equal(await page.locator('.stat-grid div').filter({hasText:'toString'}).locator('b').innerText(),'—')
  })
}

export function verifyPicker() {
  return exercise(async ({page,click,field})=>{
    await click('Edit Quick Sort setup')
    await click('Edit executable as text')
    const input=field('Executable')
    await input.evaluate(el=>el.setSelectionRange(2,5))
    await click('Insert variable in executable')
    await page.getByRole('dialog').nth(1).waitFor()
    await frame(page)
    await page.keyboard.press('Escape')
    await frame(page)
    assert.ok(await input.isVisible(),'Keep the raw expression when canceling the picker')
    assert.ok(await focused(input))
    assert.deepEqual(await input.evaluate(el=>[el.selectionStart,el.selectionEnd]),[2,5])
  })
}

export function verifyValidatorRows() {
  return exercise(async ({page,click,field,session})=>{
    await click('Edit Quick Sort setup')
    await page.getByRole('button',{name:/^Checks \(/}).click()
    const rules=page.locator('.rules .rule')
    const count=await rules.count()
    for(let i=1;i<=2;i++) {
      await click('Add check')
      await field('Check '+(count+i)).selectOption('custom')
    }
    await click('Edit as lines',rules.nth(count))
    const second=rules.nth(count+1)
    await click('Add argument',second)
    await second.getByLabel('Argument 1',{exact:true}).fill('first\nsecond')
    await click('Remove check '+(count+1))
    const remaining=rules.nth(count)
    assert.equal(await remaining.getByLabel('Arguments, one per line').count(),0)
    assert.equal(await remaining.getByLabel('Argument 1',{exact:true}).inputValue(),'first\nsecond')
    assert.deepEqual((await session()).draft.spec.checks.at(-1).args,['first\nsecond'])
  })
}

export function verifyFailedSettings() {
  return exercise(async ({app,page,click,dialog,check,session})=>{
    const before=await session()
    await click('Settings')
    await check('Compact layout').click()
    await app.evaluate(({app})=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json')
      load('node:test').mock.method(load('./dist/desktop/storage.js').Storage.prototype,'save',
        async()=>{throw Object.assign(Error('Full'),{code:'ENOSPC'})},{times:1})
    })
    await click('Save changes',dialog())
    await dialog().getByText(/space|full/i).last().waitFor()
    await click('Cancel',dialog())
    await dialog().waitFor({state:'hidden'})
    assert.equal(await page.getByText('Retry saving').count(),0)
    assert.deepEqual((await session()).workspace,before.workspace)
  })
}
