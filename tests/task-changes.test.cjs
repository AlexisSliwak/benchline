const { test } = require('node:test')
const assert = require('node:assert/strict')
const { newTask, newProcess, newRule } = require('../dist/shared/model')
const { taskChanges } = require('../dist/shared/taskChanges')

function fixture() {
  const task = newTask('Sort')
  task.variables = [{key:'size',value:'10\n20',cycle:true}]
  task.processes = ['a','b'].map((id,i) => ({
    ...newProcess(i), id, name:id, command:'sort', args:[id,'{{size}}']
  }))
  return task
}

test('selection, presentation and the source of identical effective options leave results in place', () => {
  const saved = fixture()
  const task = structuredClone(saved)
  task.processes[0].selected = false
  task.processes[1].color = '#123456'
  task.icon = 'sort'
  task.overrides = Object.keys(task.options)
  task.measurements = []
  assert.deepEqual(taskChanges(task,saved),{changed:false,edited:new Set()})
})

test('imported object key order is irrelevant but command argument order matters', () => {
  const saved = fixture()
  const task = structuredClone(saved)
  task.options = {units:task.options.units,...task.options}
  task.processes[0] = {args:task.processes[0].args,...task.processes[0]}
  assert.deepEqual(taskChanges(task,saved),{changed:false,edited:new Set()})
  task.processes[0].args.reverse()
  assert.deepEqual(taskChanges(task,saved).edited,new Set(['a']))
})

test('changing a shared setting affects every saved process, including later cycle values', () => {
  const saved = fixture()
  for (const patch of [
    {name:'Renamed'}, {cwd:'folder'}, {input:{type:'text',value:'first'}},
    {variables:[{key:'size',value:'10\n30',cycle:true}]}, {checks:[newRule('nonempty')]},
    {options:{...saved.options,timeoutMs:999}}, {preview:false},
    {measurements:[{id:'n',name:'Count',unit:'',format:'number',source:'stdout',selector:'',min:'',max:''}]}
  ]) {
    assert.deepEqual(taskChanges({...saved,...patch},saved),{changed:true,edited:new Set(['a','b'])},Object.keys(patch)[0])
  }
})

test('process edits follow the recorded ID independently of order, additions and deletions', () => {
  const saved = fixture()
  const [a,b] = saved.processes
  for (const processes of [[b,a],[a],[b,{...a,id:'copy'}],[]]) {
    assert.deepEqual(taskChanges({...saved,processes},saved),{changed:true,edited:new Set()})
  }
  for (const patch of [
    {name:'Renamed'}, {command:'new'}, {args:['b','42']}, {cwd:'tmp'}, {env:[{key:'N',value:'42'}]},
    {inheritEnv:false}, {stdin:{type:'text',value:'new'}}, {output:'stderr'}, {exitCodes:[0,1]},
    {output:'file',file:'result'}, {checks:[newRule('empty')]}
  ]) {
    const task = {...saved,processes:[{...b,...patch,selected:false},a]}
    assert.deepEqual(taskChanges(task,saved),{changed:true,edited:new Set(['b'])},Object.keys(patch)[0])
    assert.deepEqual(taskChanges(task,structuredClone(task)),{changed:false,edited:new Set()})
  }
})
