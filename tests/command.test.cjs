const test = require('node:test')
const assert = require('node:assert/strict')
const { newProcess, newTask, newRule } = require('../dist/shared/model')
const { commandLinks, expandTokens, previewCommand } = require('../dist/shared/command')
const { processIssue, processError } = require('../dist/shared/validate')
const { recoverable } = require('../dist/shared/drafts')

test('argument references follow runner escaping and ignore validators, literal text and unrelated names', () => {
  const p = {
    ...newProcess(0), args:['--name={{input}}', '{{inputFile}}:{{input}}', '--out={{output}}',
      '\\{{output}}', '{{outputFile}}', '\\{{input}}'],
    env:[{key:'DEST',value:'\\{{output}}'}]
  }
  const shared = {inputEnv:false,asFile:true,asValue:true,usesOutput:true}
  assert.deepEqual(commandLinks(p,false),{...shared,input:[1,2],output:[3],outputEnv:false})
  assert.deepEqual(commandLinks(p,true),{...shared,input:[1,2,6],output:[3,4],outputEnv:true})
  assert.equal(expandTokens('dir\\{{output}}',true,()=> 'file'),'dir\\file')
  assert.equal(expandTokens('dir\\{{output}}',false,()=> assert.fail()),'dir{{output}}')
  p.args = []
  p.stdin = {type:'text',value:'{{output}}'}
  p.checks = [{...newRule('custom'),value:'check',args:['{{input}}','{{output}}']}]
  p.file = 'out.txt'
  const unused = {input:[],output:[],inputEnv:false,outputEnv:false,asFile:false,asValue:false,usesOutput:false}
  assert.deepEqual(commandLinks(p,false),unused)
  p.env[0].value = '{{inputFile}}:{{output}}'
  assert.deepEqual(commandLinks(p,false),{...unused,inputEnv:true,outputEnv:true,asFile:true})
})

test('preview keeps literal arguments, shows one substitution pass and does not modify the run configuration', () => {
  const task = newTask('Copy')
  task.input = {type:'text',value:'a b\r\n'}
  task.variables = [{key:'size',cycle:true,value:'42\r\n120'}, {key:'literal',value:'{{size}}'}]
  const p = {...newProcess(0),name:'Encoder',command:' tool ',args:[
    '', 'one two', '{{size}}', '{{literal}}', '{{input}}', '{{iteration}}', '{{phase}}', '{{process}}',
    '{{task}}', '{{inputFile}}', '--out={{output}}', '{{missing}}'
  ]}
  task.processes = [p]
  const original = structuredClone(task)
  const view = previewCommand(p,task,false)
  assert.equal(view.command,'tool "" "one two" 42 {{size}} "a b\\r\\n" 1 measure Encoder Copy ‹input› --out=‹output› {{missing}}')
  assert.equal(view.unknown,'missing')
  assert.deepEqual(task,original)
  task.input = {type:'file',value:'does not exist'}
  p.args = ['{{input}}','{{inputFile}}']
  assert.equal(previewCommand(p,task,false).command,'tool ‹task-file› ‹task-file›')
  task.input = {type:'text',value:'x'.repeat(1024*1024)}
  p.args = Array(300).fill('{{input}}')
  assert.ok(previewCommand(p,task,false).command.length <= 1025)
})

test('sample preview uses the saved phase, iteration, cycling values and file template', () => {
  const task = newTask('Snapshot')
  task.variables = [{key:'size',cycle:true,value:'1\n2\n3'}, {key:'__proto__',value:'ok'}]
  const p = {...newProcess(0),command:'tool',args:['{{phase}}','{{iteration}}','{{size}}','{{__proto__}}'],
    output:'file',file:'{{dir}}/out-{{size}}.bin'}
  assert.deepEqual(previewCommand(p,task,false,{iteration:5,warmup:true}),{
    command:'tool warmup 5 2 ok',resultPath:'‹temp›/out-2.bin',unknown:''
  })
})

test('Windows previews preserve path separators and show a spaced filename as one argument', () => {
  const p = {...newProcess(0),command:'C:\\tools\\copy.exe',args:['C:\\test folder\\image.bin','{{dir}}\\{{iteration}}.bin']}
  assert.equal(previewCommand(p,newTask('Copy'),true).command,'C:\\tools\\copy.exe "C:\\test folder\\image.bin" ‹temp›\\1.bin')
})

test('validation identifies the section that can fix the problem and retains the runner error', () => {
  const valid = {...newProcess(0),name:'Copy',command:'tool'}
  assert.equal(processIssue(valid),undefined)
  for (const [section,edit] of [
    ['setup',{command:''}], ['setup',{stdin:{type:'file',value:''}}], ['setup',{output:'file',file:''}],
    ['env',{env:[{key:'',value:''}]}], ['env',{cwd:'\0'}], ['checks',{exitCodes:[-1]}], ['checks',{checks:[newRule('regex')]}]
  ]) {
    const spec = {...valid,...edit}
    const issue = processIssue(spec)
    assert.equal(issue.section,section)
    assert.ok(issue.message)
    assert.equal(issue.message,processError(spec))
  }
})

test('process recovery accepts existing drafts and unfinished task input but rejects invalid shapes', () => {
  const task = newTask('Test')
  const workspace = {tasks:[task],current:task.id}
  const draft = {type:'process',taskId:task.id,spec:newProcess(0),codes:'0',fresh:true}
  assert.ok(recoverable(draft,workspace))
  assert.ok(recoverable({...draft,taskInput:{type:'file',value:''}},workspace))
  for (const taskInput of [null, {type:'task',value:''}, {type:'text',value:1}])
    assert.equal(recoverable({...draft,taskInput},workspace),false)
  assert.equal(recoverable({...draft,spec:{...draft.spec,args:[null]}},workspace),false)
})
