import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

// Long JSON renders in sections. Text, selection, fit and both ends must match a plain block.
async function verifyLongJson(page,pre,text) {
  const result = await pre.evaluate(async(pre,text)=>{
    const frame=()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))
    const selection=getSelection()
    selection.selectAllChildren(pre)
    const selected=selection.toString(), selectedText=pre.innerText
    selection.removeAllRanges()
    const segments=new Intl.Segmenter().segment(text)
    let at=0, whole=true
    for (const part of [...pre.children].slice(0,-1)) {
      at+=part.textContent.length
      if (segments.containing(at)?.index!==at) whole=false
    }
    const estimated=pre.scrollHeight
    pre.scrollIntoView({block:'end'})
    const box=pre.getBoundingClientRect()
    pre.scrollTop=pre.scrollHeight
    await frame()
    const end=pre.scrollTop+pre.clientHeight>=pre.scrollHeight-1 && pre.lastElementChild.getBoundingClientRect().bottom<=box.bottom+1
    const last=pre.contains(document.elementFromPoint(box.left+30,box.bottom-24))
    pre.scrollTop=0
    await frame()
    // innerText omits skipped content. Compare it while selected and again with every section rendered.
    for (const part of pre.children) part.style.contentVisibility='visible'
    const rendered=pre.scrollHeight, inner=pre.innerText
    for (const part of pre.children) part.style.contentVisibility=''
    return {sections:pre.children.length,selected:selected===text,inner:inner===text,content:pre.textContent===text,selectedText:selectedText===text,whole,end,last,
      fit:pre.scrollWidth<=pre.clientWidth+1,estimate:estimated/rendered}
  },text)
  const {sections,estimate,...checks} = result
  assert.ok(sections>1,'long JSON should render in sections')
  assert.deepEqual(checks,{selected:true,inner:true,content:true,selectedText:true,whole:true,end:true,last:true,fit:true})
  assert.ok(estimate>0.75 && estimate<1.35,'estimated height '+estimate)
  // Keyboard scrolling reaches the last line and returns to the first.
  await pre.evaluate(el=>el.parentElement.querySelector('summary').focus())
  await page.keyboard.press('Tab')
  assert.ok(await pre.evaluate(el=>el===document.activeElement))
  for (const key of ['End','Home']) {
    await page.keyboard.press(key)
    const reached=await pre.evaluate(async(el,key)=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      const box=el.getBoundingClientRect()
      const last=key==='End'
      const gap=last ? el.scrollHeight-el.clientHeight-el.scrollTop : el.scrollTop
      const line=document.elementFromPoint(box.left+24,last ? box.bottom-23 : box.top+23)
      return {gap,visible:el.contains(line)}
    },key)
    assert.ok(Math.abs(reached.gap)<=1,key+' gap '+reached.gap)
    assert.ok(reached.visible,key+' line must be visible')
  }
}

