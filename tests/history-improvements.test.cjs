const { test } = require('node:test')
const assert = require('node:assert/strict')
const { sortHistory } = require('../dist/shared/history')
const { restoreView } = require('../dist/shared/preferences')
const { savedOutputPairs, savedOutput } = require('../dist/shared/comparison')

test('history sorts all matching runs without changing the source, breaking ties or promoting unknown durations', () => {
  const runs = [
    {id:'new',name:'Beta',label:'',startedAt:30,endedAt:null,iterations:4,failed:0,processes:1},
    {id:'short',name:'Alpha',label:'Release 10',startedAt:20,endedAt:30,iterations:2,failed:1,processes:4},
    {id:'long',name:'Alpha',label:'Release 2',startedAt:10,endedAt:50,iterations:2,failed:2,processes:2},
    {id:'example',name:'Example',label:'',startedAt:0,endedAt:25,iterations:2,failed:0,processes:1}
  ]
  const original = structuredClone(runs)
  const order = sort => sortHistory(runs,sort).map(r => r.id)
  assert.equal(sortHistory(runs),runs)
  assert.equal(sortHistory(runs,'newest'),runs)
  assert.deepEqual(order('oldest'),['example','long','short','new'])
  assert.deepEqual(order('task'),['short','long','new','example'])
  assert.deepEqual(order('label'),['long','short','new','example'])
  assert.deepEqual(order('duration'),['long','example','short','new'])
  assert.deepEqual(order('shortest'),['short','example','long','new'])
  assert.deepEqual(order('failures'),['long','short','new','example'])
  assert.deepEqual(order('processes'),['short','long','new','example'])
  assert.deepEqual(order('iterations'),['new','short','long','example'])
  assert.deepEqual(runs,original)
  for (const key of ['oldest','task','label','duration','shortest','failures','processes','iterations'])
    assert.equal(restoreView({historySort:key},runs).historySort,key)
  for (const bad of [undefined,null,1,{},['oldest'],'__proto__','constructor','future'])
    assert.equal(restoreView({historySort:bad},runs).historySort,undefined)
})

const capture = digit => ({bytes:20,sha256:digit.repeat(64),text:'same preview',truncated:true,binary:false})
const sample = (processId,iteration,extra={}) => ({
  processId,iteration,warmup:false,stdout:capture('a'),stderr:capture('b'),code:0,errors:[],...extra
})
const run = (processes,samples) => ({task:{processes},samples})
const spec = (id,output='stdout') => ({id,selected:true,name:'Repeated name',output})
const savedOutputs = (a,b,source) => savedOutputPairs(a,b).map(pair => ({...pair,...savedOutput(pair,source)}))

test('saved output matches use IDs, phases, iteration numbers and complete captures even for failed samples', () => {
  const a = run([spec('p'),spec('q')],[
    sample('q',1),sample('p',2),sample('p',1),sample('p',1,{warmup:true})
  ])
  const b = run([{...spec('p','file'),name:'Renamed'},spec('q')],[
    sample('p',1,{file:capture('b'),code:1,errors:['failed']}),
    sample('p',1,{warmup:true,file:capture('a')}),sample('q',1),sample('p',2,{file:capture('a')})
  ])
  const original = structuredClone([a,b])
  const result = savedOutputs(a,b,'result')
  assert.deepEqual(result.map(row=>row.match),[true,false,true,true])
  const changed = result[1]
  assert.equal(changed.a,a.samples[2])
  assert.equal(changed.b,b.samples[0])
  assert.equal(changed.specA.name,'Repeated name')
  assert.equal(changed.specB.name,'Renamed')
  assert.equal(changed.sourceA,'stdout')
  assert.equal(changed.sourceB,'file')
  assert.equal(changed.left,changed.a.stdout)
  assert.equal(changed.right,changed.b.file)
  assert.equal(savedOutputs(b,a,'result')[1].a,changed.b)
  for (const stream of ['stdout','stderr']) assert.ok(savedOutputs(a,b,stream).every(row => row.match))
  assert.deepEqual(savedOutputs(a,b,'exit').map(row=>row.match),[true,false,true,true])
  assert.deepEqual([a,b],original)
})

test('unpaired processes, ambiguous records and missing or incompatible output stay unavailable', () => {
  const a = run([spec('p'),spec('old'),{...spec('off'),selected:false}],[
    sample('p',1),sample('p',1),sample('p',2),sample('old',1),sample('off',1)
  ])
  const b = run([spec('p','exit'),spec('new')],[
    sample('p',1),sample('p',2,{stdout:null}),sample('p',3),sample('p',3),sample('new',1)
  ])
  const rows = savedOutputs(a,b,'result')
  assert.deepEqual(rows.map(row=>row.match),[null,null,null,null,null])
  assert.equal(rows[0].a,null)
  assert.equal(rows[0].b,b.samples[0])
  assert.equal(rows[2].a,undefined)
  assert.equal(rows[2].b,null)
  assert.equal(rows[3].specB,undefined)
  assert.equal(rows[4].specA,undefined)
  assert.equal(savedOutputs(a,b,'stdout')[1].match,null)
  assert.equal(savedOutputs(a,b,'exit')[1].match,true)
  assert.deepEqual(savedOutputs(run([],[]),run([],[]),'result'),[])
})
