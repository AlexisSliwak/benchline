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
const unchanged = {changed:false,edited:new Set()}
const rename = (task,id,name) => ({...task,processes:task.processes.map(p => p.id===id ? {...p,name} : p)})

test('selection, presentation and the source of identical effective options leave results in place', () => {
  const saved = fixture()
  const task = structuredClone(saved)
  task.processes[0].selected = false
  task.processes[1].color = '#123456'
  task.icon = 'sort'
  task.overrides = Object.keys(task.options)
  task.measurements = []
  assert.deepEqual(taskChanges(task,saved,false),unchanged)
})

test('names and output previews do not change execution unless a run variable reads the name', () => {
  const saved = fixture()
  for (const task of [{...saved,name:'Renamed'}, rename(saved,'a','Renamed'), {...saved,preview:false}, {...saved,preview:true}]) {
    assert.deepEqual(taskChanges(task,saved,false),unchanged)
    assert.deepEqual(taskChanges(task,saved,true),unchanged)
  }
  // Two identical processes, as in a reported false positive, keep both measurements.
  const twins = newTask('True')
  twins.processes = ['a','b'].map((id,i) => ({...newProcess(i),id,name:id,command:'/usr/bin/true'}))
  assert.deepEqual(taskChanges({...rename(twins,'b','Renamed'),name:'Twins'},twins,false),unchanged)
})

test('a rename changes only the processes whose expanded fields read that name', () => {
  const saved = fixture()
  const [a,b] = saved.processes
  const custom = {...newRule('custom'),value:'check',args:['{{task}}']}
  const cases = [
    [{...saved,processes:[{...a,args:['{{task}}']},b]}, ['a'], []],
    [{...saved,cwd:'runs/{{task}}'}, ['a','b'], []],
    [{...saved,input:{type:'file',value:'{{task}}.txt'}}, ['a','b'], []],
    [{...saved,checks:[{...newRule('exact'),expand:true,value:'{{process}}'}]}, [], ['a']],
    [{...saved,processes:[a,{...b,checks:[custom]}]}, ['b'], []],
    [{...saved,processes:[{...a,env:[{key:'NAME',value:'{{process}}'}]},b]}, [], ['a']],
    [{...saved,processes:[{...a,stdin:{type:'file',value:'{{process}}.in'}},b]}, [], ['a']],
    [{...saved,processes:[{...a,output:'file',file:'{{process}}.out'},b]}, [], ['a']],
    [{...saved,processes:[{...a,checks:[{...newRule('reference'),value:'{{process}}.ref'}]},b]}, [], ['a']]
  ]
  for (const [setup,byTask,byProcess] of cases) {
    const label = byTask + '/' + byProcess
    assert.deepEqual(taskChanges({...setup,name:'Renamed'},setup,false).edited,new Set(byTask),label)
    assert.deepEqual(taskChanges(rename(setup,'a','Renamed'),setup,false).edited,new Set(byProcess),label)
    assert.equal(taskChanges(rename(setup,'a','Renamed'),setup,false).changed,byProcess.length > 0,label)
  }
})

test('literal braces and escaped tokens follow the runner', () => {
  const saved = fixture()
  const [a,b] = saved.processes
  for (const p of [
    {...a,stdin:{type:'text',value:'{{process}}'}},
    {...a,checks:[{...newRule('exact'),value:'{{process}}'}]},
    {...a,output:'stdout',file:'{{process}}'},
    {...a,args:['\\{{process}}']}
  ]) {
    const setup = {...saved,variables:[{key:'label',value:'{{task}}'}],processes:[p,b]}
    assert.deepEqual(taskChanges({...rename(setup,'a','Renamed'),name:'Renamed'},setup,false),unchanged)
  }
  // Windows expands an escaped token after a literal backslash. The cached scan follows the platform.
  const setup = {...saved,processes:[{...a,args:['C:\\{{process}}']},b]}
  const task = rename(setup,'a','Renamed')
  assert.deepEqual(taskChanges(task,setup,true).edited,new Set(['a']))
  assert.deepEqual(taskChanges(task,setup,false),unchanged)
  assert.deepEqual(taskChanges(task,setup,true).edited,new Set(['a']))
})

test('imported object key order is irrelevant but command argument order matters', () => {
  const saved = fixture()
  const task = structuredClone(saved)
  task.options = {units:task.options.units,...task.options}
  task.processes[0] = {args:task.processes[0].args,...task.processes[0]}
  assert.deepEqual(taskChanges(task,saved,false),unchanged)
  task.processes[0].args.reverse()
  assert.deepEqual(taskChanges(task,saved,false).edited,new Set(['a']))
})

test('changing a shared setting affects every saved process, including later cycle values', () => {
  const saved = fixture()
  for (const patch of [
    {cwd:'folder'}, {input:{type:'text',value:'first'}},
    {variables:[{key:'size',value:'10\n30',cycle:true}]}, {checks:[newRule('nonempty')]},
    {options:{...saved.options,timeoutMs:999}},
    {measurements:[{id:'n',name:'Count',unit:'',format:'number',source:'stdout',selector:'',min:'',max:''}]}
  ]) {
    assert.deepEqual(taskChanges({...saved,...patch},saved,false),{changed:true,edited:new Set(['a','b'])},Object.keys(patch)[0])
  }
})

test('process edits follow the recorded ID independently of order, additions and deletions', () => {
  const saved = fixture()
  const [a,b] = saved.processes
  for (const processes of [[b,a],[a],[b,{...a,id:'copy'}],[]]) {
    assert.deepEqual(taskChanges({...saved,processes},saved,false),{changed:true,edited:new Set()})
  }
  for (const patch of [
    {command:'new'}, {args:['b','42']}, {cwd:'tmp'}, {env:[{key:'N',value:'42'}]},
    {inheritEnv:false}, {stdin:{type:'text',value:'new'}}, {output:'stderr'}, {exitCodes:[0,1]},
    {output:'file',file:'result'}, {checks:[newRule('empty')]}, {name:'Renamed',args:['{{process}}']}
  ]) {
    const task = {...saved,processes:[{...b,...patch,selected:false},a]}
    assert.deepEqual(taskChanges(task,saved,false),{changed:true,edited:new Set(['b'])},Object.keys(patch)[0])
    assert.deepEqual(taskChanges(task,structuredClone(task),false),unchanged)
  }
})
