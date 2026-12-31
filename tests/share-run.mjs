import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exercise } from './app-driver.mjs'

const item = 'Share Markdown summary'

export function verifyShareRun() {
  return exercise(async ctx => {
    const {app,page,button,click,dialog,session,data,pick} = ctx
    // Stand in for the clipboard. These checks must never read or replace the real one.
    await app.evaluate(({clipboard}) => {
      globalThis.copied = []
      clipboard.writeText = async text => {
        if (globalThis.denyCopy) throw Error('Clipboard unavailable.')
        globalThis.copied.push(text)
      }
    })
    const copied = () => app.evaluate(() => globalThis.copied)
    for (const invalid of ['',42,null,{},'a\0b','x'.repeat(65537)]) {
      await assert.rejects(page.evaluate(value=>window.benchline.copyText(value),invalid))
    }
    assert.deepEqual(await copied(),[])
    const preview = page.getByLabel('Markdown summary',{exact:true})
    const names = page.getByRole('switch',{name:'Include process names',exact:true})
    const columns = dialog().getByRole('group',{name:'Optional columns'})
    const [median,p95,range,variation] = ['Median','95th percentile','Min–max','Variation'].map(
      name => columns.getByRole('checkbox',{name,exact:true}))
    const picker = button('Choose a saved run')
    const status = dialog().getByRole('status')
    const text = () => preview.inputValue()
    const focused = locator => locator.evaluate(el => el === document.activeElement)
    const resize = async (w,h) => {
      await app.evaluate(({BrowserWindow},[w,h]) => {
        const window = BrowserWindow.getAllWindows()[0]
        window.setMinimumSize(720,540)
        window.setContentSize(w,h)
      },[w,h])
      await page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h,[w,h])
    }
    const share = async () => {
      await picker.click()
      await page.getByRole('menuitem',{name:item,exact:true}).click()
      await dialog().waitFor()
    }
    await page.locator('.line-plot').waitFor()
    const before = await session()

    // The whole workflow works from the keyboard, and only Copy copies.
    await picker.focus()
    await page.keyboard.press('Enter')
    const choice = page.getByRole('menuitem',{name:item,exact:true})
    await choice.waitFor()
    for (let i = 0; i < 12 && !await focused(choice); i++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.getByRole('dialog',{name:item}).waitFor()
    const safe = await text()
    assert.match(safe,/^\*\*Benchline example data\*\* · Completed · 88\/88 executions passed\n/)
    assert.deepEqual(safe.match(/Process \d/g),['Process 1','Process 2','Process 3','Process 4'])
    assert.doesNotMatch(safe,/Sort|sort|Status/)
    for (const shortcut of ['Control+Enter','Control+h','Control+k','Control+n']) await page.keyboard.press(shortcut)
    assert.equal(await page.getByRole('dialog').count(),1,'App shortcuts must not act behind the dialog')
    assert.equal((await session()).live,null)
    for (let i = 0; i < 6 && !await focused(names); i++) await page.keyboard.press('Tab')
    await page.keyboard.press('Space')
    const named = await text()
    assert.match(named,/\| `Radix Sort` +\| +55\.80 ± 1\.90 \|/)
    assert.deepEqual(await copied(),[],'Opening and changing the preview must not copy it')
    for (let i = 0; i < 6 && !await focused(button('Copy Markdown')); i++) await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await status.getByText('Copied',{exact:true}).waitFor()
    assert.deepEqual(await copied(),[named],'The copied text must match the preview exactly')
    await names.click()
    assert.equal(await text(),safe)
    assert.equal(await status.innerText(),'','A changed preview has not been copied')
    for (const option of [variation,range,p95,median]) {
      await page.keyboard.press('Shift+Tab')
      assert.ok(await focused(option))
      await page.keyboard.press('Space')
    }
    const tailored = await text()
    assert.match(tailored,/\| +P95 \(ms\) \| +Variation \| +Samples \| +Relative \|/)
    assert.doesNotMatch(tailored,/Median|Min–max|Sort|sort/)
    assert.deepEqual(await copied(),[named],'Changing columns must not copy anything')
    await click('Copy Markdown')
    await status.getByText('Copied',{exact:true}).waitFor()
    assert.deepEqual(await copied(),[named,tailored])
    await columns.getByText('Median',{exact:true}).click()
    assert.match(await text(),/Median \(ms\)/)
    assert.equal(await status.innerText(),'','Changing columns invalidates the copy confirmation')
    await page.keyboard.press('Escape')
    await dialog().waitFor({state:'hidden'})
    assert.ok(await focused(picker),'Closing must return to the menu button')

    // When the native clipboard fails, keep the preview available to copy by hand.
    await app.evaluate(() => { globalThis.denyCopy = true })
    await share()
    assert.equal(await names.getAttribute('aria-checked'),'false','Names must be private each time')
    assert.equal(await text(),safe,'Opening a new summary restores the default columns')
    await click('Copy Markdown')
    await status.getByText(/The text is selected\. Press Ctrl C to copy it\./).waitFor()
    const selection = () => preview.evaluate(el => [document.activeElement === el,el.selectionStart,el.selectionEnd])
    assert.deepEqual(await selection(),[true,0,safe.length])
    assert.deepEqual(await copied(),[named,tailored])
    // A synthetic event reports the manual copy without touching the clipboard.
    const manual = () => preview.evaluate(el => { el.dispatchEvent(new ClipboardEvent('copy',{bubbles:true})) })
    await preview.evaluate(el => el.setSelectionRange(0,5))
    await manual()
    await status.getByText(/The text is selected/).waitFor()
    await click('Copy Markdown')
    await status.getByText(/The text is selected/).waitFor()
    assert.deepEqual(await selection(),[true,0,safe.length])
    await manual()
    await status.getByText('Copied',{exact:true}).waitFor()
    await preview.press('x')
    assert.equal(await text(),safe,'The preview is read-only')
    // A late refusal must not claim or select text that has changed since.
    await app.evaluate(({clipboard}) => {
      const {writeText} = clipboard
      clipboard.writeText = () => new Promise((_,refuse) => {
        globalThis.refuse = () => { clipboard.writeText = writeText; refuse(new Error('Too late')) }
      })
    })
    await click('Copy Markdown')
    await names.click()
    await app.evaluate(() => globalThis.refuse())
    assert.equal(await status.innerText(),'')
    assert.ok(await focused(names))
    await click('Done')

    // From the full-screen chart, closing the summary keeps the chart open.
    await click('Expand chart')
    const chart = page.getByRole('dialog',{name:'Expanded chart'})
    await share()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog',{name:item}).waitFor({state:'hidden'})
    assert.ok(await chart.isVisible() && await focused(picker))
    await page.keyboard.press('Escape')
    await chart.waitFor({state:'hidden'})
    assert.deepEqual((await session()).workspace,before.workspace)
    assert.deepEqual((await session()).history,before.history)

    // Editing the task later must not change what the saved run says.
    await click('Edit Radix Sort setup')
    await page.getByLabel('Process name',{exact:true}).fill('Renamed later')
    await page.getByLabel('Argument 2',{exact:true}).fill('quick')
    await click('Save changes')
    await page.getByText(/Configuration changed/).waitFor()
    await share()
    assert.equal(await text(),safe)
    await names.click()
    assert.equal(await text(),named)
    await click('Done')

    const example = await page.evaluate(id => window.benchline.getRun(id),before.history.find(r => r.name === 'Sorting algorithms').id)
    const open = async (label,change) => {
      const run = {...structuredClone(example),label,example:false}
      change(run)
      const path = join(data,'report.json')
      await writeFile(path,JSON.stringify(run))
      await pick(path)
      await click('Settings')
      await click('Data & backups')
      await click('Import run report')
      await click('Add to history')
      await page.locator('.report-strip').getByText(label,{exact:true}).waitFor()
      await click('Export run')
      await page.getByRole('menuitem',{name:'Markdown · Summary',exact:true}).click()
      await dialog().waitFor()
      return run
    }
    const finish = async () => {
      await page.keyboard.press('Escape')
      await dialog().waitFor({state:'hidden'})
      assert.ok(await focused(button('Export run')))
    }
    const hostile = 'PRIVATE | @octocat <img src=x> [link](https://evil.example)\n| extra | row |'
    await open('PRIVATE label',run => {
      run.task.processes[0].name = hostile
      run.samples.filter(s => s.processId === run.task.processes[0].id).slice(0,3).forEach(s => { s.errors = ['PRIVATE error'] })
      run.failed = 3
    })
    const mixed = await text()
    assert.doesNotMatch(mixed,/PRIVATE|octocat|evil/)
    assert.match(mixed,/ · Completed · 88\/88 executions recorded · 3 failed\n/)
    assert.match(mixed,/\| Process 1 \|.*\| +19\/20 \| +— \| Warmup and iteration errors \|/)
    assert.match(mixed,/among the 3 processes that passed every execution\./)
    await resize(800,540)
    assert.ok(await preview.evaluate(box => {
      const style = getComputedStyle(box)
      const lines = box.value.split('\n').length
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      return box.scrollHeight <= lines * parseFloat(style.lineHeight) + padding + 2
    }),'The four-process summary should keep one table row per line in a small window')
    await p95.click()
    await variation.click()
    const detailed = await text()
    assert.doesNotMatch(detailed,/PRIVATE|octocat|evil/)
    assert.match(detailed,/\| Process 1 \|.*\| +19\/20 \| +— \| Warmup and iteration errors \|/)
    await p95.click()
    await variation.click()
    assert.equal(await text(),mixed)
    await resize(1280,800)
    await names.click()
    const row = '| `PRIVATE \\| @octocat <img src=x> [link](https://evil.example) \\| extra \\| row \\|` |'
    assert.equal((await text()).split('\n').filter(line => line.startsWith(row)).length,1)
    assert.equal((await text()).split('\n').length,mixed.split('\n').length)
    assert.equal(await dialog().locator('img,a').count(),0)
    await finish()

    await open('Stopped early',run => {
      run.state = 'stopped'
      run.samples.length = run.completed = 30
    })
    assert.match(await text(),/ · Stopped early · 30\/88 executions recorded\n/)
    assert.match(await text(),/This run is incomplete, so its processes are not compared\.$/)
    assert.doesNotMatch(await text(),/Relative|×/)
    await finish()

    // Every row stays reachable and the actions stay on screen, even with long names in a small window.
    await open('Many processes',run => {
      const [spec] = run.task.processes, sample = run.samples.find(s => !s.warmup)
      run.task.options = {...run.task.options,iterations:1,warmups:0}
      run.task.processes = Array.from({length:100},(_,i) => ({...spec,id:'p' + i,name:i + ' long process name'.repeat(6)}))
      run.samples = run.task.processes.map(p => ({...sample,processId:p.id,iteration:1}))
      Object.assign(run,{iterations:1,processes:100,total:100,completed:100,failed:0})
    })
    await names.click()
    assert.equal((await text()).match(/long process name` \|/g).length,100)
    await p95.click()
    await variation.click()
    for (const [w,h] of [[1280,800],[980,660],[720,540]]) {
      await resize(w,h)
      const problems = await dialog().evaluate(el => {
        const box = el.getBoundingClientRect(), text = el.querySelector('textarea'), body = el.querySelector('.modal-body')
        const inside = node => {
          const r = node.getBoundingClientRect()
          return r.left >= box.left && r.right <= box.right && r.bottom <= box.bottom && r.height > 0
        }
        return [
          box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth ? 'dialog off screen' : '',
          ...[...el.querySelectorAll('.modal-actions button,.modal-top button')].map(b => inside(b) ? '' : 'action cut off'),
          ...[...el.querySelectorAll('.summary-columns label')].map(label => inside(label) ? '' : 'column cut off'),
          ...[el,text,...el.querySelectorAll('.modal-body,.modal-actions')].map(n => n.scrollWidth > n.clientWidth ? 'scrolls sideways' : ''),
          body.scrollHeight > body.clientHeight ? 'dialog scrolls around the preview' : '',
          text.scrollHeight > text.clientHeight && text.clientHeight >= 120 ? '' : 'rows unreachable'
        ].filter(Boolean)
      })
      assert.deepEqual(problems,[],w + '×' + h)
    }
    await click('Copy Markdown')
    await status.getByText(/The text is selected/).waitFor()
    assert.deepEqual(await selection(),[true,0,(await text()).length])
    assert.ok(await status.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight))
    await finish()

    await click('Run history',page.locator('aside'))
    const historyRow = page.locator('.history-table tbody tr').filter({has:page.locator('.history-name[data-run="' + example.id + '"]')})
    const menu = historyRow.getByRole('button',{name:/Options for/})
    await menu.click()
    await page.getByRole('menuitem',{name:item,exact:true}).click()
    await preview.waitFor()
    assert.equal(await text(),safe,'The history menu must use the selected saved run')
    assert.ok(await preview.evaluate(el => el.scrollHeight <= el.clientHeight + 1),
      'The default four-process summary should fit at 720×540 without scrolling')
    await click('Done')
    assert.ok(await focused(menu))

    // A run that starts meanwhile must not replace the text under review.
    await click('JSON parsing',page.locator('aside'))
    await page.locator('.line-plot').waitFor()
    await share()
    const reviewed = await text()
    const {task,machine,previews,samples,...info} = await page.evaluate(id => window.benchline.getRun(id),
      before.history.find(r => r.name === 'JSON parsing').id)
    const send = event => app.evaluate(({BrowserWindow},event) => BrowserWindow.getAllWindows()[0].webContents.send('progress',event),event)
    const live = {...info,id:'live-test',example:false,completed:0}
    await send({type:'start',run:{...live,task,machine,previews,samples:[],state:'running',endedAt:null}})
    await page.locator('.progress-box').waitFor()
    assert.equal(await text(),reviewed)
    await send({type:'end',info:{...live,state:'stopped'}})
    await page.locator('.progress-box').waitFor({state:'hidden'})
    assert.equal(await text(),reviewed)
    await click('Done')

    assert.deepEqual(await copied(),[named,tailored])
    assert.equal((await session()).live,null)
    assert.equal((await session()).history.length,before.history.length + 3,'Sharing must not run or save anything')
    assert.deepEqual(await app.evaluate(() => globalThis.testLinks),[])
    console.log('Reviewed and copied private summaries by keyboard, by hand when blocked, and for failed, stopped, edited and long runs')
  },{isolatedReleases:true})
}
