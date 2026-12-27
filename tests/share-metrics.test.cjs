const { test } = require('node:test')
const assert = require('node:assert/strict')
const { runMarkdown, runTsv, summaryMetrics } = require('../dist/shared/runMarkdown')
const { MiB } = require('../dist/shared/stats')

const all = {median:true,p95:true,range:true,variation:true}
const none = {median:false,p95:false,range:false,variation:false}

function report(count = 2) {
  const processes = Array.from({length:count},(_,i) => ({id:'p'+i,name:'Private '+i,selected:true}))
  const task = {processes,options:{units:12,warmups:1,iterations:2},
    measurements:[{id:'secret',name:'Private rate',unit:'Private unit'}]}
  const samples = processes.flatMap(({id},i) => [1000,1,3].map((n,j) => ({
    processId:id, iteration:j || 1, warmup:j === 0, errors:[],
    wallMs:100*n*(i+1), rss:MiB*n*(i+1), userMs:150*n, systemMs:50*n,
    faults:0, switches:10*n, resultBytes:2048*n, reported:{secret:987654321}
  })))
  return {task,samples,state:'completed',iterations:2,total:samples.length,completed:samples.length,failed:0}
}

function table(text) {
  const [head,...lines] = text.split('\n').map(line => line.split('\t'))
  assert.equal(new Set(head).size,head.length)
  return lines.map(row => {
    assert.equal(row.length,head.length)
    return Object.fromEntries(head.map((name,i) => [name,row[i]]))
  })
}

test('a generated duplicate suffix cannot collide with a literal process name',()=>{
  const run=report(3)
  const names=['Build','Build','Build (Process 1)']
  run.task.processes.forEach((p,i)=>{ p.name=names[i] })
  const rows=table(runTsv(run,true))
  assert.equal(new Set(rows.map(row=>row.Process)).size,3)
})

test('the metric list only offers built-ins with successful measured readings, plus wall time', () => {
  const run = report()
  assert.deepEqual(summaryMetrics(run),['time','memory','cpu','cpuTime','user','system','throughput','size','faults','switches'])
  const [warmup,failed,only] = run.samples
  run.task.processes[1].selected = false
  failed.errors.push('Private failure')
  Object.assign(only,{rss:null,wallMs:0,userMs:null,faults:Infinity,switches:null,resultBytes:null})
  assert.deepEqual(summaryMetrics(run),['time','system'])
  assert.deepEqual(summaryMetrics({...run,samples:[warmup,failed]}),['time'])
  assert.deepEqual(summaryMetrics({...run,samples:[]}),['time'])
})

test('metric selection changes the measurements and units without exposing custom fields', () => {
  const run = report()
  const before = structuredClone(run)
  for (const [key,name,unit,mean] of [
    ['time','Execution time','ms',200],['memory','Peak memory','MiB',2],
    ['cpu','CPU usage','%',200],['cpuTime','Total CPU time','ms',400],
    ['user','User CPU time','ms',300],['system','Kernel CPU time','ms',100],
    ['throughput','Throughput','units/s',80],['size','Output size','B',4096],
    ['faults','Page faults','',0],['switches','Context switches','',20]
  ]) {
    const md = runMarkdown(run,false,all,key)
    const tsv = runTsv(run,false,all,key)
    const suffix = unit && ' (' + unit + ')'
    assert.ok(md.includes('Mean ± SD' + suffix))
    if (key === 'time') assert.match(md,/Wall time per execution/)
    else assert.ok(md.split('\n')[0].includes(name),'Identify the metric before the table, even when units match')
    const [row] = table(tsv)
    assert.equal(row.Metric,name)
    assert.equal(row['Mean' + suffix],String(mean))
    assert.doesNotMatch(md + tsv,/Private|987654321|NaN|Infinity|\(\)/)
  }
  for (const render of [runMarkdown,runTsv]) {
    for (const key of ['output:secret','__proto__','constructor']) {
      assert.equal(render(run,false,all,key),render(run,false,all))
    }
  }
  assert.deepEqual(run,before)
})

test('TSV keeps numeric fields independent, with the same options and a stable unit across runs', () => {
  const run = report()
  run.example = true
  const [row] = table(runTsv(run,false,all,'memory'))
  assert.deepEqual(row,{
    Process:'Process 1',Metric:'Peak memory','Mean (MiB)':'2','SD (MiB)':String(Math.SQRT2),
    'Median (MiB)':'2','P95 (MiB)':'2.9','Min (MiB)':'1','Max (MiB)':'3',
    'Variation (%)':String(Math.SQRT2*50),Samples:'2',Planned:'2','Mean / lowest mean':'1',
    Status:'Passed',Run:'Example data · Completed','Recorded executions':'6','Planned executions':'6','Failed executions':'0'
  })
  assert.doesNotMatch(runTsv(run,false,none),/Median|P95|Min|Max|Variation/)
  for (const s of run.samples) s.userMs *= 10
  assert.match(runMarkdown(run,false,all,'user'),/Mean ± SD \(s\).*P95 \(s\)/)
  assert.equal(table(runTsv(run,false,all,'user'))[0]['Mean (ms)'],'3000')
  assert.match(runMarkdown(run,false,all,'size'),/Mean ± SD \(B\).*P95 \(B\)/)
  assert.equal(table(runTsv(run,false,all,'size'))[0]['Mean (B)'],'4096')
})

