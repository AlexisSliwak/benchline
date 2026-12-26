const test = require('node:test')
const assert = require('node:assert/strict')
const { newTask, newRule, newProcess } = require('../dist/shared/model')
const { renameVariable, variableUses } = require('../dist/shared/command')
const { taskIssue, taskError, processIssue, processError } = require('../dist/shared/validate')

function setup() {
  const task = newTask('Demo {{size}}')
  task.variables = [{key:'size',value:'1\n2\n3',cycle:true},{key:'other',value:'{{size}}'}]
  task.cwd = '{{size}}/base'
  task.input = {type:'file',value:'in-{{size}}'}
  task.checks = [
    {...newRule('reference'),value:'{{size}}.txt'},
    {...newRule('exact'),value:'{{size}}\r\n'},
    {...newRule('exact'),expand:true,value:'{{size}}\r\n'},
    {...newRule('pointer'),expand:true,value:'{{size}}',extra:'/data/{{size}}'}
  ]
  task.processes = [true,false].map((selected,i)=>({
    ...newProcess(i),selected,name:'Tool {{size}}',command:'tool-{{size}}',cwd:'{{size}}',
    args:['{{size}}{{size}}','--flag={{size}}','\\{{size}}','{{ size }}','{{other}}','{{Size}}',''],
    env:[{key:'size',value:'{{size}}'}],
    checks:[{...newRule('custom'),value:'check-{{size}}',args:['{{size}}','{{result}}']}],
    stdin:{type:selected?'text':'file',value:'{{size}}'},output:selected?'stdout':'file',file:'{{size}}.out'
  }))
  return task
}

test('a task variable rename follows the runner on both platforms without editing literal values',()=>{
  for (const windows of [true,false]) {
    const original = setup()
    const snapshot = structuredClone(original)
    const {task} = renameVariable(original,windows,'size','batch.n-1')
    assert.deepEqual(original,snapshot,'The saved task must remain unchanged')
    assert.equal(taskError(task),undefined)
    const token = '{{batch.n-1}}'
    assert.deepEqual(task.variables,[{...original.variables[0],key:'batch.n-1'},original.variables[1]])
    assert.equal(task.name,original.name)
    assert.equal(task.cwd,token+'/base')
    assert.equal(task.input.value,'in-'+token)
    assert.deepEqual(task.checks.map(rule=>rule.value),[token+'.txt','{{size}}\r\n',token+'\r\n',token])
    assert.equal(task.checks[3].extra,'/data/{{size}}')
    assert.equal(variableUses(task,windows).has('size'),false)
    for (const p of task.processes) {
      assert.equal(p.name,'Tool {{size}}')
      assert.equal(p.command,'tool-'+token)
      assert.equal(p.cwd,token)
      assert.deepEqual(p.args,[token+token,'--flag='+token,windows?'\\'+token:'\\{{size}}','{{ size }}','{{other}}','{{Size}}',''])
      assert.deepEqual(p.env,[{key:'size',value:token}])
      assert.equal(p.stdin.value,p.selected?'{{size}}':token)
      assert.equal(p.file,(p.selected?'{{size}}':token)+'.out')
      assert.equal(p.checks[0].value,'check-'+token)
      assert.deepEqual(p.checks[0].args,[token,'{{result}}'])
    }
    assert.deepEqual(renameVariable(task,windows,'batch.n-1','size').task,original)
  }
})

test('renaming rejects conflicts, invalid names and oversized results without partially applying edits',()=>{
  const task = setup()
  task.input = {type:'text',value:'{{size}}'}
  const snapshot = structuredClone(task)
  for (const name of ['','size','42','size text','other','Size','phase','result','v'.repeat(257)]) {
    assert.ok(renameVariable(task,false,'size',name).error,name)
  }
  assert.ok(renameVariable(task,false,'missing','another').error)
  assert.deepEqual(task,snapshot)
  assert.equal(renameVariable(task,false,'size','__proto__').task.input.value,'{{size}}')
  task.processes[1].file = '{{size}}'.padStart(65536,'a')
  assert.ok(renameVariable(task,false,'size','larger').error)
  assert.equal(task.variables[0].key,'size')
  assert.equal(task.processes[0].args[0],'{{size}}{{size}}')
})

test('an unfinished edit can stay open during a rename and an ambiguous source is refused',()=>{
  const task = setup()
  task.name = ''
  task.variables[1].key='size'
  assert.match(renameVariable(task,false,'size','length').error,/Duplicate variable/)
  task.variables.pop()
  task.processes[0].args.push('\\{{length}}')
  assert.ok(renameVariable(task,true,'size','length').error)
  const renamed = renameVariable(task,false,'size','length').task
  assert.equal(renamed.name,'')
  assert.equal(renamed.processes[0].args.at(-1),'\\{{length}}')
  assert.equal(task.variables[0].key,'size')
})

test('validation locates an invalid tab and row while keeping the original error for the runner',()=>{
  const task = newTask('Checks')
  const metric = {name:'FPS',id:'a',unit:'',source:'result',format:'number',selector:'',min:'',max:''}
  for (const [section,index,edit] of [
    ['general',undefined,{name:''}],
    ['general',undefined,{options:{...task.options,iterations:0}}],
    ['input',undefined,{cwd:'\0'}],
    ['input',undefined,{input:{type:'file',value:''}}],
    ['input',undefined,{variables:[{key:'',value:''}]}],
    ['checks',1,{checks:[newRule(),{...newRule('regex'),value:'['}]}],
    ['metrics',1,{measurements:[metric,{...metric,id:'b',name:' fps '}]}],
    ['metrics',0,{measurements:[{...metric,format:'pointer',selector:'fps'}]}]
  ]) {
    const invalid = {...task,...edit}
    const issue = taskIssue(invalid)
    assert.equal(issue.section,section)
    assert.equal(issue.index,index)
    assert.equal(issue.message,taskError(invalid))
    assert.ok(issue.message)
  }
  const process = {...newProcess(0),name:'Test',command:'tool',checks:[newRule(),newRule('custom')]}
  assert.equal(processIssue(process).index,1)
  assert.equal(processIssue(process).message,processError(process))
  assert.equal(taskIssue(task),undefined)
})
