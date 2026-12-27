const { test } = require('node:test')
const assert = require('node:assert/strict')
const { comparisonRows, comparisonResults } = require('../dist/shared/comparison')
const { runsOnDay } = require('../dist/shared/history')
const { restoreView } = require('../dist/shared/preferences')

test('history filters by local start date across midnight and restores only valid calendar dates', () => {
  const day = '2024-03-10'
  const runs = [new Date(2024,2,9,23,59),new Date(2024,2,10),new Date(2024,2,10,23,59),new Date(2024,2,11)]
    .map(start => ({startedAt:start.getTime()}))
  assert.equal(runsOnDay(runs),runs)
  assert.deepEqual(runsOnDay(runs,day),runs.slice(1,3))
  for (const good of [day,'2024-02-29','2000-12-31']) assert.equal(restoreView({historyDay:good},[]).historyDay,good)
  for (const bad of [null,[],{},1,'','0000-01-01','2024-1-1','2024-02-30','2025-02-29','2025-12-31T00:00Z'])
    assert.equal(restoreView({historyDay:bad},[]).historyDay,undefined)
})

function run(times,renamed=false) {
  const processes = times.map((_,i) => ({id:String(i),name:renamed && i===1 ? 'New name' : 'Process ' + i,selected:true}))
  const samples = times.map((wallMs,i) => ({processId:String(i),iteration:1,warmup:false,errors:[],wallMs}))
  return {task:{processes,options:{iterations:1,warmups:0,units:1},measurements:[]},iterations:1,state:'completed',samples}
}

test('comparison filters distinguish valid absolute differences, missing percentages and failed processes', () => {
  const a = run([2,3,0,6,5]), b = run([2,6,1,3,9],true)
  b.samples[4].errors.push('failed')
  const {rows} = comparisonRows(a,b,'time')
  const results = (group,query='') => comparisonResults(rows,'time',query,group)
  assert.deepEqual(results('All').counts,{All:5,Slower:2,Faster:1,Same:1,Unavailable:1})
  assert.deepEqual(results('Slower').visible.map(r=>r.p.id),['1','2'])
  assert.equal(results('Slower').visible[1].reason,'Zero baseline')
  assert.equal(results('Unavailable').visible[0].reason,'B · 1 failed iteration')
  assert.equal(results('All',' PROCESS 1 ').visible[0].after.spec.name,'New name')
  assert.equal(results('All','new name').visible[0].before.spec.name,'Process 1')
  assert.equal(results('All','failed').counts.All,0)
  assert.equal(results('Same','no match').visible.length,0)
  assert.deepEqual(comparisonResults(rows,'memory','','All').counts,{All:5,Higher:2,Lower:1,Same:1,Unavailable:1})
  const rate = comparisonRows(a,b,'throughput').rows
  assert.deepEqual(comparisonResults(rate,'throughput','','Slower').visible.map(r=>r.p.id),['1'])
  assert.deepEqual(comparisonResults(rate,'throughput','','Faster').visible.map(r=>r.p.id),['3'])
})

test('sorting leaves unavailable values last in either direction and preserves the baseline order and ties', () => {
  const a = run([10,2,0,7,2]), b = run([1,6,7,3,6])
  b.samples.splice(3)
  const {rows} = comparisonRows(a,b,'time')
  const order = (column,descending) => comparisonResults(rows,'time','','All',{column,descending}).visible.map(r=>r.p.id)
  assert.deepEqual(order('change',true),['1','0','2','3','4'])
  assert.deepEqual(order('change',false),['0','1','2','3','4'])
  assert.deepEqual(order('difference',true),['2','1','0','3','4'])
  assert.deepEqual(order('after',false),['0','1','2','3','4'])
  assert.deepEqual(order('before',true),['0','3','1','4','2'])
  assert.deepEqual(order('process',true),['4','3','2','1','0'])
  assert.deepEqual(rows.map(r=>r.p.id),['0','1','2','3','4'])
})
