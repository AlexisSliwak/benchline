const test = require('node:test')
const assert = require('node:assert/strict')
const { newTask,newProcess,newRule,variableValue } = require('../dist/shared/model')
const { benchmark,makeRun } = require('../dist/desktop/runner')
const { groupByInput } = require('../dist/shared/stats')
const { taskError } = require('../dist/shared/validate')

test('task variables cycle in lockstep for each selected process and restart after warmup',async()=>{
  const task = newTask('Size sweep')
  task.variables = [{key:'size',value:'4\n17\n29',cycle:true}]
  Object.assign(task.options,{iterations:5,warmups:1,order:'random'})
  task.checks = [newRule('same')]
  task.processes = [1,2,3].map(i => ({
    ...newProcess(i), name:'Test' + i, command:process.execPath,
    args:['-e',"console.log(process.argv[1] + '=' + process.env.SIZE)",'{{size}}'],env:[{key:'SIZE',value:'{{size}}'}]
  }))
  const run=makeRun(task,{native:false})
  await benchmark(run,{artifacts:'',examples:''},new AbortController().signal,{active(){},async finished(){}})
  assert.equal(run.completed,18)
  assert.deepEqual(run.samples.flatMap(s=>s.errors),[])
  for(const s of run.samples){
    const expected = [4,17,29,4,17][s.iteration-1]
    assert.equal(s.stdout.text,expected+'='+expected+'\n')
  }
  const {names,rows} = groupByInput(task.variables,run.samples)
  assert.deepEqual(names,['size'])
  assert.deepEqual(rows.map(r=>r.values),[['4'],['17'],['29']])
  for(const p of task.processes) {
    assert.deepEqual(rows.map(r=>r.processes.get(p.id).length),[2,2,1])
    assert.deepEqual(rows[1].processes.get(p.id).map(s=>s.iteration),[2,5])
  }
  assert.equal(variableValue(task.variables[0],5),'17')
  assert.equal(variableValue({key:'a',value:'a\nb'},4),'a\nb')
})

test('expected values can vary with the input while literal text remains the default',async()=>{
  const task = newTask('Check squares')
  task.variables = [{key:'x',value:'2\n3\n4',cycle:true},{key:'square',value:'4\n9\n16',cycle:true}]
  Object.assign(task.options,{iterations:4,warmups:1})
  const check = (kind,value,expand=true) => ({...newRule(kind),value,expand})
  const processSpec = (i,code,checks)=>({...newProcess(i),name:'Square '+i,command:process.execPath,args:['-e', code,'{{x}}'],checks})
  task.processes = [
    processSpec(0,'console.log(process.argv[1]**2)',[check('number','{{square}}'),check('exact','{{square}}\n')]),
    processSpec(1,'console.log(JSON.stringify({y:process.argv[1]**2}))',[
      check('json','{"y":{{square}}}'),{...check('pointer','{{square}}'),extra:'/y'}]),
    processSpec(2,"console.log('{'+ '{square}}')", [check('trim','{{square}}',false)])
  ]
  const run=makeRun(task,{native:false})
  await benchmark(run,{artifacts:'',examples:''},new AbortController().signal,{active(){},async finished(){}})
  assert.equal(run.completed,15)
  assert.deepEqual(run.samples.flatMap(s=>s.errors),[])
  const {names,rows} = groupByInput(task.variables,run.samples)
  assert.deepEqual(names,['x','square'])
  assert.deepEqual(rows.map(r=>r.values),[['2','4'],['3','9'],['4','16']])
  task.variables[1].value='4\nbad\n16'
  task.processes = task.processes.slice(0,1)
  const bad = makeRun(task,{native:false})
  await benchmark(bad,{artifacts:'',examples:''},new AbortController().signal,{active(){},async finished(){}})
  assert.equal(bad.failed,1)
  assert.match(bad.samples[2].errors[0],/Invalid expanded expectation/)
  assert.equal(bad.samples.at(-1).errors.length,0)
})

test('invalid configuration is diagnosed before the first command',()=>{
  const task=newTask('Errors')
  task.processes=[{...newProcess(0),name:'test',command:process.execPath,args:['-e','0']}]
  assert.equal(taskError(task,true),undefined)
  task.variables=[{key:'result',value:'bad'}]
  assert.match(taskError(task),/built-in/)
  task.variables=[]
  task.measurements=[{id:'score',name:'Score',unit:'',source:'result',format:'pointer',selector:'invalid',min:'',max:''}]
  assert.match(taskError(task),/pointer/)
  task.measurements[0].selector='/value'
  task.measurements[0].min='100'
  task.measurements[0].max='10'
  assert.match(taskError(task),/minimum/)
  task.measurements=[]
  task.processes[0].checks=[{...newRule('json'),value:'oops'}]
  assert.match(taskError(task),/JSON/)
})
