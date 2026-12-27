const test = require('node:test')
const assert = require('node:assert/strict')
const { newProcess } = require('../dist/shared/model')
const { reviewBatch } = require('../dist/shared/processBatch')
const { applyDraftUpdate, draftUpdate, recoverable } = require('../dist/shared/drafts')
const { maxProcesses, processError } = require('../dist/shared/validate')

test('batch names stay unique and independent of argument values, and quotes survive',()=>{
  const existing=[{...newProcess(0),name:'python'}]
  const {rows}=reviewBatch('  \r\npython secret\r"c:\\bin\\python" "" "x y" \n{{node}} {{value}}',existing)
  assert.deepEqual(rows.map(r=>r.line),[2,3,4])
  assert.deepEqual(rows.map(r=>r.spec.name),['python 2','python 3','Node.js'])
  assert.deepEqual(rows[1].spec.args,['','x y'])
  assert.equal(rows[1].spec.command,'c:\\bin\\python')
  assert.deepEqual(rows[2].spec.args,['{{value}}'])
  assert.equal(new Set(rows.map(r=>r.spec.id)).size,3)
  for (const row of rows) assert.equal(processError(row.spec),undefined)
  assert.equal(existing.length,1)
})

test('line validation blocks the entire paste, not just the bad command',()=>{
  for (const value of ['a | b','ENV=x exe','bad "quote','$(echo x)','a\u2028b','\0','a '+'x '.repeat(4097)])
    assert.deepEqual(Object.keys(reviewBatch('a\n\n'+value+'\nb',[])).sort(),['error','line'])
  assert.equal(reviewBatch('ok\n\nbad > file',[]).line,3)
  assert.match(reviewBatch('\t\r\n ',[]).error,/at least one/)
  assert.match(reviewBatch('a'.repeat(1024*1024+1),[]).error,/1,048,576/)
})

test('batch limits include saved processes and work at the exact boundary',()=>{
  const existing=Array.from({length:maxProcesses-2},(_,i)=>({...newProcess(i),name:'P'+i}))
  const name='x'.repeat(119)+'🌱'
  const {rows}=reviewBatch(name+'\n'+name,existing)
  assert.equal(rows[0].spec.name,'x'.repeat(119))
  assert.equal(rows[1].spec.name,'x'.repeat(118)+' 2')
  assert.equal(reviewBatch('\n\nfirst\n\nsecond\nthird',existing).line,6)
  assert.equal(reviewBatch('cmd\n'.repeat(maxProcesses),[]).rows.length,maxProcesses)
})

const choices=[
  {line:1,command:'example --a',id:'first',name:'Use later',selected:false},
  {line:2,command:'example --a',id:'second',name:'Today',selected:true}
]

test('moved duplicate lines retain reviewed names and selections in order',()=>{
  for (const prefix of ['\n','new\n','\n\n']) {
    const {rows}=reviewBatch(prefix+'example --a\nexample --a',[],choices)
    assert.deepEqual(rows.slice(-2).map(({spec:{id,name,selected}})=>({id,name,selected})),
      choices.map(({id,name,selected})=>({id,name,selected})))
  }
  const changed=reviewBatch('example --b\nexample --a',[],choices).rows
  assert.equal(changed[1].spec.id,'second','Changing just the first duplicate leaves the second alone')
  assert.ok(!choices.some(c=>c.id===changed[0].spec.id))
  assert.equal(reviewBatch('example --a\nexample --c',[],choices).rows[0].spec.selected,false)
})

test('batch recovery carries pending edits forward and rejects stale or malformed updates',()=>{
  const task={id:'current',processes:[]}
  const workspace={current:task.id,tasks:[task]}
  const blank={type:'batch',taskId:task.id,editing:true,choices:[],source:''}
  const typed={...blank,source:'example --a\nexample --a'}
  const reviewed={...typed,editing:false,choices}
  const first=draftUpdate(blank,typed)
  assert.deepEqual(first.batch,{source:typed.source})
  assert.deepEqual(applyDraftUpdate(blank,draftUpdate(typed,reviewed,first)),reviewed)
  assert.deepEqual(applyDraftUpdate(null,draftUpdate(null,reviewed)),reviewed)
  assert.equal(applyDraftUpdate(reviewed,null),null)
  assert.equal(recoverable(reviewed,workspace),true)
  assert.equal(recoverable({...reviewed,source:'unfinished "',editing:true},workspace),true)
  assert.equal(recoverable(reviewed,{...workspace,current:'other'}),false)
  assert.equal(recoverable(reviewed,{...workspace,tasks:[]}),false)
  assert.equal(recoverable(reviewed,{...workspace,tasks:[{...task,processes:[{id:'second'}]}]}),false)
  assert.throws(()=>applyDraftUpdate(null,first),/no longer active/)
  assert.throws(()=>applyDraftUpdate(reviewed,{...first,taskId:'other'}),/no longer active/)
  assert.throws(()=>applyDraftUpdate(reviewed,{...first,batch:{taskId:'other'}}),/no longer active/)
  for (const invalid of [{editing:'false'},{choices:[null]},{choices:[choices[0],choices[0]]},
    {choices:[{...choices[0],selected:1}]},{choices:[{...choices[0],line:0}]},{source:'x'.repeat(1048577)}]) {
    assert.equal(recoverable({...reviewed,...invalid},workspace),false)
    assert.throws(()=>applyDraftUpdate(reviewed,{...first,batch:invalid}),/Invalid editor draft/)
  }
})
