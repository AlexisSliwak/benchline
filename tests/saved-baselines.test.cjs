const assert = require('node:assert/strict')
const { test } = require('node:test')
const { restoreView, savedBaselines, baselineLimit, pinLimit } = require('../dist/shared/preferences')
const { comparisonPair, matchesHistoryStatus } = require('../dist/shared/history')

const runs = [
  {id:'last',taskId:'all'}, {id:'unrelated',taskId:'__proto__'},
  {id:'older',taskId:'all'}, {id:'first',taskId:'all'}
]
const candidates = runs.filter(r => r.taskId==='all')

test('baselines are distinct by task and lose stale IDs on view restore and deletion', () => {
  const data = {baselines:['missing','older','unrelated','older','last',null],historyStatus:'baselines'}
  const view = restoreView(data,runs)
  assert.deepEqual(view.baselines,['older','unrelated'])
  assert.equal(view.historyStatus,'baselines')
  const saved = savedBaselines(runs,view.baselines)
  assert.deepEqual(runs.filter(r=>matchesHistoryStatus(r,view.historyStatus,saved)),[runs[1],runs[2]])
  assert.deepEqual(restoreView(view,[runs[1]]).baselines,['unrelated'])
  assert.deepEqual(restoreView(view,[]).baselines,[])
  assert.equal(restoreView({baselines:'older'},runs).baselines,undefined)
  assert.equal(restoreView({},runs).baselines,undefined)
})

test('only baselines with unreadable headers survive missing from history, within the session limit', () => {
  const missing=Array.from({length:baselineLimit+1},(_,i)=>'locked-'+i)
  const ids=['deleted',missing[0],...missing,'older','last']
  const view=restoreView({baselines:ids},runs,[],new Set(missing))
  assert.deepEqual(view.baselines,['older',...missing.slice(0,baselineLimit-1)])
  assert.equal(savedBaselines(runs,view.baselines).size,1)
  const recovered=[...runs,{id:missing[0],taskId:'all'},{id:missing[1],taskId:'other'}]
  assert.deepEqual(restoreView(view,recovered).baselines,['older',missing[1]],'A new selection for the same task wins')
})

test('default pair respects a saved A, an explicitly opened B, and a single remaining run', () => {
  const pair = (target,saved) => comparisonPair(candidates,target,saved)
  assert.deepEqual(pair(),{a:'older',b:'last'})
  assert.deepEqual(pair('first'),{a:'last',b:'first'})
  assert.deepEqual(pair('older','first'),{a:'first',b:'older'})
  assert.deepEqual(pair('first','first'),{a:'first',b:'last'})
  assert.deepEqual(pair(undefined,'last'),{a:'last',b:'older'})
  assert.deepEqual(pair('missing','unrelated'),{a:'older',b:'last'})
  assert.deepEqual(comparisonPair([runs[1]],undefined,'unrelated'),{a:'',b:'unrelated'})
  assert.deepEqual(comparisonPair([]),{a:'',b:''})
})

test('baselines and task pins fit together in the session even for long IDs and escaped searches', () => {
  const ids = Array.from({length:100},(_,i)=>String(i).padEnd(100,'x'))
  const records = ids.map(id=>({id,taskId:id}))
  const metric = 'custom:'+ids[0]
  const view = restoreView({baselines:ids,pinned:ids,recent:ids,historyQuery:'\0'.repeat(500),historyStatus:'baselines',
    target:ids[0],filter:ids[1],currentTask:ids[0],historyAnchor:ids[0],historySort:'iterations',historyDay:'2026-12-30',
    dismissedUpdate:ids[1],taskSort:'processes',page:'report',reportFrom:{page:'compare',runId:ids[1]},
    comparison:{a:ids[0],b:'b'.repeat(100),metric,statistic:'median'},chart:{metric,bars:false},historySelection:[ids[0],'b'.repeat(100)]
  },[...records,{id:'b'.repeat(100),taskId:ids[0]}],records)
  assert.deepEqual(view.baselines,ids.slice(0,baselineLimit))
  assert.equal(view.pinned.length,pinLimit)
  assert.ok(JSON.stringify(view).length<=16384)
})
