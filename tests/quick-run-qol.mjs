import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

export function verifyQuickRunQol() {
  return exercise(async ({app,page,session,data,dialog,click,button,pick}) => {
    await app.evaluate(({BrowserWindow}) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(720,540)
      win.setContentSize(720,540)
    })
    await page.waitForFunction(() => innerWidth === 720 && innerHeight === 540)
    const before = await session()
    const example = before.workspace.tasks.find(t => t.id === before.workspace.current)
    const path = join(data,'review.json')
    const calls = join(data,'quick-calls')
    const review = dialog()
    const load = async task => {
      await writeFile(path,JSON.stringify(task))
      await click('New task')
      await click('Import JSON')
      await review.getByText('Review imported task').waitFor()
    }
    await pick(path)
    const noOverflow = () => review.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight &&
      [...el.querySelectorAll('.modal-actions,.modal-body,section,.review-finder,.once-status')].every(n => n.scrollWidth <= n.clientWidth))
    const command = `
      const fs = require('node:fs')
      const [name,phase,index,size] = process.argv.slice(1)
      fs.appendFileSync('quick-calls', [name,phase,index,size].join('|') + '\\n')
      if (name === 'Broken') { console.error('quick diagnostic'); process.exitCode = 7 }
      if (name === 'Waiting') {
        const timer = setInterval(() => { if (fs.existsSync('continue')) clearInterval(timer) }, 25)
      }
    `
    const process = {...example.processes[0],command:'{{node}}',args:['-e',command,'{{process}}','{{phase}}','{{iteration}}','{{size}}']}
    const task = {...example,name:'Quick checks',cwd:data,checks:[],preview:true,
      variables:[{key:'size',value:'first\nsecond',cycle:true}],
      options:{...example.options,order:'grouped',iterations:3,warmups:1,timeoutMs:30000}}
    const validator = {kind:'custom',source:'result',value:'{{tool}}',args:['--verify-sample'],extra:''}
    await load({...task,variables:[...task.variables,{key:'tool',value:'check-one\ncheck-two',cycle:true}],
      processes:Array.from({length:100},(_,i) => ({
        ...process,id:'probe-'+i,name:'Probe '+(i+1),selected:i!==99,
        command:i===96 ? 'x'.repeat(238)+'{{iteration}}' : process.command,
        checks:i===98 ? [validator] : [],env:i===97 ? [{key:'PROFILE',value:'private-sentinel'}] : []
      }))})
    const find = review.getByRole('searchbox',{name:'Find a command'})
    const focus = el => el.evaluate(node => node === document.activeElement)
    const current = review.locator('.review-columns article[aria-current=true]')
    await page.keyboard.press('Control+f')
    assert.ok(await focus(find))
    await find.fill('pRoBe 99')
    await current.getByText('Probe 99',{exact:true}).waitFor()
    assert.equal(await review.locator('.review-columns article').count(),100,'Finding must not hide other commands')
    await find.press('Enter')
    await current.getByText('Probe 99 only').waitFor()
    assert.ok(await current.locator('.review-program').evaluate(node => {
      const {top,bottom} = node.getBoundingClientRect()
      return ['section','.modal-body'].every(s => {
        const rect = node.closest(s).getBoundingClientRect()
        return top >= rect.top && bottom <= rect.bottom
      })
    }))
    await find.press('Shift+Enter')
    await current.getByText('Probe 99',{exact:true}).waitFor()
    await find.fill('private-sentinel')
    await review.getByText('No matches',{exact:true}).waitFor()
    await find.press('Escape')
    assert.equal(await find.inputValue(),'')
    const scope = review.getByRole('combobox',{name:'Find among'})
    await scope.selectOption({label:'Changing executables'})
    await current.getByText('Probe 97',{exact:true}).waitFor()
    await current.getByText(/Executable can change/).waitFor()
    await click('Next matching command',review)
    await current.getByText('check-one',{exact:true}).waitFor()
    await button('Focus command preview',review).press('Enter')
    assert.ok(await focus(current.locator('.review-program')))
    await page.keyboard.press('Tab')
    assert.ok(await focus(current.getByText(/Executable can change/)))
    await page.keyboard.press('Enter')
    await current.getByText(/check-two/).waitFor()
    await click('Previous matching command',review)
    await current.getByText('Probe 97',{exact:true}).waitFor()
    await scope.selectOption({label:'Environment overrides'})
    await current.getByText('Probe 98',{exact:true}).waitFor()
    assert.doesNotMatch(await review.textContent(),/private-sentinel|Probe 100/)
    assert.ok(await noOverflow())
    await click('Cancel',review)
    assert.deepEqual((await session()).workspace,before.workspace)
    assert.equal(existsSync(calls),false)

    await load({...task,input:{type:'file',value:'tools/check-{{iteration}}'},
      processes:['{{inputFile}}','{{input}}','static'].map((command,i)=>({
        ...process,id:'path-'+i,name:'File '+i,command,args:[]
      }))})
    await scope.selectOption({label:'Changing executables'})
    await current.getByText('File 0').waitFor()
    await current.getByText(/Executable can change/).press('Enter')
    await current.getByText(/tools\/check-\{\{iteration\}\}/).waitFor()
    await click('Next matching command',review)
    await current.getByText('File 1').waitFor()
    await click('Next matching command',review)
    await current.getByText('File 0').waitFor()
    await click('Cancel',review)
    assert.equal(existsSync(calls),false)

    await load({...task,processes:['Good','Broken','Waiting','Skipped'].map((name,i) =>
      ({...process,id:'test-'+i,name,selected:name!=='Skipped'}))})
    await find.fill('broken')
    await find.press('Enter')
    await find.press('Control+Enter')
    await click('Import task',review)
    await page.getByRole('heading',{name:task.name,exact:true}).waitFor()
    const imported = await session()
    assert.equal(existsSync(calls),false)
    const once = button('Run once')
    await once.press('Enter')
    await review.getByText('Running',{exact:true}).waitFor()
    await review.getByText('Failed',{exact:true}).waitFor()
    const retry = button('Run selection again',review)
    const edit = button('Edit process Broken',review)
    assert.equal(await retry.count(),0)
    assert.equal(await edit.count(),0)
    const failures = button('Failures only',review)
    await failures.press('Space')
    assert.equal(await failures.getAttribute('aria-pressed'),'true')
    assert.doesNotMatch(await review.innerText(),/Good|Waiting|Skipped/)
    await review.getByText(/^stderr ·/).press('Enter')
    await writeFile(join(data,'continue'),'')
    await retry.waitFor()
    assert.equal(await review.getByRole('status').innerText(),'2 passed · 1 failed')
    assert.ok(await noOverflow())
    await failures.click()
    await review.getByText('Good',{exact:true}).waitFor()
    await review.getByText('quick diagnostic',{exact:true}).waitFor()
    await failures.click()
    const batch = 'Good|measure|1|first\nBroken|measure|1|first\nWaiting|measure|1|first\n'
    await retry.press('Control+Enter')
    assert.equal(await readFile(calls,'utf8'),batch)
    await retry.press('Enter')
    await retry.waitFor()
    assert.equal(await readFile(calls,'utf8'),batch.repeat(2),'Repeat must include the whole selection, exactly once')
    assert.equal(await failures.getAttribute('aria-pressed'),'false')
    assert.equal(await review.locator('details[open]').count(),0)
    await edit.press('Enter')
    assert.equal(await review.getByRole('textbox',{name:'Process name',exact:true}).inputValue(),'Broken')
    await click('Cancel',dialog())
    await dialog().waitFor({state:'hidden'})
    assert.ok(await focus(once))
    const after = await session()
    assert.deepEqual(after.workspace,imported.workspace)
    assert.deepEqual(after.history,before.history)
    assert.equal(await readFile(calls,'utf8'),batch.repeat(2))

    await click('Run history',page.locator('aside'))
    await page.locator('.history-name').first().click()
    const rerun = button('Run again')
    await rerun.click()
    await find.fill(await review.locator('.review-columns article strong').last().innerText())
    await find.press('Enter')
    await find.press('Control+Enter')
    await find.press('Escape')
    await find.press('Escape')
    await review.waitFor({state:'hidden'})
    assert.ok(await focus(rerun))
    assert.equal((await session()).live,null)
    assert.deepEqual((await session()).history,before.history)
    assert.doesNotMatch(JSON.stringify(await page.evaluate(() => window.benchline.diagnostics())),/private-sentinel|quick diagnostic|quick-calls/)
    console.log('Found commands without running them, isolated failures, repeated the selection and opened the failed setup')
  },{isolatedReleases:true})
}
