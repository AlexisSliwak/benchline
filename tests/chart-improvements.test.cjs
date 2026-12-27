const assert = require('node:assert/strict')
const test = require('node:test')
const { addChartPoint, chartHighlights, adjacentFailure, zoomRange } = require('../dist/shared/chartRange.js')

const series = (processId, rows) => ({
  points:new Map(rows.map(([iteration,value,failed,warmup=false]) => [iteration,{
    sample:{processId,iteration,warmup,errors:failed ? ['Failure'] : []},value
  }]))
})

test('chart extrema use only successful measurements in view and break ties by iteration then legend order',()=>{
  const a=series('a',[[1,999],[2,-100,true],[3,null],[4,200,false,true],[6,-1],[7,5],[8,0]])
  const b=series('b',[[2,null,true],[3,-1],[5,6,true],[6,5],[7,5],[9,-50]])
  const {low,high,failures}=chartHighlights([a,b],{start:2,end:8})
  assert.equal(low.sample,b.points.get(3).sample)
  assert.equal(high.sample,b.points.get(6).sample)
  assert.deepEqual(failures,[a.points.get(2).sample,b.points.get(2).sample,b.points.get(5).sample])
  const tied=chartHighlights([a,b],{start:7,end:7})
  assert.equal(tied.low.sample,a.points.get(7).sample)
  assert.equal(tied.high.sample,tied.low.sample)
  assert.equal(adjacentFailure(tied.failures,false),undefined)
  assert.deepEqual(chartHighlights([a],{start:2,end:4}),{low:undefined,high:undefined,failures:[a.points.get(2).sample]})
})

test('next and previous failures visit simultaneous errors, skip warmups and wrap in both directions',()=>{
  const a=series('a',[[8,0,true],[4,0,true],[9,0,true,true]])
  const b=series('b',[[2,0,true],[4,0,true]])
  const {failures}=chartHighlights([a,b],{start:1,end:9})
  assert.deepEqual(failures.map(s=>s.processId+s.iteration),['b2','a4','b4','a8'])
  assert.equal(adjacentFailure(failures,false),failures[0])
  assert.equal(adjacentFailure(failures,true),failures[3])
  for (const [i,from] of failures.entries()) {
    assert.equal(adjacentFailure(failures,false,from),failures[(i+1)%4])
    assert.equal(adjacentFailure(failures,true,from),failures.at(i-1))
  }
  assert.equal(adjacentFailure(failures,false,{iteration:3}),failures[1])
  assert.equal(adjacentFailure(failures,true,{iteration:7}),failures[2])
  assert.equal(adjacentFailure(failures,true,{iteration:1}),failures[3])
  assert.equal(adjacentFailure(failures,false,{iteration:8,processId:'a'}),failures[0])
})

test('keyboard zoom centers an inclusive window on the reading and stays inside the run',()=>{
  const full={start:1,end:21}
  assert.deepEqual(zoomRange(full,21,true),{start:6,end:16})
  assert.deepEqual(zoomRange(full,21,true,1),{start:1,end:11})
  assert.deepEqual(zoomRange(full,21,true,21),{start:11,end:21})
  assert.deepEqual(zoomRange({start:11,end:21},21,false,21),full)
  assert.deepEqual(zoomRange({start:8,end:9},21,true,8),{start:8,end:8})
  assert.deepEqual(zoomRange({start:1,end:1},21,false),{start:1,end:2})
  assert.deepEqual(zoomRange({start:1,end:1},1,true),{start:1,end:1})
})

test('repeated local records preserve every failure without choosing a timing by insertion order',()=>{
  const ok={iteration:2,processId:'one',errors:[],warmup:false}
  const first={...ok,errors:['a']}, second={...ok,errors:['b']}
  for (const samples of [[ok,first,second],[first,ok,second],[first,second,ok],[ok,ok]]) {
    const points=new Map()
    for (const item of samples) addChartPoint(points,item,12)
    const {failures,low,high}=chartHighlights([{points}],{start:2,end:2})
    assert.equal(low,undefined)
    assert.equal(high,undefined)
    assert.equal(points.get(2).value,null)
    assert.deepEqual(failures,samples.filter(s=>s.errors.length))
    if (failures.length) {
      assert.equal(points.get(2).sample,first)
      assert.equal(adjacentFailure(failures,false,{...ok,sample:first}),second)
      assert.equal(adjacentFailure(failures,false,{...ok,sample:second}),first)
    }
  }
})
