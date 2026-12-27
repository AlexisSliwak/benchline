import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

// Editing a single-line field must not lay out a long shared input again.
export async function verifyLongInput() {
  await exercise(async ctx => {
    const {page, click, dialog, field, session} = ctx
    const choose = name => click(name,dialog())
    const draft = async () => (await session()).draft
    const frames = () => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    const text = 'x'.repeat(3_700_000)+'\r\nend'
    await click('Configure')
    await choose('Input & variables')
    await dialog().getByRole('radiogroup',{name:'Shared input'}).getByRole('radio',{name:'Text'}).check()
    const cdp = await ctx.app.context().newCDPSession(page)
    // Durations of the layout passes Blink runs for an action, in milliseconds.
    const layouts = async action => {
      const events = []
      const collect = ({value}) => events.push(...value)
      cdp.on('Tracing.dataCollected',collect)
      await cdp.send('Tracing.start',{categories:'devtools.timeline',transferMode:'ReportEvents'})
      await action()
      await frames()
      const done = new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve))
      await cdp.send('Tracing.end')
      await done
      cdp.off('Tracing.dataCollected',collect)
      return events.filter(e=>e.name==='Layout' && e.ph==='X').map(e=>e.dur/1000)
    }
    // Laying out the long text once is the reference cost on this machine.
    const reference = Math.max(...await layouts(()=>field('Input text').evaluate((el,value)=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,value)
      el.dispatchEvent(new Event('input',{bubbles:true}))
    },text)))
    await field('Input line endings').selectOption('crlf')
    await frames()
    assert.equal((await draft()).task.input.value,text)
    // Positions within the scrolling dialog content, since focus may scroll it.
    const geometry = () => page.evaluate(()=>{
      const body = document.querySelector('.task-editor .modal-body')
      const origin = body.getBoundingClientRect()
      const box = el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return {x:x-origin.x,y:y-origin.y+body.scrollTop,width,height}
      }
      const input = document.querySelector('textarea[aria-label="Input text"]')
      return {
        input:{...box(input),scrollHeight:input.scrollHeight,scrollWidth:input.scrollWidth,scrollTop:input.scrollTop},
        fields:[...document.querySelectorAll('.task-editor input:not([type=radio])')].map(el=>[el.ariaLabel,box(el)])
      }
    })
    await choose('Add variable')
    const name = field('variable 2 name')
    const value = field('variable 1 value')
    assert.ok(await name.evaluate(el=>el===document.activeElement),'A new variable focuses its name')
    await page.keyboard.type('runs')
    const box = await field('variable 2 value').boundingBox()
    const touch = [{x:box.x+box.width/2,y:box.y+box.height/2}]
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:touch})
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await field('variable 2 value').evaluate(el=>new Promise((done,fail)=>{
      if (el===document.activeElement) return done()
      el.addEventListener('focus',()=>done(),{once:true})
      setTimeout(()=>fail(Error('A tap did not focus the value')),5000)
    }))
    await page.keyboard.type('3')
    await frames()
    const before = await geometry()
    assert.equal(before.input.scrollTop,0)
    for (const [label,height] of [['variable 2 name',37],['variable 1 value',37],['Working directory',35]])
      assert.equal(before.fields.find(([l])=>l===label)[1].height,height,label+' keeps its height')

    const directory = field('Working directory')
    await directory.fill('/srv')
    const fields = [[name,'runs','abc'],[value,'600000','123'],[directory,'/srv','/ab']]
    for (const [input,original,typed] of fields) {
      await input.focus()
      const ring = await input.evaluate(el=>getComputedStyle(el.closest('.value-field') ?? el).boxShadow)
      assert.notEqual(ring,'none','Focused fields keep their focus ring')
      await input.press('End')
      // Measuring the long text again costs about as much as the reference.
      const costs = []
      for (const key of typed) costs.push(Math.max(0,...await layouts(()=>page.keyboard.type(key))))
      costs.sort((a,b)=>a-b)
      assert.ok(costs[1] < reference/20,'Typing in '+await input.getAttribute('aria-label')+' should lay out only that field, saw '+costs+' ms against '+reference+' ms')
      assert.equal(await input.inputValue(),original+typed)
      for (const _ of typed) await input.press('Backspace')
      assert.equal(await input.inputValue(),original)
    }
    // Native editing still works inside the contained field.
    await value.focus()
    await value.evaluate(el=>el.setSelectionRange(1,1))
    await page.keyboard.type('2')
    assert.equal(await value.inputValue(),'6200000')
    assert.deepEqual(await value.evaluate(el=>[el.selectionStart,el.selectionEnd]),[2,2])
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('v'.repeat(5000))
    await frames()
    const scrolled = await value.evaluate(el=>({scrollLeft:el.scrollLeft,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth}))
    assert.ok(scrolled.scrollWidth>scrolled.clientWidth && scrolled.scrollLeft>0,'A long value scrolls inside its field')
    const after = await geometry()
    assert.deepEqual(after,before,'Editing fields leaves the shared input and every field in place')
    assert.equal((await draft()).task.input.value,text)

    // Growing the variable editor can make Chromium recompute the scroll
    // container width and wrap the unchanged input a second time.
    const toggles=[]
    for (let i=0;i<3;i++) {
      const costs=await layouts(()=>choose('Cycle values for variable 1'))
      toggles.push(Math.max(0,...costs))
    }
    toggles.sort((a,b)=>a-b)
    assert.ok(toggles[1]<Math.max(20,reference/20),
      'Switching input modes should lay out only the changed controls, saw '+toggles+' ms against '+reference+' ms')
    assert.deepEqual((await geometry()).input,before.input,'Switching a variable to a list keeps shared input in place')
    await field('Values for variable 1').fill('1\n2')
    await choose('Cycle values for variable 1')
    assert.equal(await field('Values for variable 1').inputValue(),'1\n2','Multiline values stay in a text area')
    await field('Values for variable 1').fill('800')
    await choose('Save changes')
    await page.getByRole('dialog').waitFor({state:'hidden'})
    const saved = (await session()).workspace.tasks.find(task=>task.name==='Sorting algorithms')
    assert.equal(saved.input.value,text)
    assert.equal(saved.cwd,'/srv')
    assert.deepEqual(saved.variables.map(({key,value})=>[key,value]),[['size','800'],['runs','3']])
    await click('Configure')
    await choose('Input & variables')
    assert.equal(await field('variable 1 value').inputValue(),'800')
    assert.equal(await field('Input text').evaluate(el=>el.value.length),text.length-1)
    await choose('Cancel')
    console.log('Verified contained single-line edits beside a long shared input')
  }, {isolatedReleases:true})
}
