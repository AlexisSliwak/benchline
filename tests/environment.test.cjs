const test=require('node:test')
const assert=require('node:assert/strict')
const {parseEnvironment,environmentChanges}=require('../dist/shared/environment')
const {fieldLimit,maxVariables,textLimit}=require('../dist/shared/validate')

test('pasted environment values preserve spaces, quotes, empty values and embedded equals signs',()=>{
  const input="  # heading\r\n URL = a=b  \r\nEMPTY=\nF='{{size}}'\nCMD=$(echo secret) # literal"
  assert.deepEqual(parseEnvironment(input).rows,[
    {key:'URL',value:' a=b  '},{key:'EMPTY',value:''},{key:'F',value:"'{{size}}'"},{key:'CMD',value:'$(echo secret) # literal'}
  ])
  for (const text of ['\n # blank','EXTRA','(INVALID)=secret','NO SPACE=secret','A=\0','export FLAG=1','9=invalid']) {
    const result=parseEnvironment(text)
    assert.ok(result.error)
    assert.equal(result.rows,undefined)
    assert.doesNotMatch(result.error,/secret/)
  }
  assert.match(parseEnvironment('OK=1\n\n# note\nBad line').error,/Line 4/)
})

test('environment imports enforce field, source and row limits before changing a draft',()=>{
  const text='A='+'a'.repeat(fieldLimit)
  assert.equal(parseEnvironment(text).rows[0].value.length,fieldLimit)
  assert.ok(parseEnvironment(text+'x').error)
  const full=Array.from({length:maxVariables},(_,i)=>'K'+i+'=x').join('\n')
  assert.equal(parseEnvironment(full).rows.length,maxVariables)
  assert.ok(parseEnvironment(full+'\nextra=1').error)
  assert.ok(parseEnvironment(' '.repeat(textLimit+1)+'A=v').error)
})

test('copying environment values respects Windows case folding and flags ambiguous rows',()=>{
  const current=[{key:'Path',value:'old'},{key:'__proto__',value:'literal'}]
  const incoming=[{key:'PATH',value:'new'},{key:'__proto__',value:'literal'},{key:'NEW',value:''}]
  const windows=environmentChanges(current,incoming,true)
  assert.deepEqual(windows.rows.map(r=>[r.index,r.same]),[[0,false],[1,true],[undefined,false]])
  assert.equal(environmentChanges(current,incoming,false).rows[0].index,undefined)
  const repeats=[current[0],incoming[0]]
  assert.ok(environmentChanges([],repeats,true).error)
  assert.ok(environmentChanges(repeats,[],true).error)
  assert.ok(environmentChanges([],repeats,false).rows)
  assert.ok(environmentChanges([{key:'',value:''}],incoming,false).error)
  assert.ok(environmentChanges([],[incoming[2],incoming[2]],false).error)
  assert.equal(current[0].value,'old')
})
