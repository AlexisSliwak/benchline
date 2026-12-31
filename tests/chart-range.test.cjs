const assert = require('node:assert/strict')
const test = require('node:test')
const { chartRequest, denseLine, shiftRange } = require('../dist/shared/chartRange.js')

const full = {start:1,end:10000}
const zoom = {start:401,end:450}

test('dense lines retain endpoints and both extremes of every pixel column in sample order',()=>{
  const ys=[7,5,3,10,2,2,8,7,9,1,3,8,6,5,4,3]
  const points=ys.map((y,i)=>Object.freeze({x:i/8,y}))
  const before=structuredClone(points)
  assert.equal(denseLine(points),'M0,7L0.38,10L0.5,2L0.88,7L1,9L1.13,1L1.88,3')
  assert.deepEqual(points,before)
  const steady=Array.from({length:10000},(_,i)=>({x:i/20,y:10}))
  const segments=denseLine(steady).split('L')
  assert.equal(segments.length,1000)
  assert.equal(segments.at(-1),'499.95,10')
  assert.equal(denseLine([{x:1,y:2},{x:1.1,y:2},{x:1.2,y:2}]),'M1,2L1.1,2L1.2,2')
  assert.equal(denseLine([]),'')
})

test('chart accepts original iteration numbers and inclusive intervals, without altering a typed range',()=>{
  assert.deepEqual(chartRequest(' 5000 ',full,10000),{range:full,iteration:5000})
  assert.deepEqual(chartRequest('401',zoom,10000),{range:zoom,iteration:401})
  assert.deepEqual(chartRequest('450',zoom,10000),{range:zoom,iteration:450})
  for (const text of [' 6000 - 10000 ','6000–10000','6000 — 10000'])
    assert.deepEqual(chartRequest(text,zoom,10000),{range:{start:6000,end:10000}})
  assert.deepEqual(chartRequest('1-1',full,10000),{range:{start:1,end:1}})
})

test('malformed, out-of-bounds and reversed ranges require a correction',()=>{
  for (const text of ['', '1-', '-1', '0', '9999-10001', '10001', '0-40', '77–50', '1.5', '1e2', '1-2-3', '1 2', '9'.repeat(40)])
    assert.equal(chartRequest(text,zoom,10000),undefined,text)
})

test('jumps and adjacent ranges keep the zoom width inside the plan',()=>{
  assert.deepEqual(chartRequest('1',zoom,10000),{range:{start:1,end:50},iteration:1})
  assert.deepEqual(chartRequest('10000',zoom,10000),{range:{start:9951,end:10000},iteration:10000})
  assert.deepEqual(chartRequest('900',zoom,10000),{range:{start:875,end:924},iteration:900})
  assert.deepEqual(shiftRange(zoom,-50,10000),{start:351,end:400})
  assert.deepEqual(shiftRange(zoom,50,10000),{start:451,end:500})
  assert.deepEqual(shiftRange(zoom,-500,10000),{start:1,end:50})
  assert.deepEqual(shiftRange(zoom,50,477),{start:428,end:477})
  assert.deepEqual(shiftRange({start:1,end:1},1,2),{start:2,end:2})
})
