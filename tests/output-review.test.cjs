const assert = require('node:assert/strict')
const test = require('node:test')
const { createHash } = require('node:crypto')
const { outputValue, outputsMatch, firstDifference, pairOutputs } = require('../dist/shared/outputComparison')

function capture(value, binary = false) {
  const data = Buffer.from(value)
  return { bytes:data.length, sha256:createHash('sha256').update(data).digest('hex'),
    text:data.subarray(0,4096).toString(binary ? 'hex' : 'utf8'), binary, truncated:data.length > 4096 }
}

test('output comparison distinguishes matching codes, missing output and full digest differences', () => {
  const left = capture('ok')
  const sample = {stdout:left,stderr:null,code:0}
  assert.equal(outputValue(sample,'stdout'),left)
  assert.equal(outputValue(sample,'exit'),0)
  assert.equal(outputsMatch(0,0),true)
  assert.equal(outputsMatch(0,1),false)
  assert.equal(outputsMatch(0,capture('0')),null)
  assert.equal(outputsMatch(null,null),null)
  assert.equal(outputsMatch(null,capture('')),null)
  assert.equal(outputsMatch(left,{...left,text:''}),true)
  assert.equal(outputsMatch(left,{...left,bytes:5}),false)
  assert.equal(outputsMatch(left,capture('KO')),false)
  assert.equal(firstDifference(left,capture('KO'),false),undefined)
  assert.equal(firstDifference(left,{...left,text:'KO'},true),undefined)
})

test('visible changes preserve Unicode code points, spaces, line endings and directional controls', () => {
  const compare = (a,b) => firstDifference(capture(a),capture(b),true)
  const diff = compare('é\n🔍\r\n','é\n🔍\n')
  assert.equal(diff.location,'Line 2, column 2')
  assert.equal(diff.left.value,'\\r')
  assert.equal(diff.right.value,'\\n')
  assert.equal(compare('B','B ').left.value,'End of output')
  assert.equal(compare('B','B ').right.value,'Space')
  assert.equal(compare('\u202e!','!').left.value,'\\u202e')
  assert.equal(compare('\u200b','').left.value,'\\u200b')
  assert.equal(compare('a\u00a0b','a b').left.value,'\\u00a0')
  assert.equal(compare('🥚','🥛').left.value,'🥚')
  assert.equal(compare('','x').location,'Line 1, column 1')
})

test('binary and mixed previews compare bytes, never hexadecimal characters', () => {
  const a = capture([0xc3,0xa9,0,255],true)
  const b = capture([0xc3,0xa9,0,254],true)
  const diff = firstDifference(a,b,true)
  assert.equal(diff.location,'Byte 4 · Hexadecimal')
  assert.equal(diff.left.value,'ff')
  assert.equal(diff.right.value,'fe')
  assert.equal(firstDifference(a,capture('éx'),true).location,'Byte 3 · Hexadecimal')
  assert.equal(firstDifference(a,{...b,text:'not hex'},true),undefined)
})

test('a clipped or inconsistent preview never supplies a false difference at its edge', () => {
  const prefix = 'a'.repeat(4096)
  const left = capture(prefix+'one')
  const right = capture(prefix+'two')
  assert.equal(outputsMatch(left,right),false)
  assert.equal(firstDifference(left,right,true),undefined)
  assert.equal(firstDifference(left,capture(prefix),true),undefined)
  assert.equal(firstDifference(capture(prefix.slice(1)+'é'),capture(prefix),true),undefined)
  assert.equal(firstDifference(left,capture(prefix.slice(2)),true).right.value,'End of output')
  assert.equal(firstDifference(left,capture('x'+prefix),true).left.value,'a')
  assert.equal(firstDifference(left,{...right,text:'x'.repeat(4097)},true),undefined)
  assert.equal(firstDifference(left,{...capture('x'),text:'ab'},true),undefined)
})

test('differences align by process, phase and iteration, excluding gaps and ambiguous recovered records', () => {
  const row = (processId,iteration,value,warmup=false) => ({processId,iteration,warmup,stdout:capture(value)})
  const paired = [row('a',1,'warm',true),row('a',2,'x'),row('a',1,'abc'),row('a',3,'abc'),row('a',4,'x')]
  const samples = [row('b',1,'abc'),row('b',1,'w',true),row('b',3,'1'),row('b',3,'2'),...paired,row('c',2,'c'),row('b',4,'z')]
  const result = pairOutputs(samples,'b',paired,'stdout','stdout')
  assert.deepEqual(result.differences,[0,4])
  assert.equal(result.compared,3)
  assert.equal(result.matching(paired[0]),samples[1])
  assert.equal(result.matching(paired[1]),undefined)
  assert.equal(result.matching(paired[3]),null)
  assert.deepEqual(pairOutputs(samples,'b',[paired[4]],'stdout','stdout').differences,[0])
  assert.equal(pairOutputs(samples,'b',paired,'stdout','file').compared,0)
})
