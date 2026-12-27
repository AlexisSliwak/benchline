const { test } = require('node:test')
const assert = require('node:assert/strict')
const { prepareSummary, summaryPreview, runMarkdown, runTsv } = require('../dist/shared/runMarkdown')

function report(times = [10,20,30,40]) {
  const processes = times.map((_,i) => ({id:'private-id-'+i,name:'Private '+i,selected:true}))
  const samples = processes.flatMap(({id},i) => [1000,times[i],times[i]].map((wallMs,j) => ({
    processId:id,iteration:j || 1,warmup:!j,errors:[],wallMs,rss:wallMs*1024*1024
  })))
  return {task:{processes,options:{warmups:1,iterations:2,units:1}},samples,
    state:'completed',iterations:2,completed:samples.length,total:samples.length,failed:0}
}

function sheet(text) {
  const [head,...rows] = text.split('\n').map(line => line.split('\t'))
  return rows.map(row => {
    assert.equal(row.length,head.length)
    return Object.fromEntries(head.map((name,i) => [name,row[i]]))
  })
}

test('a chosen baseline is marked even in a tie and uses the same denominator in both formats', () => {
  const run = report([10,20,20,40])
  const before = structuredClone(run)
  const md = runMarkdown(run,false,undefined,'time','p2')
  assert.match(md,/Process 1 .*0\.50×/)
  assert.match(md,/Process 2 .*Baseline/)
  assert.match(md,/Process 3 .*1\.00×/)
  assert.match(md,/Process 4 .*2\.00×/)
  assert.match(md,/Relative is mean ÷ baseline mean\./)
  const rows = sheet(runTsv(run,false,undefined,'time','p2'))
  assert.deepEqual(rows.map(r=>r.Baseline),['No','Yes','No','No'])
  assert.deepEqual(rows.map(r=>r['Mean / baseline mean']),['0.5','1','1','2'])
  const throughput = sheet(runTsv(run,false,undefined,'throughput','p2'))
  assert.deepEqual(throughput.map(r=>r['Mean / baseline mean']),['2','1','1','0.5'])
  for (const render of [runMarkdown,runTsv]) {
    const noRatios = render(run,false,undefined,'time','none')
    assert.doesNotMatch(noRatios,/Relative|Baseline|Mean \/|×|[Pp]rivate|zero/)
    assert.match(noRatios,/Process 4/)
  }
  assert.deepEqual(run,before)
})

test('only complete positive means are offered and failed or missing rows remain visible', () => {
  const run = report([1,2,3,4,0,6,12])
  run.samples[0].errors = ['Private warmup']
  run.samples[4].errors = ['Private iteration']
  run.samples[8].rss = null
  run.samples[11].iteration = 1
  run.failed = 2
  const data = prepareSummary(run,'memory')
  const preview = summaryPreview(data,false,undefined,'tsv','p6')
  assert.deepEqual(Object.values(preview.baselines),['Lowest mean','Process 6','Process 7','No ratios'])
  assert.doesNotMatch(JSON.stringify(preview),/[Pp]rivate/)
  const rows = sheet(preview.text)
  assert.deepEqual(rows.map(r=>r.Status),['Warmup failed','1 failed iteration','Missing metric values',
    'Incomplete iterations','Passed','Passed','Passed'])
  assert.deepEqual(rows.map(r=>r['Mean / baseline mean']),['','','','','0','1','2'])
  assert.deepEqual(rows.map(r=>r.Samples),['2','1','1','2','2','2','2'])
  assert.match(runMarkdown(run,false,undefined,'memory','p6'),/among the 3 processes that passed every execution with complete readings/)
  for (const invalid of ['p1','p2','p3','p4','p5','p8','__proto__','constructor','private-id-6']) {
    const fallback = summaryPreview(data,false,undefined,'tsv',invalid)
    assert.equal(fallback.text,runTsv(run,false,undefined,'memory'))
    assert.equal(fallback.baseline,'auto')
  }
  for (const patch of [{state:'stopped'},{state:'interrupted'},{state:'running'},{error:'Private'}]) {
    const partial = prepareSummary({...run,...patch},'memory')
    const preview = summaryPreview(partial,false,undefined,'markdown','p6')
    assert.deepEqual(Object.values(preview.baselines),['Unavailable'])
    assert.match(preview.text,/Warmup failed/)
    assert.match(preview.text,/This run is incomplete/)
    assert.doesNotMatch(preview.text,/Relative|Baseline|×|Private/)
  }
})

test('baseline labels obey the names switch and cannot introduce spreadsheet cells or formulas', () => {
  const run = report([1,2,3,4])
  run.task.processes[1].selected = false
  run.task.processes[2].name = '\n\u200d＝1+1\tPrivate\r\n@x'
  run.task.processes[3].name = run.task.processes[2].name
  const data = prepareSummary(run,'output:secret')
  const named = summaryPreview(data,true,undefined,'tsv','p2')
  const rows = sheet(named.text)
  assert.deepEqual(rows.map(r=>r.Baseline),['No','Yes','No'])
  assert.match(rows[1].Process,/^'\u200d＝1\+1 Private @x/)
  assert.notEqual(rows[1].Process,rows[2].Process)
  assert.ok(Object.values(named.baselines).some(label=>label.includes('Private @x')))
  const anonymous = summaryPreview(data,false,undefined,'tsv','p2')
  assert.deepEqual(sheet(anonymous.text).map(r=>r.Process),['Process 1','Process 2','Process 3'])
  assert.doesNotMatch(JSON.stringify(anonymous),/Private|@x|secret|private-id/)
})

test('one passing process, all-zero means, and overflow cannot produce misleading ratios', () => {
  for (const run of [report([10]),report([0,0]),report([10,Number.MAX_VALUE])]) {
    const data = prepareSummary(run)
    const preview = summaryPreview(data,false,undefined,'markdown','p1')
    assert.equal(preview.canCompare,false)
    assert.doesNotMatch(preview.text,/Relative|Baseline|×|NaN|Infinity/)
    assert.doesNotMatch(runTsv(run,false,undefined,'time','p1'),/Mean \/|Baseline|NaN|Infinity/)
  }
  const run = report([Number.MIN_VALUE,1,2])
  assert.deepEqual(sheet(runTsv(run,false,undefined,'time','p1')).map(r=>r['Mean / baseline mean']),['1','',''])
  assert.doesNotMatch(runMarkdown(run,false,undefined,'time','p1'),/—×|NaN|Infinity/)
})

test('a large report is read once while changing presentation and baseline', () => {
  const run = report(Array.from({length:100},(_,i)=>i+1))
  run.task.options.warmups = 0
  run.iterations = run.task.options.iterations = 200
  run.samples = run.task.processes.flatMap(({id},i)=>Array.from({length:200},(_,j)=>({
    processId:id,iteration:j+1,warmup:false,errors:[],wallMs:i+j+1
  })))
  run.total = run.completed = run.samples.length
  const data = prepareSummary(run,'time')
  Object.defineProperty(run,'samples',{get(){throw Error('Read all samples again')}})
  const tsv = summaryPreview(data,false,undefined,'tsv','p100').text
  assert.equal(sheet(tsv).length,100)
  assert.equal(sheet(tsv).at(-1).Baseline,'Yes')
  const md = summaryPreview(data,true,{median:false,p95:true,variation:true,range:false},'markdown','none').text
  assert.match(md,/Private 99/)
  assert.match(md,/P95/)
  assert.doesNotMatch(md,/Relative|Baseline|Median/)
})
