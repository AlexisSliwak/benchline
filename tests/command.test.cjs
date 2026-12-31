const test = require('node:test')
const assert = require('node:assert/strict')
const { newProcess, newTask, newRule, variableValue } = require('../dist/shared/model')
const { commandLinks, expandTokens, previewCommand, previewValues, variableRanges, variableUses, missingVariables } = require('../dist/shared/command')
const { processIssue, processError, builtins, checkerTokens } = require('../dist/shared/validate')
const { recoverable } = require('../dist/shared/drafts')

test('bundled programs have one readable name and can reveal the exact local paths', () => {
  const task = newTask('Search')
  const p = {...newProcess(0),command:'{{node}}',args:['{{examples}}/search.cjs','index']}
  const paths = {node:'/opt/Benchline',examples:'/opt/Benchline files/workloads'}
  assert.equal(previewCommand(p,task,false).command,'Bundled Node.js Examples folder/search.cjs index')
  assert.equal(previewCommand(p,task,false,{paths}).command,'/opt/Benchline "/opt/Benchline files/workloads/search.cjs" index')
  assert.equal(p.args[0],'{{examples}}/search.cjs')
  assert.equal(previewCommand(p,task,false).hasBundledPath,true)
  const escaped = {...p,command:'tool',args:['\\{{examples}}/test']}
  assert.equal(previewCommand(escaped,task,false).hasBundledPath,false)
  assert.equal(previewCommand(escaped,task,true).hasBundledPath,true)
})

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
  assert.equal(view.command,'tool "" "one two" 42 {{size}} "a b\\r\\n" 1 measure Encoder Copy Input file path --out=Output path Unknown variable “missing”')
  assert.equal(view.unknown,'missing')
  assert.deepEqual(task,original)
  task.input = {type:'file',value:'does not exist'}
  p.args = ['{{input}}','{{inputFile}}']
  assert.equal(previewCommand(p,task,false).command,'tool Task file path Input file path')
  task.input = {type:'text',value:'x'.repeat(1024*1024)}
  p.args = Array(300).fill('{{input}}')
  assert.ok(previewCommand(p,task,false).command.length <= 1025)
})

test('a shared preview uses the right process name without rebuilding the variable list',()=>{
  let reads=0
  const task={...newTask('Table'),get variables(){reads++;return [{key:'n',value:'4\n8',cycle:true}]}}
  const spec={...newProcess(0),name:'One',command:'tool',args:['--plain']}
  assert.equal(previewCommand(spec,task,false).command,'tool --plain')
  assert.equal(reads,0,'Literal commands need no variable lookup')
  const values=previewValues(task)
  for(const name of ['One','Two words','{{n}}']) {
    const row={...spec,name,args:['{{n}}','{{process}}'],output:'file',file:'{{process}}.out'}
    const result=previewCommand(row,task,false,{summary:true,values})
    assert.equal(result.command,'tool 4 '+(name.includes(' ') ? '"'+name+'"' : name))
    assert.equal(result.resultPath,name+'.out')
  }
  assert.equal(reads,1)
  assert.equal(values.get('process').value,undefined)
})

test('cycling preview readers follow edited values and changes of input mode',()=>{
  const pair={key:'name',value:'a\r\nb\nc',cycle:true}
  assert.equal(variableValue(pair,5000),'b')
  assert.equal(variableValue(pair,1),'a')
  pair.value='new\nvalue'
  assert.equal(variableValue(pair,5000),'value')
  pair.cycle=false
  assert.equal(variableValue(pair,5000),'new\nvalue')
  pair.cycle=true
  assert.equal(variableValue(pair,1),'new')
})

test('preview keeps a spaced argument together when it also contains a runtime path', () => {
  const task = newTask('Copy')
  task.variables = [{key:'name',value:'science notes'}]
  const p = {...newProcess(0),command:'tool',args:['x y {{output}}','{{dir}}/{{name}}','--out={{output}}']}
  for (const windows of [false,true]) {
    const view = previewCommand(p,task,windows,{summary:true})
    assert.equal(view.command,'tool "x y Output path" "Temporary folder/science notes" --out=Output path')
    assert.ok(view.words.slice(1).every(word=>word.symbolic))
  }
})

test('sample preview uses the saved phase, iteration, cycling values and file template', () => {
  const task = newTask('Snapshot')
  task.variables = [{key:'size',cycle:true,value:'1\n2\n3'}, {key:'__proto__',value:'ok'}]
  const p = {...newProcess(0),command:'tool',args:['{{phase}}','{{iteration}}','{{size}}','{{__proto__}}'],
    output:'file',file:'{{dir}}/out-{{size}}.bin'}
  assert.deepEqual(previewCommand(p,task,false,{step:{iteration:5,warmup:true}}),{
    words:['tool','warmup','5','2','ok'].map(text=>({text,symbolic:false})),
    command:'tool warmup 5 2 ok',resultPath:'Temporary folder/out-2.bin',unknown:'',hasBundledPath:false
  })
})