// Saved JSON stays out of the page until explicitly opened, and leaves again when closed.
export async function verifySavedConfiguration({app,page,click,dialog,session,file,original}) {
  const before = await session()
  // Put a combining mark just beyond the first 8,192-character cut in the inspector's value line.
  const edge = 'x'.repeat(8191 - '    "value": "'.length) + 'e\u0301'
  const large = edge + 'large saved input '.repeat(60000)+'large saved input é 密🙂 👨‍👧‍👦 e\u0301 🇺🇳 אבג\r\n'.repeat(12000)
  // Many short lines, as in a deep configuration.
  const args = Array.from({length:3000},(_,i)=>'arg'+i+'x'.repeat(58))
  const task = {...original.task,id:'saved-configuration',name:'Saved configuration',
    processes:original.task.processes.map((p,i)=>i>1 ? p : i ? {...p,args,stdin:{type:'text',value:'q'.repeat(65536)}} : {...p,stdin:{type:'text',value:large}})}
  const [first,second] = task.processes
  assert.ok(original.samples.filter(s=>s.processId===first.id).length>2)
  const importReport = async (label,saved) => {
    await writeFile(file,JSON.stringify({...original,example:false,label,task:saved,taskId:saved.id,name:saved.name}))
    await click('Settings')
    await click('Data & backups',dialog())
    await click('Import run report')
    await click('Add to history',dialog())
    // The previous report stays visible until the imported one opens.
    await page.locator('.report-strip').getByText(label,{exact:true}).waitFor()
    await page.locator('.facts').waitFor()
    const info = (await session()).history.find(r=>r.label===label)
    assert.ok(info,label+' must be in history')
    return page.evaluate(id=>window.benchline.getRun(id),info.id)
  }
  await importReport('Small saved input',{...task,processes:[{...first,stdin:{type:'text',value:'small saved input'}},...original.task.processes.slice(1)]})
  const run = await importReport('Large saved input',task)
  const facts = page.locator('.facts')
  const json = facts.locator('details').filter({hasText:'Full configuration as JSON'})
  assert.equal(await page.locator('pre').count(),0)
  assert.doesNotMatch(await page.locator('main').textContent(),/large saved input/)
  await facts.locator('summary').first().press('Enter')
  await json.waitFor()
  assert.equal(await json.locator('pre').count(),0)
  const summary = json.locator('summary')
  await summary.press('Space')
  const text = await json.locator('pre').textContent()
  assert.equal(text,JSON.stringify({machine:run.machine,task:run.task},null,2))
  assert.ok(await summary.evaluate(el=>el===document.activeElement))
  await verifyLongJson(page,json.locator('pre'),text)
  await summary.press('Enter')
  await json.locator('pre').waitFor({state:'detached'})
  assert.ok(await summary.evaluate(el=>el===document.activeElement))

  const inspect = async (spec,rest) => {
    await page.getByRole('button',{name:'Inspect '+spec.name,exact:true}).click()
    const inspector = dialog()
    const saved = inspector.locator('details.snapshot')
    await saved.waitFor()
    assert.equal(await saved.locator('pre').count(),0)
    await rest(inspector,saved,async()=>{
      await saved.locator('summary').press('Enter')
      assert.equal(await saved.locator('pre').textContent(),JSON.stringify(spec,null,2))
    })
    await page.keyboard.press('Escape')
    await inspector.waitFor({state:'hidden'})
  }
  await inspect(first,async(inspector,saved,open)=>{
    assert.doesNotMatch(await inspector.textContent(),/large saved input/)
    const chooser = inspector.getByLabel('Selected sample',{exact:true})
    const step = async name => {
      const old = await chooser.inputValue()
      await inspector.getByRole('button',{name,exact:true}).click()
      assert.notEqual(await chooser.inputValue(),old)
    }
    await step('Next sample')
    assert.equal(await saved.locator('pre').count(),0)
    await open()
    await step('Next sample')
    await step('Previous sample')
    assert.equal(await saved.locator('pre').textContent(),JSON.stringify(first,null,2))
    await saved.locator('summary').press('Space')
    await saved.locator('pre').waitFor({state:'detached'})
    await step('Previous sample')
    assert.equal(await saved.locator('pre').count(),0)
    await open()
    await verifyLongJson(page,saved.locator('pre'),JSON.stringify(first,null,2))
    const resize = size=>app.evaluate(({BrowserWindow},[w,h])=>{
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(w,h)
      win.setContentSize(w,h)
    },size)
    await resize([760,600])
    await page.waitForFunction(()=>innerWidth===760)
    await verifyLongJson(page,saved.locator('pre'),JSON.stringify(first,null,2))
    await resize([980,660])
    await page.waitForFunction(()=>innerWidth===980)
  })
  // Each process and report shows its own record, closed again on arrival.
  await inspect(second,async(inspector,saved,open)=>{
    await open()
    assert.doesNotMatch(await saved.textContent(),/large saved input/)
    await verifyLongJson(page,saved.locator('pre'),JSON.stringify(second,null,2))
  })
  await summary.press('Space')
  await json.locator('pre').waitFor()
  assert.equal(await json.locator('pre').textContent(),text)
  await page.getByRole('button',{name:'Choose a saved run',exact:true}).click()
  await page.getByRole('menuitem',{name:/^Small saved input/}).click()
  await page.locator('.report-strip').getByText('Small saved input',{exact:true}).waitFor()
  assert.equal(await page.locator('pre').count(),0)
  await facts.locator('summary').first().press('Enter')
  await summary.press('Enter')
  assert.equal(await json.locator('pre span').count(),0)
  const small = JSON.parse(await json.locator('pre').textContent())
  assert.equal(small.task.processes[0].stdin.value,'small saved input')
  assert.doesNotMatch(await page.locator('main').textContent(),/large saved input/)

  const after = await session()
  assert.deepEqual(after.workspace,before.workspace)
  assert.equal(after.live,null)
  assert.equal(after.history.length,before.history.length+2)
  console.log('Kept saved report and process JSON out of the page until opened, across samples and reports')
}
