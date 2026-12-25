import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export async function verifyNumberRange() {
  await exercise(async ctx => {
    const {click, dialog, field, button, session, launch, capture} = ctx
    const {keyboard} = ctx.page
    const choose = name => click(name,dialog())
    const draft = async () => (await session()).draft
    const task = async () => (await session()).workspace.tasks.at(-1)
    const generator = () => ctx.page.getByRole('dialog',{name:'Generate range',exact:true})
    const opener = number => ctx.page.getByRole('button',{name:'Generate range for variable '+number,exact:true})
    const values = number => field('Values for variable '+number)
    const radio = name => generator().getByRole('radio',{name,exact:true})
    const preview = () => generator().locator('.range-preview').innerText()
    const alert = pattern => generator().getByRole('alert').getByText(pattern).waitFor()
    const active = locator => locator.evaluate(el=>el===document.activeElement)
    const enter = async (start,end,by,type='Step') => {
      await radio(type==='Step' ? 'Add a step' : 'Double or multiply').check()
      for (const [name,text] of [['Start',start],['End',end],[type,by]]) await field(name).fill(text)
    }
    const baseline = await session()
    const {iterations} = baseline.workspace.tasks[0].options

    await click('Edit Quick Sort setup')
    await choose('Variables')
    assert.equal(await opener(1).count(),0,'A single value has no range to fill')
    await choose('Cycle values for variable 1')
    const before = await draft()
    assert.deepEqual(before.taskVariables,[{key:'size',value:'600000',cycle:true}])
    await opener(1).click()
    assert.ok(await active(field('Start')))
    assert.equal(await generator().getByRole('alert').count(),0,'An empty form is not an error')
    await generator().getByText('Replaces 1 current value.',{exact:true}).waitFor()
    await enter('1','10','4')
    assert.equal(await preview(),'1, 5, 9')
    await generator().getByText('· 3 values',{exact:true}).waitFor()
    const tiny = '0.' + '0'.repeat(28)
    await enter(tiny+'1',tiny+'3',tiny+'1')
    assert.equal(await preview(),[1,2,3].map(n=>tiny+n).join(', '),'Keep the significant digits of each previewed value')
    await keyboard.press('Escape')
    await generator().waitFor({state:'detached'})
    assert.ok(await active(opener(1)),'Escape returns to the editor')
    await opener(1).click()
    assert.equal(await field('Start').inputValue(),'')
    for (const [range,message] of [[['1e6','2','1'],/Enter the start as a plain number/],[['1','5','0'],/other than 0/],
      [['1','5','-1'],/above 0 to count up/],[['0','9'.repeat(100),'1'],/too long/],[['0','8','2','Factor'],/above 0 to multiply/],
      [['8','1','2','Factor'],/below 1 to count down/]]) {
      await enter(...range)
      await alert(message)
      assert.ok(await button('Replace values',generator()).isDisabled())
      await field('End').press('Enter')
      assert.equal(await generator().count(),1,'Enter never applies an invalid range')
    }
    await click('Cancel',generator())
    assert.equal(await values(1).inputValue(),'600000')
    assert.deepEqual(await draft(),before,'Previews, errors and Cancel leave the typed values alone')

    await opener(1).click()
    await enter('0','0.5','0.1')
    await click('Replace values',generator())
    await generator().waitFor({state:'detached'})
    assert.ok(await active(opener(1)))
    assert.equal(await values(1).inputValue(),'0\n0.1\n0.2\n0.3\n0.4\n0.5')
    await values(1).press('ControlOrMeta+End')
    await keyboard.type('\nlast')
    assert.equal((await draft()).taskVariables[0].value,'0\n0.1\n0.2\n0.3\n0.4\n0.5\nlast','Generated lines stay editable')
    await choose('Revert')
    assert.equal(await field('variable 1 value').inputValue(),'600000')
    assert.equal(await draft(),undefined)

    await choose('Cycle values for variable 1')
    await opener(1).click()
    await enter('1','10000','1')
    assert.equal(await preview(),'1, 2, 3, 4, 5, 6, …, 10000')
    const partial = new RegExp('only the first '+iterations+' of 10000 values')
    await generator().getByText(partial).waitFor()
    await click('Replace values',generator())
    await dialog().getByText(partial).waitFor()
    await choose('Save changes')
    await ctx.page.getByRole('dialog').waitFor({state:'hidden'})
    const variables = async () => (await session()).workspace.tasks[0].variables
    const saved = await variables()
    assert.deepEqual(saved,[{key:'size',value:Array.from({length:10000},(_,i)=>i+1).join('\n'),cycle:true}])
    await click('Undo task edit')
    assert.deepEqual(await variables(),baseline.workspace.tasks[0].variables)
    await click('Redo task edit')
    assert.deepEqual(await variables(),saved)
    await click('Undo task edit')

    await ctx.page.locator('.new-task').click()
    await field('Task name').fill('Ranges')
    await field('Iterations').fill('4')
    await field('Warmups').fill('2')
    await choose('Input & variables')
    await choose('Add variable')
    await field('variable 1 name').fill('ratio')
    await choose('Cycle values for variable 1')
    await opener(1).click()
    assert.equal(await generator().getByText(/Replaces/).count(),0)
    await field('Start').fill('1')
    await keyboard.press('Tab')
    assert.ok(await active(field('End')))
    await keyboard.type('0.25')
    await field('Start').press('Shift+Tab')
    assert.ok(await active(radio('Add a step')))
    await keyboard.press('ArrowRight')
    assert.ok(await radio('Double or multiply').isChecked())
    assert.equal(await field('Factor').inputValue(),'2')
    await alert(/below 1 to count down/)
    await field('Factor').fill('0.5')
    assert.equal(await preview(),'1, 0.5, 0.25')
    await click('Use values',generator())
    await choose('Create task')
    await click('Add process')
    await field('Process name').fill('Print')
    await field('Executable').fill('{{node}}')
    for (const [i,arg] of ['-e','console.log(process.argv.slice(1).join())','{{ratio}}'].entries()) {
      await choose('Add argument')
      await field('Argument '+(i+1)).fill(arg)
    }
    await choose('Use variable')
    await choose('New variable')
    await field('variable 2 name').fill('size')
    await choose('Cycle values for variable 2')
    await opener(2).click()
    await enter('1024','65536','2','Factor')
    await generator().getByText(/only the first 4 of 7 values/).waitFor()
    await field('End').press('Enter')
    await generator().waitFor({state:'detached'})
    const doubled = '1024\n2048\n4096\n8192\n16384\n32768\n65536'
    assert.equal(await ctx.page.getByRole('dialog',{name:'New task variable',exact:true}).count(),1,'Enter fills the values without creating the variable')
    assert.equal(await values(2).inputValue(),doubled)
    assert.equal((await draft()).spec.args.length,3)
    await choose('Create and insert')
    await choose('size')
    await choose('Edit shared value')
    await opener(2).click()
    await enter('1','3','1')
    await click('Replace values',generator())
    assert.equal(await values(2).inputValue(),'1\n2\n3')
    await choose('Cancel')
    const ranges = [{key:'ratio',value:'1\n0.5\n0.25',cycle:true},{key:'size',value:doubled,cycle:true}]
    assert.deepEqual((await draft()).taskVariables,ranges,'Cancel restores the values from before the edit')
    await launch()
    await dialog().getByText(/Recovered unsaved changes/).waitFor()
    assert.deepEqual((await draft()).taskVariables,ranges)
    await choose('Add process')
    assert.deepEqual((await task()).variables,ranges)
    await click('Run benchmark')
    await ctx.page.locator('.process-table .status.good,.run-notice.failed').first().waitFor()
    const {id} = (await session()).history.find(run=>run.name==='Ranges')
    const run = await ctx.page.evaluate(id=>window.benchline.getRun(id),id)
    assert.equal(run.failed,0,JSON.stringify(run.samples.map(s=>s.errors)))
    assert.deepEqual(run.samples.map(s=>[s.warmup,s.stdout.text.trim()]),[[true,'1,1024'],[true,'0.5,2048'],
      [false,'1,1024'],[false,'0.5,2048'],[false,'0.25,4096'],[false,'1,8192']])

    await ctx.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setMinimumSize(720,540))
    for (const theme of ['dark','light']) {
      await click('Settings')
      await field('Appearance').selectOption(theme)
      await choose('Save changes')
      await click('Configure')
      await choose('Input & variables')
      await opener(2).click()
      for (const [w,h] of [[1366,885],[980,660],[720,540]]) {
        await ctx.app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(...size),[w,h])
        await ctx.page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h,[w,h])
        for (const [state,range] of Object.entries({
          values:['1024','65536','2','Factor'], long:['1'+'0'.repeat(99),'9'.repeat(100),'1'+'0'.repeat(98)], error:['0','9'.repeat(100),'1']
        })) {
          await enter(...range)
          const problems = await ctx.page.evaluate(()=>{
            const boxes = [...document.querySelectorAll('[role="dialog"]')]
            const panes = boxes.flatMap(box=>[box,...box.querySelectorAll('.modal-body,.variable-fields,.range-preview,.modal-actions')])
            return [...boxes.filter(box=>{
              const r = box.getBoundingClientRect()
              return r.top<0 || r.left<0 || r.bottom>innerHeight || r.right>innerWidth
            }),...panes.filter(el=>el.scrollWidth>el.clientWidth)].map(el=>el.className)
          })
          assert.deepEqual(problems,[],theme+' '+state+' at '+w+'×'+h)
          if (w===720 || state==='values') await capture('range-'+theme+'-'+state+'-'+w)
        }
      }
      await click('Cancel',generator())
      await opener(2).scrollIntoViewIfNeeded()
      await capture('range-button-'+theme)
      await choose('Cancel')
      await ctx.page.getByRole('dialog').waitFor({state:'hidden'})
    }
    console.log('Verified number ranges, exact steps, invalid and long lists, replacement, recovery, undo, warmups and narrow layouts')
  }, {isolatedReleases:true})
}