test('highest throughput is the reference, while zero and unavailable comparisons stay unranked', () => {
  const run = report()
  const text = runMarkdown(run,false,all,'throughput')
  assert.match(text,/Relative is mean ÷ highest mean\./)
  assert.match(text,/Process 2 .*0\.50×/)
  assert.deepEqual(table(runTsv(run,false,all,'throughput')).map(row=>row['Mean / highest mean']),['1','0.5'])
  assert.deepEqual(table(runTsv(run,false,all,'memory')).map(row=>row['Mean / lowest mean']),['1','2'])
  for (const s of run.samples.slice(3)) s.wallMs *= .501
  assert.match(runMarkdown(run,false,all,'throughput'),/>0\.99×/)
  for (const render of [runMarkdown,runTsv]) {
    const zero = render(run,false,all,'faults')
    assert.doesNotMatch(zero,/Relative|Mean \/|×|NaN|Infinity/)
    for (const patch of [{state:'stopped'},{state:'interrupted'},{error:'Private interruption'}]) {
      const partial = render({...run,...patch},false,all,'memory')
      assert.match(partial,patch.state === 'stopped' ? /Stopped early/ : /Interrupted/)
      assert.doesNotMatch(partial,/Relative|Mean \/|×|Private/)
    }
  }
})

test('failed warmups, failed samples, gaps and missing readings stay visible but never set the reference', () => {
  const run = report(7)
  run.samples[0].errors.push('Private warmup')
  run.samples[5].errors.push('Private iteration')
  run.failed = 2
  run.samples[8].rss = null
  run.samples[11].iteration = 1
  run.samples.splice(12,3)
  run.completed = run.samples.length
  const text = runMarkdown(run,false,all,'memory')
  assert.match(text,/2 failed/)
  assert.match(text,/Missing metric values/)
  assert.match(text,/among the 2 processes/)
  const rows = table(runTsv(run,false,all,'memory'))
  assert.deepEqual(rows.map(r=>r.Status),['Warmup failed','1 failed iteration','Missing metric values',
    'Incomplete iterations','Not run','Passed','Passed'])
  assert.deepEqual(rows.map(r=>r.Samples),['2','1','1','2','0','2','2'])
  assert.deepEqual(rows.map(r=>r['Mean (MiB)']),['2','2','3','8','','12','14'])
  assert.deepEqual(rows.map(r=>r['Mean / lowest mean']),['','','','','','1',String(14/12)])
  assert.equal(rows[1]['SD (MiB)'],'')
  assert.equal(rows[1]['Variation (%)'],'')
  assert.ok(rows.every(r=>r['Failed executions'] === '2'))
  run.samples[1].resultBytes = run.samples[2].resultBytes = Number.MAX_VALUE
  const overflow = runTsv(run,false,all,'size')
  assert.equal(table(overflow)[0]['Mean (B)'],'')
  assert.doesNotMatch(text + overflow,/Private|NaN|Infinity/)
  assert.doesNotMatch(overflow,/—/)
})

test('opted-in TSV names cannot add spreadsheet cells, quoted rows or formulas', () => {
  const names = [' =1+1','\r\n+2','\u202e-3','\t@cmd','"=SUM(1)"','\u200d=hidden','＝1','＋2','－3','＠cmd',
    'Row\t2\n=3\r\na\0b','👩‍💻','\u202e','Same',' Same ']
  const run = report(names.length)
  run.task.processes.forEach((p,i) => { p.name = names[i] })
  const tsv = runTsv(run,true)
  assert.doesNotMatch(tsv,/[\0\r\u202e]/)
  const rows = table(tsv)
  assert.equal(rows.length,names.length)
  assert.ok(rows.slice(0,10).every(r=>r.Process.startsWith("'")))
  assert.deepEqual(rows.slice(10).map(r=>r.Process),[
    'Row 2 =3 a b','👩‍💻','Process 13','Same (Process 14)','Same (Process 15)'
  ])
  assert.ok(table(runTsv(run,false)).every((r,i)=>r.Process === 'Process '+(i+1)))
})
