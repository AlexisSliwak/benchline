const assert = require('node:assert/strict')
const test = require('node:test')
const { argumentMatches, arrangeArguments, copyCommand, placeArguments, quotedValue, selectedLines } = require('../dist/shared/processReuse')
const { argumentLimit, maxArguments, processError } = require('../dist/shared/validate')
const { newProcess } = require('../dist/shared/model')

test('copy only the chosen fields and argument positions, in source order', () => {
  const source = {
    command:'{{node}}',cwd:'C:\\work folder',args:['', 'keep\r\nthis', 'x', 'x', '\\{{size}}', '$HOME', '  '],
    env:[{key:'TOKEN',value:'private'}],stdin:{type:'text',value:'private'},checks:[{}],name:'Other',file:'private'
  }
  const target = {command:'mine',cwd:'',args:['first','last']}
  const before = structuredClone({source,target})
  const fields = {command:false,cwd:true,args:new Set([6,5,4,3,1,0])}
  assert.deepEqual(copyCommand(source,target,fields,'insert',2),{
    changes:{cwd:source.cwd,args:['first','','keep\r\nthis','x','\\{{size}}','$HOME','  ','last']}
  })
  assert.deepEqual(copyCommand(source,target,{command:true,cwd:false,args:new Set()},'replace',1),
    {changes:{command:'{{node}}'}})
  assert.deepEqual(copyCommand(source,target,{...fields,args:new Set([2,3])},'append',1),
    {changes:{cwd:source.cwd,args:['first','last','x','x']}})
  assert.deepEqual(copyCommand(source,source,{command:true,cwd:true,args:new Set(source.args.keys())},'replace',1),
    {changes:{}})
  assert.deepEqual({source,target},before)
})

test('validate destination and capacity before changing any fields', () => {
  const target = {name:'Large',command:'tool',cwd:'',args:Array(maxArguments).fill('')}
  const source = {command:'other',cwd:'folder',args:['new']}
  const fields = {command:true,cwd:true,args:new Set([0])}
  assert.equal(maxArguments,4096)
  assert.equal(processError({...newProcess(0),...target}),undefined)
  assert.match(processError({...newProcess(0),...target,args:[...target.args,'']}),/arguments/i)
  for (const mode of ['append','insert']) {
    const tooMany = copyCommand(source,target,fields,mode,1)
    assert.deepEqual(Object.keys(tooMany),['error'])
    assert.match(tooMany.error,/4,096/)
    assert.equal(placeArguments(target.args.slice(1),['new'],mode,1).args.length,maxArguments)
  }
  assert.deepEqual(copyCommand(source,target,fields,'replace',1),{changes:source})
  assert.deepEqual(placeArguments(['old'],[],'replace',1),{args:[]})
  assert.match(placeArguments(['old'],[],'append',1).error,/argument/)
  for (const position of [0,-1,3,1.5,NaN,Infinity])
    assert.match(placeArguments(['a','b'],['add'],'insert',position).error,/between/)
  assert.deepEqual(placeArguments(['a','b'],['add'],'insert',1),{args:['add','a','b']})
  assert.deepEqual(placeArguments(['a','b'],['add'],'insert',2),{args:['a','add','b']})
  for (const value of ['\0','x'.repeat(argumentLimit+1)])
    assert.ok(placeArguments([], [value], 'append', 1).error)
})

test('row edits move and duplicate literal blocks without rewriting the inputs', () => {
  const args = Object.freeze(['one','','two\r\nthree','{{input}}','tail'])
  assert.deepEqual(arrangeArguments(args,'up',1,2),{args:['','two\r\nthree','one','{{input}}','tail'],index:0})
  assert.deepEqual(arrangeArguments(args,'down',1,2),{args:['one','{{input}}','','two\r\nthree','tail'],index:2})
  assert.deepEqual(arrangeArguments(args,'duplicate',1,2),{args:['one','','two\r\nthree','','two\r\nthree','{{input}}','tail'],index:3})
  assert.deepEqual(arrangeArguments(args,'remove',4),{args:args.slice(0,4),index:3})
  assert.deepEqual(arrangeArguments([''],'remove',0),{args:[],index:0})
  assert.equal(arrangeArguments(args,'up',0),undefined)
  assert.equal(arrangeArguments(args,'down',4),undefined)
  assert.equal(arrangeArguments(args,'duplicate',4,5),undefined)
  assert.equal(arrangeArguments(Array(maxArguments).fill(''),'duplicate',0),undefined)
  assert.equal(arrangeArguments(Array(maxArguments-1).fill(''),'duplicate',0,1),undefined)
})

test('line selections respect native offsets, blank arguments and an ending newline', () => {
  const text = 'a\n\n🍋\nb\n'
  assert.deepEqual(selectedLines(text,0,0),[0,0])
  assert.deepEqual(selectedLines(text,2,2),[1,1])
  assert.deepEqual(selectedLines(text,3,5),[2,2])
  assert.deepEqual(selectedLines(text,2,6),[1,2])
  assert.deepEqual(selectedLines(text,6,6),[3,3])
  assert.deepEqual(selectedLines(text,0,text.length),[0,4])
  assert.deepEqual(selectedLines(text,6,text.length),[3,4])
  assert.deepEqual(selectedLines(text,text.length,text.length),[4,4])
})

test('argument search treats spaces, punctuation and variable references literally', () => {
  const args=['','file name','FILE NAME','{{size}}','.*','a  b','a\nb','שָׁלוֹם']
  assert.deepEqual(argumentMatches(args,'file NAME'),[1,2])
  assert.deepEqual(argumentMatches(args,'  '),[5])
  assert.deepEqual(argumentMatches(args,'.*'),[4])
  assert.deepEqual(argumentMatches(args,'{{SIZE}}'),[3])
  assert.deepEqual(argumentMatches(args,'600000'),[])
  assert.deepEqual(argumentMatches(args,''),[...args.keys()])
  for (const value of [...args,'a\r\nb','\\u202e','\u202efoo\u202c','\u200f\u0085\u2028\u2029']) {
    const preview=quotedValue(value)
    assert.doesNotMatch(preview,/[\r\n\p{Bidi_Control}\u0085\u2028\u2029]/u)
    assert.equal(JSON.parse(preview),value)
  }
})
