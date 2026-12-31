const { test } = require('node:test')
const assert = require('node:assert/strict')
const { newProcess, newRule } = require('../dist/shared/model')
const { reviewBatch, repeatedLines } = require('../dist/shared/processBatch')
const { maxArguments, maxProcesses, processError } = require('../dist/shared/validate')
const { applyDraftUpdate, draftUpdate, recoverable } = require('../dist/shared/drafts')

const source = {
  ...newProcess(0),id:'original',name:'Encoder',command:'encoder',args:['--quality','75','{{size}}'],
  cwd:'tools',inheritEnv:false,env:[{key:'TOKEN',value:'private'}],selected:false,exitCodes:[0,1],
  stdin:{type:'file',value:'input.png'},output:'file',file:'{{output}}',checks:[newRule('nonempty')]
}
const variant={processId:source.id,argument:1}

test('a variant changes just one argument, keeps literal boundaries and settings, and receives a unique identity',()=>{
  const previous=structuredClone(source)
  const text='  a b | $env  \n\n"quoted"\r\n{{size}}\n"quoted"'
  const {rows}=reviewBatch(text,[source],[],variant)
  assert.deepEqual(rows.map(r=>r.line),[1,3,4,5])
  assert.deepEqual(rows.map(r=>r.spec.args[1]),['  a b | $env  ','"quoted"','{{size}}','"quoted"'])
  assert.deepEqual([...repeatedLines(rows)],[[5,3]])
  assert.equal(new Set([source,...rows.map(r=>r.spec)].map(p=>p.id)).size,5)
  assert.equal(new Set([source,...rows.map(r=>r.spec)].map(p=>p.name)).size,5)
  for (const {spec,command} of rows) {
    assert.equal(processError(spec),undefined)
    assert.deepEqual({...spec,id:source.id,name:source.name,color:source.color},{...source,args:['--quality',command,'{{size}}']})
    assert.doesNotMatch(spec.name,/private|quoted|env|size/)
    assert.match(spec.name,/Encoder/)
    assert.notEqual(spec.env,source.env)
  }
  rows[0].spec.checks[0].value='changed'
  rows[0].spec.checks[0].args.push('changed')
  rows[0].spec.stdin.value='new input'
  rows[0].spec.env[0].value='new value'
  rows[0].spec.exitCodes.push(2)
  rows[0].spec.args.push('new argument')
  assert.notEqual(rows[1].spec.checks[0].value,'changed')
  for(const field of ['checks','stdin','env','exitCodes']) assert.deepEqual(rows[1].spec[field],previous[field])
  assert.equal(rows[1].spec.args.length,previous.args.length)
  assert.deepEqual(source,previous)
  const choices=rows.map(({spec:{name,selected,id},command,line})=>({name,selected,id,command,line}))
  choices[0].name='Reviewed'
  choices[0].selected=true
  const moved=reviewBatch('new\n'+text,[source],choices,variant).rows[1].spec
  assert.equal(moved.id,rows[0].spec.id)
  assert.equal(moved.name,'Reviewed')
  assert.equal(moved.selected,true)
})

test('the unique variant action can skip the original without losing the choice to add all copies',()=>{
  const {rows}=reviewBatch('75\n075\n75\n075\n75 ',[source],[],variant)
  assert.deepEqual([...repeatedLines(rows,source)],[[1,'original'],[3,'original'],[4,2]])
  assert.equal(rows.length,5)
  const appended=reviewBatch('75',[source],[],{...variant,argument:source.args.length})
  assert.equal(repeatedLines(appended.rows,source).size,0)
})

test('long identical prefixes keep literal variant and original matches distinct',()=>{
  const wide={...source,args:['x'.repeat(256*1024),'--quality','75']}
  const text=Array.from({length:90},(_,i)=>String(i%80)).join('\n')
  const {rows}=reviewBatch(text,[wide],[],{...variant,argument:2})
  const repeated=repeatedLines(rows,wide)
  assert.equal(repeated.size,11)
  assert.equal(repeated.get(76),'original')
  assert.equal(repeated.get(81),1)
  assert.equal(repeated.get(90),10)
})

test('variants allow appending without replacing and reject stale positions, unsafe lines and oversized batches',()=>{
  const append={...variant,argument:3}
  assert.deepEqual(reviewBatch('extra',[source],[],append).rows[0].spec.args,[...source.args,'extra'])
  const full={...source,args:Array(maxArguments).fill('a')}
  assert.equal(reviewBatch('x',[full],[],{...variant,argument:maxArguments-1}).rows[0].spec.args.length,maxArguments)
  assert.ok(reviewBatch('x',[full],[],{...variant,argument:maxArguments}).error)
  for(const arg of [-1,4,0.5,null]) assert.ok(reviewBatch('x',[source],[],{...variant,argument:arg}).error)
  assert.ok(reviewBatch('x',[],[],variant).error)
  assert.ok(reviewBatch(' \n  \n',[source],[],variant).error)
  for (const value of ['a\0b','a\u202eb','a\u2028b','x'.repeat(65537)]) {
    const result=reviewBatch('ok\n\n'+value,[source],[],variant)
    assert.equal(result.line,3)
    assert.ok(result.error)
  }
  assert.equal(reviewBatch('a\nb',Array(maxProcesses-1).fill(source),[],variant).line,2)
  const heavy={...source,stdin:{type:'text',value:'a'.repeat(4*1024*1024)}}
  assert.match(reviewBatch('a\n'.repeat(10),[heavy],[],variant).error,/smaller batch/)
})

test('recovery ties variant values to their source process and argument, including pending edits and missing sources',()=>{
  const workspace={tasks:[{id:'t',processes:[source]}],current:'t'}
  const blank={type:'batch',taskId:'t',source:'',editing:true,choices:[],variant}
  const typed={...blank,source:'2\n4',variant:{...variant,argument:2}}
  const review={...typed,editing:false}
  assert.deepEqual(applyDraftUpdate(blank,draftUpdate(typed,review,draftUpdate(blank,typed))),review)
  assert.ok(recoverable(review,workspace))
  for(const target of [null,{processId:'../other',argument:0},{...variant,argument:-1},{...variant,argument:maxArguments}]) {
    assert.equal(recoverable({...review,variant:target},workspace),false)
    assert.throws(()=>applyDraftUpdate(null,{...review,variant:target}),/Invalid editor draft/)
  }
  assert.equal(recoverable({...review,variant:{...variant,argument:4}},workspace),false)
  assert.equal(recoverable(review,{...workspace,tasks:[{id:'t',processes:[]}]}),false)
})
