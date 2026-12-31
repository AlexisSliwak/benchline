import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifySettingsQol() {
  return exercise(async ctx=>{
    const {data,session,button,click,field,dialog,check,pick}=ctx
    // Equal values can still be pinned. An older task without an overrides list keeps all run options.
    const {workspace}=await session()
    const task={...workspace.tasks[0],options:workspace.prefs.defaults}
    workspace.tasks=[
      {...task,id:'follows',name:'Inherited options',overrides:[]},
      {...task,id:'custom',name:'Custom options',overrides:['iterations'],preview:false},
      {...task,id:'legacy',name:'Legacy options',overrides:undefined,preview:true}
    ]
    workspace.current='follows'
    await ctx.page.evaluate(value=>window.benchline.save(value),workspace)
    await ctx.close()
    const at=Date.UTC(2025,6,3,16)
    await writeFile(join(data,'diagnostic-events.json'),JSON.stringify([
      ...Array.from({length:250},(_,i)=>({at:at+i,event:'saved',reason:'ok'})),
      {at:at+250,event:'recovered',reason:'ok'},
      {at:at+251,event:'failed',reason:'ok'},
      {at:at+252,event:'write',reason:'storage'}
    ]))
    await ctx.launch()
    const {page,app}=ctx
    const before=await session()
    await app.evaluate(({BrowserWindow,clipboard})=>{
      globalThis.copied=[]
      clipboard.writeText=text=>{
        if (globalThis.denyCopy) throw Error('Clipboard unavailable')
        globalThis.copied.push(text)
      }
      const win=BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(()=>innerWidth===720 && innerHeight===540)
    const copied=()=>app.evaluate(()=>globalThis.copied)
    const focused=el=>el.evaluate(node=>node===document.activeElement)
    const fits=async()=>{
      const spills=await dialog().evaluate(root=>[...root.querySelectorAll(
        '.modal-top, .modal-actions, nav, .settings-content, .settings-matches, [role=listbox], .defaults-review, .help, .diagnostic-log'
      )].filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className || el.tagName))
      assert.deepEqual(spills,[],'Settings and help fit at 720×540')
    }
    const search=field('Search settings')
    const results=dialog().getByRole('listbox',{name:'Matching settings'})
    const jump=async query=>{
      await search.fill(query)
      await results.getByRole('option').first().waitFor()
      await search.press('Enter')
      await results.waitFor({state:'hidden'})
    }

    await click('Settings')
    await check('Compact layout').click()
    await page.keyboard.press('Control+f')
    assert.ok(await focused(search))
    await search.fill('missing setting')
    await dialog().getByText(/No matching settings/).waitFor()
    await search.press('Escape')
    assert.equal(await search.inputValue(),'')
    assert.equal(await check('Compact layout').getAttribute('aria-checked'),'true')
    await search.fill('notifications')
    await search.press('ArrowDown')
    assert.match(await results.getByRole('option',{selected:true}).innerText(),/Runs with errors/)
    await fits()
    await search.press('Enter')
    assert.ok(await focused(check('Runs with errors')))
    assert.equal(await check('Runs with errors').getAttribute('aria-checked'),'true','Finding a switch must not toggle it')

    await jump('task overrides')
    const review=dialog().locator('.defaults-review')
    assert.ok(await focused(review.locator('summary')))
    await page.keyboard.press('Enter')
    await review.getByText('Follows all defaults').waitFor()
    await field('Iterations').fill('7')
    await field('Warmups').fill('4')
    await check('Save output previews').click()
    await review.getByText('2 of 3 tasks will change').waitFor()
    const row=name=>review.getByRole('listitem').filter({hasText:name})
    assert.match(await row('Inherited options').innerText(),/Iterations 20 → 7.*Warmups 2 → 4.*Output previews on → off/)
    assert.equal(await row('Custom options').locator('div').filter({hasText:'Will change'}).innerText(),'Will change Warmups 2 → 4')
    assert.match(await row('Custom options').innerText(),/Overrides.*Iterations 20.*Output previews off/)
    assert.doesNotMatch(await row('Legacy options').innerText(),/Will change/)
    await field('Filter tasks by name').fill('options CUSTOM')
    assert.equal(await review.getByRole('listitem').count(),1)
    await fits()
    await field('Iterations').fill('0')
    await search.fill('updates')
    await click('Save changes',dialog())
    await dialog().getByRole('alert').filter({hasText:'10,000 iterations'}).waitFor()
    assert.equal(await search.inputValue(),'')
    assert.equal(await field('Warmups').inputValue(),'4')
    await field('Iterations').fill('7')

    await jump('Ctrl+K')
    const binding=field('Find a task or run')
    assert.ok(await focused(binding))
    await binding.press('Control+f')
    assert.ok(await focused(binding),'The shortcut recorder may bind Ctrl+F')
    await search.fill('Ctrl+K')
    await dialog().getByText(/No matching settings/).waitFor()
    await jump('control f')
    assert.ok(await focused(binding),'Search follows unsaved key bindings')
    await jump('nightly')
    assert.ok(await focused(field('Release channel')))
    assert.equal(await field('Release channel').inputValue(),'stable')
    await jump('automatic downloads')
    assert.ok(await check('Automatic downloads').isDisabled())
    assert.equal(await check('Automatic update checks').getAttribute('aria-checked'),'false')
    await jump('restore workspace')
    assert.ok(await focused(button('Restore workspace')))
    assert.equal(await dialog().getByText('Restore canceled.').count(),0)
    await click('Cancel',dialog())
    await dialog().waitFor({state:'hidden'})
    const canceled=await session()
    assert.deepEqual(canceled.workspace,before.workspace)
    assert.deepEqual(canceled.updates,before.updates)
    assert.equal(canceled.live,null)

    await click('Settings')
    await search.fill('find a task')
    await results.getByRole('option',{name:/Find a task or run/}).click()
    await binding.press('Control+j')
    await click('Save changes',dialog())
    await dialog().waitFor({state:'hidden'})
    assert.equal((await session()).workspace.prefs.shortcuts.search,'Mod+J')
    await click('Help & shortcuts')
    const help=field('Search help')
    await help.fill('range Generate')
    await dialog().getByText(/In Variables,.*Generate range/).waitFor()
    await dialog().getByText(/Create variants.*Generate range/).waitFor()
    assert.equal(await dialog().getByText('Read the results').count(),0)
    for (const [query,text] of [
      ['setup changes',/Compare setup with a saved run/],
      ['planned warmup',/Run one iteration/],
      ['saved execution',/Review sample run/],
      ['baseline history',/Save as baseline/],
      ['share TSV',/Share comparison/]
    ]) {
      await help.fill(query)
      await dialog().getByText(text).waitFor()
    }
    await click('Clear help search')
    assert.ok(await focused(help))
    await click('Shortcuts',dialog())
    await help.fill('Ctrl+J')
    assert.deepEqual(await dialog().locator('dt').allTextContents(),['Find a task or run'])
    await help.fill('Ctrl+K')
    await dialog().getByText(/No matching shortcuts/).waitFor()
    await help.fill('Ctrl+E')
    assert.deepEqual(await dialog().locator('dt').allTextContents(),[],'E and Enter are different keys')
    await help.fill('Ctrl+Enter')
    assert.deepEqual(await dialog().locator('dt').allTextContents(),['Run benchmark'])
    await help.press('Escape')
    await fits()

    await click('Report a bug or suggest a feature')
    await field('Feedback title').fill('An unusually long draft')
    await field('Feedback details').fill('password=private-value '+'界'.repeat(300))
    assert.ok(await button('Open draft on GitHub').isDisabled())
    await dialog().locator('summary').click()
    const draft=await dialog().locator('pre').textContent()
    assert.doesNotMatch(draft,/private-value|Recent local diagnostics/)
    assert.deepEqual(await copied(),[])
    await click('Copy draft')
    await dialog().getByText('Copied.').waitFor()
    assert.deepEqual(await copied(),[draft])
    assert.deepEqual(await app.evaluate(()=>globalThis.testLinks),[])
    await click('Cancel',dialog())

    await click('Settings')
    await jump('diagnostics events')
    const events=dialog().getByRole('log')
    await dialog().getByText('250 events',{exact:true}).waitFor()
    const filter=field('Filter local events')
    assert.ok(await focused(filter))
    await click('Problems only')
    await dialog().getByText('3 of 250 events').waitFor()
    assert.match(await events.innerText(),/Session recovery/)
    assert.match(await events.innerText(),/Benchmark completed with errors/)
    await filter.fill(new Date(at+251).toISOString())
    await dialog().getByText('1 of 250 events').waitFor()
    assert.match(await events.innerText(),/Benchmark completed with errors/)
    await filter.fill('storage save')
    await dialog().getByText('1 of 250 events').waitFor()
    await fits()
    assert.equal((await copied()).length,1)
    await click('Copy shown')
    await dialog().getByText('Copied 1 event.').waitFor()
    const one=new Date(at+252).toISOString()+'  Could not save changes · Insufficient storage'
    assert.equal((await copied()).at(-1),one)
    const path=join(data,'events.txt')
    await pick(path)
    await click('Export full log')
    await dialog().getByText('Diagnostic log saved.').waitFor()
    const full=await readFile(path,'utf8')
    assert.ok(full.includes(one))
    assert.match(full,/Preferences saved/)
    assert.doesNotMatch(full,/private-value|Checking for updates/)
    await filter.fill('no event matches')
    await events.getByText('No matching events.').waitFor()
    assert.ok(await button('Copy shown').isDisabled())
    await filter.press('Escape')
    await click('Refresh')
    await dialog().getByText('3 of 250 events').waitFor()
    assert.equal(await button('Problems only').getAttribute('aria-pressed'),'true')
    await app.evaluate(()=>{globalThis.denyCopy=true})
    await click('Copy shown')
    const manual=field('Events to copy')
    await manual.waitFor()
    assert.equal(await manual.inputValue(),[one,new Date(at+251).toISOString()+'  Benchmark completed with errors',
      new Date(at+250).toISOString()+'  Session recovery'].join('\n'))
    assert.equal((await copied()).length,2)
    await click('Cancel',dialog())
    assert.equal((await session()).live,null)
  },{isolatedReleases:true})
}
