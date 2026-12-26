import assert from 'node:assert/strict'
import { cp, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

// Seeds 60 saved runs, more than the 50 a query lists and far more than fit on screen.
// "alpha" matches 50 runs and "alp" 51, so the two queries sit on either side of the limit.
const name = i => 'Experiment ' + i + (i < 50 ? ' alpha' : i === 50 ? ' alpine' : ' beta')

export function verifySearch() {
  return exercise(async ctx => {
    const {data,launch,close,session,dialog} = ctx
    const runs = join(data,'workspace','runs')
    const [source] = await readdir(runs)
    const info = JSON.parse(await readFile(join(runs,source,'info.json'),'utf8'))
    await close()
    for (let i = 0; i < 62; i++) {
      const id = 'search-' + String(i).padStart(2,'0')
      await cp(join(runs,source),join(runs,id),{recursive:true})
      await writeFile(join(runs,id,'info.json'),JSON.stringify({...info,id,example:undefined,label:i<60 ? name(i) : 'Repeated label',startedAt:info.startedAt+1e7-i*60000}))
    }
    const page = await launch()
    await ctx.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1280,800))
    const saved = (await session()).history.length
    const input = page.getByLabel('Search tasks',{exact:true})
    const frame = () => page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
    const state = () => page.evaluate(()=>{
      const list = document.querySelector('.search-results'), field = document.querySelector('.search-modal input')
      const items = [...list.children], current = list.querySelector('.current'), cue = document.querySelector('.search-modal [role="status"]')
      const shown = el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)) }
      return {count:items.length,selected:items.indexOf(current),focused:items.indexOf(document.activeElement),field:document.activeElement===field,
        label:current?.querySelector('span').textContent.split(' · ').at(-1),visible:!!current&&shown(current),fieldVisible:shown(field),scroll:list.scrollTop,
        active:field.getAttribute('aria-activedescendant')===current?.id&&current?.getAttribute('aria-selected')==='true',
        options:items.filter(el=>el.getAttribute('role')==='option').length,expanded:field.getAttribute('aria-expanded'),
        cue:cue?.textContent,cueShown:!!cue&&shown(cue)&&!list.contains(cue)}
    })
    const find = async query => {
      await page.locator('.quick-search').click()
      await input.fill(query)
      await frame()
    }
    const press = async (key,times=1) => { for (let n = 0; n < times; n++) await page.keyboard.press(key); await frame() }
    // Opening a result saves the view asynchronously, so wait for the target to settle.
    const opens = async label => {
      await page.locator('.search-modal').waitFor({state:'hidden'})
      const id = (await session()).history.find(r=>r.label===label).id
      for (let n = 0; n < 40 && (await session()).view.target !== id; n++) await page.waitForTimeout(50)
      const {view} = await session()
      assert.deepEqual([view.page,view.target],['report',id],'Expected to open '+label)
      await page.locator('.facts').waitFor()
    }

    await find('Experiment')
    let s = await state()
    assert.deepEqual([s.count,s.options,s.selected,s.field,s.active,s.expanded],[50,50,0,true,true,'true'],'The result limit and the combobox semantics are kept')
    assert.deepEqual([s.cue,s.cueShown],['Showing 50 of 60 matching runs. Refine the search to see the others.',true])
    await press('ArrowDown',28)
    s = await state()
    assert.deepEqual([s.selected,s.field,s.visible,s.fieldVisible,s.active],[28,true,true,true,true],'Arrow keys reveal the selection and keep the query in view')
    await press('ArrowUp')
    s = await state()
    assert.deepEqual([s.label,s.visible],[name(27),true])
    await press('Enter')
    await opens(name(27))
    await find('')
    assert.equal((await state()).label,name(27),'The last opened report belongs in Recent even when more than six runs are newer')
    await press('Escape')
    await page.locator('.search-modal').waitFor({state:'hidden'})

    await find('alpha')
    s = await state()
    assert.deepEqual([s.count,s.cue],[50,undefined],'Exactly 50 matching runs are all listed without a cue')
    await input.fill('alp')
    await frame()
    s = await state()
    assert.deepEqual([s.count,s.cue,s.cueShown],[50,'Showing 50 of 51 matching runs. Refine the search to see the others.',true])
    await press('ArrowDown',30)
    await press('ArrowDown',30)
    s = await state()
    assert.deepEqual([s.selected,s.label,s.visible,s.cueShown],[49,name(49),true,true],'The selection stops at the last result, not at the cue')
    await input.fill('alpine')
    await frame()
    s = await state()
    assert.deepEqual([s.count,s.selected,s.scroll,s.label,s.visible,s.fieldVisible,s.active,s.cue],[1,0,0,name(50),true,true,true,undefined],'Refining shows a run beyond the limit')
    await input.fill('Experiment 1')
    await frame()
    s = await state()
    assert.deepEqual([s.count,s.selected,s.scroll,s.visible,s.fieldVisible,s.active],[11,0,0,true,true,true],'A new query shows its first result')
    await input.fill('Experiment')
    await press('ArrowDown',3)
    const box = await page.locator('.search-results').boundingBox()
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
    await page.mouse.wheel(0,1200)
    await page.waitForFunction(()=>document.querySelector('.search-results').scrollTop>600)
    await page.waitForTimeout(300)
    const scrolled = (await state()).scroll
    await page.mouse.move(box.x+box.width/2,box.y+30,{steps:5})
    await page.mouse.move(box.x+box.width/2,box.y+box.height-30,{steps:5})
    await frame()
    s = await state()
    assert.deepEqual([s.scroll,s.selected,s.field],[scrolled,3,true],'Hovering a manually scrolled list leaves it in place')
    const composing = key => input.evaluate((el,key)=>el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,isComposing:true})),key)
    await composing('ArrowDown')
    await composing('Enter')
    await frame()
    s = await state()
    assert.deepEqual([s.selected,(await dialog().count())],[3,1],'Keys that belong to an input method composition are ignored')
    await press('Escape')
    await page.locator('.search-modal').waitFor({state:'hidden'})

    await find('Experiment')
    await press('Tab')
    s = await state()
    assert.deepEqual([s.focused,s.selected,s.visible],[0,0,true])
    await press('ArrowDown')
    s = await state()
    assert.deepEqual([s.focused,s.selected],[1,1],'Arrow keys move focus with the highlight on a focused result')
    await press('ArrowUp',2)
    s = await state()
    assert.deepEqual([s.field,s.focused,s.selected,s.active,s.visible],[true,-1,0,true,true],'Up from the first result returns to the query')
    await composing('Enter')
    await page.keyboard.type(' none')
    await frame()
    s = await state()
    assert.deepEqual([await input.inputValue(),s.count,s.field],['Experiment none',0,true],'Editing resumes in the query')
    await press('Enter')
    await press('ArrowUp')
    await press('ArrowDown')
    s = await state()
    assert.deepEqual([s.field,s.selected,await dialog().locator('.note').innerText()],[true,-1,'No matching tasks or saved runs.'],'Keys without results do nothing')
    await input.fill('Experiment')
    await press('Tab')
    await press('ArrowDown',25)
    await press('ArrowUp')
    s = await state()
    assert.deepEqual([s.focused,s.selected,s.label,s.visible],[24,24,name(24),true])
    await press('Shift+Tab')
    s = await state()
    assert.deepEqual([s.focused,s.selected,s.visible],[23,23,true],'Tab order and the highlight agree')
    await press('Enter')
    await opens(name(23))

    await find('Experiment')
    await page.getByRole('option',{name:/Experiment 45 /}).click()
    await opens(name(45))
    await find('Experiment')
    await page.getByRole('button',{name:'Show more runs'}).click()
    await frame()
    s = await state()
    assert.deepEqual([s.count,s.field,s.selected,s.visible,s.label],[60,true,50,true,name(50)],'Reveal the next batch without retyping')
    await press('Enter')
    await opens(name(50))
    await find('Repeated label')
    const duplicates=await dialog().getByRole('option').allTextContents()
    assert.equal(duplicates.length,2)
    assert.notEqual(duplicates[0],duplicates[1],'Repeated labels need timestamps to identify each run')
    await press('Escape')
    const after = await session()
    assert.equal(after.history.length,saved)
    assert.ok(!after.live && !after.draft,'Searching never starts a benchmark or an edit')
    console.log('Search keeps the selected result visible and focused, opens what is shown and explains the run limit')
  })
}
