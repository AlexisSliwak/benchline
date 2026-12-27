const test = require('node:test')
const assert = require('node:assert/strict')
const { cycleLines, enteredListText, matchingLines, reviewListEdit, storedOffset } = require('../dist/shared/cycleList')
const { variableReader, defaults } = require('../dist/shared/model')
const { variablePlan } = require('../dist/shared/variablePlan')
const { fieldLimit } = require('../dist/shared/validate')

const review = (value,edit,filter='all',query=edit.query ?? '',iterations=2) => {
  const lines = cycleLines(value)
  return reviewListEdit(lines,matchingLines(lines,filter,query,iterations),edit)
}
const replace = (query,replacement)=>({kind:'replace',query,replacement})
const repeat = times=>({kind:'repeat',times})

test('list review preserves exact values and finds later duplicates, empty rows and skipped lines independently',()=>{
  const data = 'A\r\na\n \r\n\t\nA\n\r\n\r\n__proto__\nA\rB\r'
  const rows = cycleLines(data)
  const read = variableReader({key:'size',value:data,cycle:true})
  assert.deepEqual(rows.map(r=>r.value),data.split(/\r?\n/))
  assert.ok(rows.every(r=>r.value===read(r.number)))
  const find = (filter,query='')=>matchingLines(rows,filter,query,4).map(r=>r.number)
  assert.deepEqual(find('all','A'),[1,5,9])
  assert.deepEqual(find('all',' '),[3])
  assert.deepEqual(find('empty'),[6,7])
  assert.deepEqual(find('repeated'),[5,7])
  assert.deepEqual(find('repeated','A'),[5])
  assert.deepEqual(find('unmeasured'),[5,6,7,8,9])
  assert.deepEqual(find('unmeasured','A'),[5,9])
  assert.equal(rows[6].first,6)
  assert.equal(rows[4].first,1)
  const largest = cycleLines('\n'.repeat(fieldLimit))
  assert.equal(largest.length,fieldLimit+1)
  assert.equal(matchingLines(largest,'repeated','',1).length,fieldLimit)
})

test('typing in cycling text keeps unchanged CRLF and literal carriage returns, including adjacent separators',()=>{
  const original = 'x\r\ny\nz\ra\r'
  assert.equal(storedOffset(original,2),3)
  assert.equal(enteredListText(original,'x\ny\nz\na\n!',9),original+'!')
  assert.equal(enteredListText(original,'x\nY\nz\na\n',3),'x\r\nY\nz\ra\r')
  assert.equal(enteredListText(original,'x\nz\na\n',2),'x\r\nz\ra\r')
  assert.equal(enteredListText('a\r\n\nb','a\nb',1),'a\nb')
  assert.equal(enteredListText('a\r\n\nb','a\nb',2),'a\r\nb')
  assert.equal(enteredListText('a\rb\nc','a\n\nc',2),'a\r\r\nc')
  assert.equal(enteredListText('a\rb\nc','a\n\nb\nc',2),'a\n\rb\nc')
  assert.equal(enteredListText('a\rb\nc','a\n\nb\nc',3),'a\r\r\nb\nc')
  assert.equal(enteredListText('a\r','a\n\n',3),'a\r\r\n')
  assert.equal(enteredListText('a\r\nb','a\nb\nc',5),'a\r\nb\r\nc')
  assert.equal(enteredListText('x\r\ny\nz','',0),'')
})

test('bulk edits preserve literal separators, whitespace, dollar substitutions, escapes and token text',()=>{
  const text='A\r\nB\nA\r\n\n \r\nB\n'
  assert.equal(review(text,{kind:'remove'},'empty').value,'A\r\nB\nA\r\n \r\nB')
  assert.equal(review(text,{kind:'remove'},'repeated').value,'A\r\nB\n\n ')
  assert.equal(review(text,{kind:'keep'},'unmeasured').value,'A\r\n\n \r\nB\n')
  assert.equal(review('a\n\nb',{kind:'keep'},'empty').value,'')
  assert.equal(review('x\r\ny\nz',repeat(2)).value,'x\r\nx\r\ny\ny\nz\nz')
  assert.equal(review('x\r\ny',repeat(2)).value,'x\r\nx\r\ny\r\ny')
  assert.equal(review('x',repeat(2)).value,'x\nx')
  assert.equal(review('abc\r',repeat(2)).value,'abc\r\r\nabc\r')
  assert.equal(review('x\rZ\ny',replace('Z','')).value,'x\r\r\ny')
  const token = '$&$1$$\\{{iteration}}'
  const result = review('unmatched\nA.A.\r\nA.\n',replace('A.',token))
  assert.equal(result.occurrences,3)
  assert.equal(result.count,4)
  assert.equal(result.value,'unmatched\n'+token+token+'\r\n'+token+'\n')
  assert.equal(result.replacements.get(2),token+token)
  assert.equal(review('a\na',replace('a','A'),'repeated').value,'a\nA')
  assert.equal(review('a',replace('a','')).value,'')
})

test('a proposed list edit is all or nothing, including enormous replacements and invalid repeat counts',()=>{
  assert.equal(review('a',repeat(10000)).count,10000)
  assert.equal(review('a',replace('a','x'.repeat(fieldLimit))).value.length,fieldLimit)
  assert.equal(review('a'.repeat(65536),replace('aa','b')).value,'b'.repeat(32768))
  const failures = [
    review('\n',{kind:'remove'},'empty'), review('a',{kind:'keep'}), review('a',{kind:'remove'},'repeated'),
    ...[NaN,0,1,-1,1.5,Infinity,10001].map(n=>review('a',repeat(n))),
    review('a\nb',repeat(5001)),review('xx'.repeat(16384),repeat(2)),
    review('a'.repeat(fieldLimit),replace('a','b'.repeat(fieldLimit))),
    review('a',replace('','abc')),review('a',replace('a','a')),
    ...['\n','a\rb','\0'].map(value=>review('a',replace('a',value)))
  ]
  for (const result of failures) {
    assert.ok(result.error)
    assert.equal(result.value,undefined,'Never expose a partial edit')
  }
})

test('a plan distinguishes lockstep pairings from a complete sweep and suggests the next whole cycle',()=>{
  const plan = (lengths,iterations)=>variablePlan({
    variables:lengths.map((length,i)=>({key:'x'+i,cycle:true,value:'a\n'.repeat(length-1)})),
    options:{...defaults,iterations}
  })
  assert.equal(plan([2,3],6).possible,6)
  assert.equal(plan([2,3],6).balanced,6)
  assert.equal(plan([2,3],7).balanced,12)
  assert.equal(plan([2,4],3).possible,8)
  assert.equal(plan([2,4],3).balanced,4)
  assert.equal(plan([2,4],3).period,4)
  assert.equal(plan([1,2,2],7).balanced,8)
  assert.equal(plan([9999],10000).balanced,19998)
  assert.equal(plan([101,100],10000).balanced,undefined)
  assert.equal(plan(Array(500).fill(2),10000).possible,undefined)
})
