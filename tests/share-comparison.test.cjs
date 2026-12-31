const { test } = require('node:test')
const assert = require('node:assert/strict')
const { comparisonResults, comparisonRows } = require('../dist/shared/comparison')
const { prepareComparison, comparisonPreview } = require('../dist/shared/runMarkdown')

function report(times,example=false) {
  const names = ['Root','Private | `name`','\t\u200b=2+3\nPrivate','Minor','Zero','Failed']
  const processes=names.map((name,i)=>({id:'secret-id-'+i,name,selected:true,args:['secret-arg'],command:'secret',env:[{key:'secret'}]}))
  const task={name:'secret-task',processes,measurements:[{id:'score',name:'secret-score',unit:'secret-unit'}],
    options:{iterations:2,warmups:1,units:1}}
  const samples=processes.flatMap(({id:processId},i)=>[123,times[i],times[i]].map((wallMs,j)=>({
    processId,warmup:!j,iteration:j || 1,wallMs,reported:{score:123456},stdout:{text:'secret-text'},
    errors:i===5 && !j ? ['secret-failure'] : []
  })))
  return {id:'secret-id',label:'secret-label',state:'completed',machine:{cpu:'secret-machine'},example,task,samples,iterations:2}
}
const a=report([10,100,100,100,0,25],true)
const b=report([10,80,125,100.00005,20,50])
const comparison=comparisonRows(a,b,'time','median')
const filtered=(min,group='All',query='',sort)=>comparisonResults(comparison.rows,'time',query,group,sort,min)
const share=(visible,minimum=0)=>prepareComparison(comparison,visible,{minimum,exampleA:true,exampleB:false,differentTask:true,differentMachine:true})

test('the minimum percent is inclusive in either direction, with no implied percentage for an unavailable result',()=>{
  assert.deepEqual(filtered(0).counts,{All:6,Slower:3,Faster:1,Same:1,Unavailable:1})
  assert.deepEqual(filtered(20).counts,{All:2,Slower:1,Faster:1,Same:0,Unavailable:0})
  assert.equal(filtered(20).noPercent,2)
  assert.equal(filtered(25).visible[0].p.name,b.task.processes[2].name)
  assert.equal(filtered(25.01).visible.length,0)
  assert.equal(filtered(0.00001,'Slower').visible.length,2)
  assert.equal(filtered(20,'Faster','private').visible[0].change,-20)
  assert.equal(filtered(20,'All','failed').noPercent,1)
  assert.equal(filtered(0,'Unavailable').visible[0].reason,'A · Warmup failed\nB · Warmup failed')
})

test('decimal readings at the threshold survive floating point error without rounding actual changes',()=>{
  const {rows}=comparisonRows(report([.2,.2,.2,.2,.2,.2]),report([.3,.21,.19,.209999,.2,.1]),'time')
  const at=percent=>comparisonResults(rows,'time','','All',undefined,percent).visible.map(row=>row.p.name)
  assert.deepEqual(at(50),['Root'])
  assert.deepEqual(at(50.000001),[])
  assert.deepEqual(at(5),rows.slice(0,3).map(row=>row.p.name))
  assert.deepEqual(at(.00000000000001),rows.slice(0,4).map(row=>row.p.name))
})

test('a unitless metric missing on both sides still produces a valid Markdown table',()=>{
  const result=comparisonRows(a,b,'faults')
  const md=comparisonPreview(prepareComparison(result,result.rows,{}),false,'markdown')
  const divider=md.split('\n').find(line=>line.startsWith('| ---'))
  assert.ok(divider.split('|').slice(1,-1).every(cell=>/^---+:?$/.test(cell.trim())),divider)
})