test('Windows previews preserve path separators and show a spaced filename as one argument', () => {
  const p = {...newProcess(0),command:'C:\\tools\\copy.exe',args:['C:\\test folder\\image.bin','{{dir}}\\{{iteration}}.bin']}
  assert.equal(previewCommand(p,newTask('Copy'),true).command,'C:\\tools\\copy.exe "C:\\test folder\\image.bin" Temporary folder\\1.bin')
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

test('linked ranges follow platform escaping and replace only the exact reference', () => {
  const raw = 'a\\{{input}}:{{size}}{{size}}-{{not valid}}'
  const linux = variableRanges(raw,false)
  assert.deepEqual(linux,[{key:'size',start:12,end:20},{key:'size',start:20,end:28}])
  const windows = variableRanges(raw,true)
  assert.deepEqual(windows,[{key:'input',start:2,end:11},...linux])
  for (const {start,end,key} of windows) assert.equal(raw.slice(start,end),'{{'+key+'}}')
  assert.deepEqual(variableRanges('{{}} {{9bad}} {{ unfinished'),[])
  assert.equal(variableRanges('🌙{{my.name-1}}',false)[0].start,2)
})

test('the picker covers every runtime variable with labels and follows preview iterations', () => {
  const task = newTask('Task')
  const p = {...newProcess(0),name:'Print',command:'{{node}}',args:['{{input}}','{{size}}','{{iteration}}','{{phase}}','{{examples}}/sort.cjs']}
  task.input={type:'text',value:'hello world'}
  task.variables=[{key:'size',cycle:true,value:'100\n500\n1000'}]
  const step={iteration:5,warmup:false}
  const values=previewValues(task,p,step)
  assert.deepEqual([...values.keys()].sort(),['size',...builtins,...checkerTokens].sort())
  assert.ok([...values.values()].every(v=>v.note && v.group && v.label && !/[{}‹›]/.test(v.label)))
  assert.deepEqual([...values].filter(([,v])=>v.group==='validator').map(([key])=>key),checkerTokens)
  assert.equal(values.get('size').value,'500')
  assert.equal(values.get('process').value,'Print')
  assert.equal(values.get('examples').value,undefined)
  assert.deepEqual(previewCommand(p,task,false,{step}).words,[
    {text:'Bundled Node.js',symbolic:true},{text:'"hello world"',symbolic:false},
    {text:'500',symbolic:false},{text:'5',symbolic:false},{text:'measure',symbolic:false},
    {text:'Examples folder/sort.cjs',symbolic:true}
  ])
  assert.equal(previewCommand(p,task,false,{summary:true}).command,'Bundled Node.js Task input 100 1 measure Examples folder/sort.cjs')
  assert.equal(previewCommand({...p,args:['{{stdout}}']},task,false).unknown,'stdout')
})

test('process variable drafts recover incomplete names but reject malformed entries', () => {
  const task = newTask('Test')
  const workspace = {tasks:[task],current:task.id}
  const draft = {type:'process',taskId:task.id,spec:newProcess(0),codes:'0',fresh:true}
  assert.ok(recoverable({...draft,taskVariables:[{key:'',value:'a\nb',cycle:true}]},workspace))
  for (const taskVariables of [null,{},[null],[{}],[{key:'a',value:null}],[{key:'a',value:'1',cycle:42}]]) {
    assert.equal(recoverable({...draft,taskVariables},workspace),false)
    assert.equal(recoverable({type:'task',task:{...task,variables:taskVariables},fresh:false},workspace),false)
  }
})

test('variable use and missing names respect active fields, replacement edits and escape rules', () => {
  const task = newTask('Usage')
  task.cwd = '{{folder}}'
  task.input = {type:'text',value:'{{literal}}'}
  task.variables = [{key:'size',value:'{{literal}}'},{key:'folder',value:'data'}]
  task.checks = [
    {...newRule('custom'),value:'{{validator}}',args:['{{exitCode}}','{{result}}','{{size}}']},
    {...newRule('exact'),value:'{{literal}}'},
    {...newRule('exact'),value:'{{answer}}',expand:true}
  ]
  const before = {...newProcess(0),name:'Before',command:'{{old}}'}
  task.processes = [before]
  const edit = {...before,name:'After',command:'{{program}}',args:['--size={{size}}','\\{{escaped}}','{{iteration}}'],
    env:[{key:'DEST',value:'{{dest}}'}],stdin:{type:'text',value:'{{literal}}'},file:'{{unused}}',
    checks:[{...newRule('reference'),value:'{{reference}}'}]}
  const uses = variableUses(task,false,edit)
  assert.deepEqual([...uses.keys()],['folder','validator','size','answer','program','dest','reference'])
  assert.deepEqual([...uses.get('size')],['Task checks','After'])
  assert.deepEqual(missingVariables(task,uses),['validator','answer','program','dest','reference'])
  task.input.type='file'
  edit.output='file'
  const windows = variableUses(task,true,edit)
  assert.ok(windows.has('escaped') && windows.has('literal') && windows.has('unused'))
  assert.equal(task.processes[0].command,'{{old}}')
})

test('unavailable built-ins are flagged only in fields where the runner cannot resolve them', () => {
  const task = newTask('Scope')
  task.cwd = '{{input}}'
  task.input = {type:'file',value:'{{inputFile}}'}
  task.processes = [{...newProcess(0),name:'Copy',command:'tool',args:['{{input}}','{{inputFile}}','{{result}}'],
    checks:[{...newRule('custom'),value:'check',args:['{{result}}','{{stdout}}']}]}]
  const uses = variableUses(task,false)
  assert.deepEqual(missingVariables(task,uses),['input','inputFile','result'])
  assert.deepEqual([...uses.get('input')],['Task folder'])
  assert.deepEqual([...uses.get('inputFile')],['Task input'])
  assert.deepEqual([...uses.get('result')],['Copy'])
})
