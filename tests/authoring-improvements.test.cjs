const assert = require('node:assert/strict')
const test = require('node:test')
const { parseArgumentLine, parseCommandLine } = require('../dist/shared/pasteCommand')
const { argumentMatches, replaceArguments } = require('../dist/shared/processReuse')
const { repeatedLines, reviewBatch } = require('../dist/shared/processBatch')
const { argumentLimit, fieldLimit, maxArguments } = require('../dist/shared/validate')

test('argument paste keeps every word, including the first, without changing the command grammar',()=>{
  for (const [line,args] of [
    ['--flag "two words" "" {{input}}',['--flag','two words','','{{input}}']],
    ['"" "  " ""',['','  ','']],
    ['A=1 "C:\\data folder" --flag="a b"',['A=1','C:\\data folder','--flag=a b']],
    ["'literal | >' '$HOME' \\{{size}}",['literal | >','$HOME','\\{{size}}']]
  ]) {
    assert.deepEqual(parseArgumentLine(line),{args})
    assert.deepEqual(parseCommandLine('tool '+line),{command:'tool',args})
  }
  assert.ok(parseCommandLine('A=1 tool').error)
  for (const line of ['',' \t','"unfinished','a | more','first\nsecond','x\0','unsafe\u202e','$(echo x)'])
    assert.deepEqual(Object.keys(parseArgumentLine(line)),['error'])
  assert.equal(parseArgumentLine('x'.repeat(fieldLimit)).args[0].length,fieldLimit)
  assert.ok(parseArgumentLine('x'.repeat(fieldLimit+1)).error)
  assert.equal(parseArgumentLine('x '.repeat(maxArguments)).args.length,maxArguments)
  assert.ok(parseArgumentLine('x '.repeat(maxArguments+1)).error)
})

test('argument replacement is literal, case-sensitive and leaves argument boundaries intact',()=>{
  const args=Object.freeze(['a.x.x','A.X.x','.x','\r\n.x','','\\{{.x}}'])
  assert.deepEqual(argumentMatches(args,'.X',true),[1])
  assert.deepEqual(argumentMatches(args,'.X'),[0,1,2,3,5])
  assert.deepEqual(replaceArguments(args,'.x','$&'),{args:['a$&$&','A.X$&','$&','\r\n$&','','\\{{$&}}']})
  assert.deepEqual(replaceArguments(args,'.x','',2),{args:args.with(2,'')})
  assert.deepEqual(replaceArguments(['aaaaa'],'aa','b'),{args:['bba']})
  for (const [find,replacement] of [['','x'],['.x','.x'],['missing','X']])
    assert.equal(replaceArguments(args,find,replacement).args,undefined)
  assert.match(replaceArguments(args,'.x','\0').error,/null/)
})

test('an oversized replacement never applies partially or allocates the full expansion',()=>{
  const args=['x','x'.repeat(argumentLimit/2)]
  assert.equal(replaceArguments(args,'x','ab').args[1].length,argumentLimit)
  const invalid=replaceArguments(args,'x','a'.repeat(fieldLimit))
  assert.match(invalid.error,/Argument 2/)
  assert.equal(invalid.args,undefined)
  assert.deepEqual(replaceArguments(args,'x','xyz',0).args,args.with(0,'xyz'))
  const large=Array(maxArguments).fill('x'.repeat(16))
  assert.match(replaceArguments(large,'x','a'.repeat(fieldLimit)).error,/one argument/)
})

test('batch review identifies matching raw argv across quoting and preserves separate intentional variants',()=>{
  const {rows}=reviewBatch(' \nexe "one two"\n"exe"   \'one two\'\nexe one two\nexe "one two" ""\nEXE "one two"\nexe "one two"\nexe {{x}}\nexe {{y}}',[])
  const before=structuredClone(rows)
  assert.deepEqual([...repeatedLines(rows)],[[3,2],[7,2]])
  assert.deepEqual(rows,before)
  assert.deepEqual([...repeatedLines([])],[])
})