test('summary follows filtered order, uses original process numbers and discloses differences without leaking inputs',()=>{
  const sorted=filtered(20,'All','Private',{column:'change',descending:true})
  const summary=share(sorted.visible,20)
  const md=comparisonPreview(summary,false,'markdown')
  assert.match(md,/Median.*Execution time/)
  assert.match(md,/2 of 6 processes/)
  assert.match(md,/20% or more/)
  assert.match(md,/A uses example data/)
  assert.match(md,/configurations differ/)
  assert.match(md,/machine or app version differs/)
  assert.match(md,/Process 3.*100.*125.*\+25.*\+25.*2\/2.*2\/2/)
  assert.match(md,/Process 2.*100.*80.*-20.*-20.*2\/2.*2\/2/)
  assert.ok(md.indexOf('Process 3')<md.indexOf('Process 2'))
  assert.doesNotMatch(md,/secret|Private|=2|Process [1456]/)
  const named=comparisonPreview(summary,true,'markdown')
  assert.ok(named.includes('`` Private \\| `name` ``'))
  assert.doesNotMatch(named,/secret|\u200b|\t/)
  const tsv=comparisonPreview(summary,false,'tsv')
  assert.doesNotMatch(tsv,/secret|Private|=2|Process [1456]/)
  const [head,p3,p2]=tsv.split('\n').map(line=>line.split('\t'))
  assert.equal(p3.length,head.length)
  assert.equal(p2.length,head.length)
  assert.equal(p2[head.indexOf('Change (%)')],'-20')
  assert.equal(p3[head.indexOf('B minus A (ms)')],'25')
  assert.equal(p3[head.indexOf('A samples')],'2')
  assert.ok(p2.some(text=>text.includes('configurations differ')))
  const namedTSV=comparisonPreview(summary,true,'tsv').split('\n')
  assert.equal(namedTSV.length,3)
  assert.match(namedTSV[1],/^'=2\+3 Private\t/)
  assert.equal(namedTSV[1].split('\t').length,head.length)
})

test('shared scope explains direction, name filtering and unavailable percentages without disclosing the query',()=>{
  const results=filtered(10,'Faster','')
  const summary=prepareComparison(comparison,results.visible,{minimum:10,filter:'Faster',noPercent:results.noPercent})
  assert.match(summary.scope,/Faster only/)
  assert.match(summary.scope,/2 processes hidden because no percentage is available/)
  assert.doesNotMatch(summary.scope,/Name filter/)
  const named=prepareComparison(comparison,filtered(10,'All','Private').visible,{minimum:10,filter:'All',nameFilter:true,noPercent:0})
  assert.match(named.scope,/Name filter applied/)
  assert.doesNotMatch(named.scope,/Private|All only|no percentage/)
  for(const format of ['tsv','markdown']) {
    assert.ok(comparisonPreview(summary,false,format).includes(summary.scope))
    assert.ok(comparisonPreview(named,false,format).includes(named.scope))
  }
})

test('filtered names that collide with numbered labels still use the original positions',()=>{
  const result=structuredClone(comparison)
  const visible=result.rows.slice(1,4)
  const names=['A','A','A (Process 2)']
  visible.forEach((row,i)=>row.p.name=names[i])
  const tsv=comparisonPreview(prepareComparison(result,visible,{}),true,'tsv')
  assert.deepEqual(tsv.split('\n').slice(1).map(row=>row.split('\t')[0]),['2 · A','3 · A','4 · A (Process 2)'])
})

test('zero, tiny deltas, failed warmups, absent processes and one-sided recordings stay distinguishable',()=>{
  const full=share(comparison.rows)
  const md=comparisonPreview(full,false,'markdown')
  assert.match(md,/Process 4.*\+.*5.*\+/)
  assert.match(md,/Process 5.*\+20.*—.*Zero baseline/)
  assert.match(md,/Process 6.*—.*—.*A · Warmup failed.*B · Warmup failed/)
  assert.doesNotMatch(md,/secret|Infinity|NaN/)
  const [head,,,,minor,zero,failed]=comparisonPreview(full,false,'tsv').split('\n').map(row=>row.split('\t'))
  assert.equal(+minor[head.indexOf('Change (%)')],comparison.rows[3].change)
  assert.equal(zero[head.indexOf('B minus A (ms)')],'20')
  assert.equal(zero[head.indexOf('Change (%)')],'')
  assert.equal(failed[head.indexOf('B minus A (ms)')],'')
  const partial=structuredClone(b)
  partial.task.processes[0].selected=false
  const result=comparisonRows(a,partial,'time')
  const preview=prepareComparison(result,result.rows,{})
  assert.match(comparisonPreview(preview,false,'markdown'),/Process 1.*—.*Only in A/)
})

test('custom metrics, empty views and unrecognized process rows cannot generate a clipboard summary',()=>{
  const custom=comparisonRows(a,b,'output:score')
  assert.equal(prepareComparison(custom,custom.rows,{}),undefined)
  assert.equal(share([]),undefined)
  assert.equal(share(custom.rows),undefined)
})
