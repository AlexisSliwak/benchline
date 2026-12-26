const { test } = require('node:test')
const assert = require('node:assert/strict')
const { runMarkdown } = require('../dist/shared/runMarkdown')
const { processResults, summarize } = require('../dist/shared/stats')

// The first time in each list is a warmup.
function report(times, patch = {}) {
  const processes = Object.keys(times).map(name => ({id:'id-' + name,name,selected:true}))
  const samples = processes.flatMap(({id,name}) => times[name].map((wallMs,i) => ({
    processId:id, iteration:i || 1, warmup:i === 0, wallMs, errors:[]
  })))
  const iterations = Math.max(...Object.values(times).map(list => list.length)) - 1
  return {
    task:{processes,options:{iterations,warmups:1,units:1}}, iterations, state:'completed',
    total:processes.length * (iterations + 1), completed:samples.length, failed:0, samples, ...patch
  }
}
function fail(run, ...indexes) {
  for (const i of indexes) run.samples[i].errors.push('check failed')
  run.failed += indexes.length
  return run
}
// Read the table as GitHub does: split on unescaped pipes, then unescape them.
function table(text) {
  const lines = text.split('\n').filter(line => line.startsWith('|'))
  const cells = line => {
    assert.match(line,/^\| .* \|$/)
    return line.slice(1,-1).split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|','|'))
  }
  const [head,rule,...rows] = lines.map(cells)
  assert.ok(rule.every(cell => /^-+:?$/.test(cell)))
  for (const row of rows) assert.equal(row.length,head.length)
  return rows.map(row => Object.fromEntries(head.map((name,i) => [name,row[i]])))
}
const column = (text, name) => table(text).map(row => row[name])
const allColumns = {median:true,p95:true,range:true,variation:true}

test('a passing run gives a short table that keeps names private until asked', () => {
  const run = report({'Old build':[900,30,32],'New build':[900,20,21]})
  const original = structuredClone(run)
  const lines = [
    '**Benchline results** · Completed · 6/6 executions passed', '',
    '| Process   | Mean ± SD (ms) | Median (ms) | Min–max (ms) | Samples | Relative |',
    '| --------- | -------------: | ----------: | -----------: | ------: | -------: |',
    '| Process 1 |   31.00 ± 1.41 |       31.00 |  30.00–32.00 |     2/2 |    1.51× |',
    '| Process 2 |   20.50 ± 0.71 |       20.50 |  20.00–21.00 |     2/2 |    1.00× |', '',
    'Wall time per execution, including startup.',
    'Samples are successful timings out of planned iterations, without warmups.',
    'Relative is mean ÷ lowest mean.'
  ]
  assert.equal(runMarkdown(run,false),lines.join('\n'))
  const named = runMarkdown(run,true)
  assert.deepEqual(column(named,'Process'),['`Old build`','`New build`'])
  assert.deepEqual(column(named,'Relative'),['1.51×','1.00×'])
  assert.match(runMarkdown({...run,example:true},false),/^\*\*Benchline example data\*\* · Completed/)
  assert.deepEqual(run,original)
})

test('optional columns can be combined without changing samples, relative times or the default table', () => {
  const run = report({First:[900,10,20,30],Second:[900,30,30,30]})
  const original = structuredClone(run)
  const standard = runMarkdown(run,false)
  assert.equal(runMarkdown(run,false,{median:true,p95:false,range:true,variation:false}),standard)
  for (let mask = 0; mask < 16; mask++) {
    const columns = {median:!!(mask & 1),p95:!!(mask & 2),range:!!(mask & 4),variation:!!(mask & 8)}
    const text = runMarkdown(run,false,columns)
    assert.deepEqual(table(text)[0],{
      Process:'Process 1','Mean ± SD (ms)':'20.00 ± 10.00',
      ...columns.median && {'Median (ms)':'20.00'},
      ...columns.p95 && {'P95 (ms)':'29.00'},
      ...columns.range && {'Min–max (ms)':'10.00–30.00'},
      ...columns.variation && {Variation:'50.00%'},
      Samples:'3/3',Relative:'1.00×'
    })
    assert.equal(table(text)[1].Relative,'1.50×')
    assert.equal(text.includes('95th percentile'),columns.p95)
    assert.equal(text.includes('percentage of the mean'),columns.variation)
    assert.doesNotMatch(text,/First|Second/)
  }
  assert.equal(runMarkdown(run,false),standard)
  assert.deepEqual(run,original)
})

test('P95 and variation use successful measured timings while incomplete rows stay unranked', () => {
  const run = fail(report({
    Failed:[999,10,20,900],Warmup:[888,20,20,20],Single:[777,15,null,null],
    Missing:[],Slow:[666,30,30,30],Slower:[555,60,60,60]
  }),3,4)
  const text = runMarkdown(run,true,allColumns)
  assert.deepEqual(column(text,'P95 (ms)'),['19.50','20.00','15.00','—','30.00','60.00'])
  assert.deepEqual(column(text,'Variation'),['47.14%','0.00%','—','—','0.00%','0.00%'])
  assert.deepEqual(column(text,'Status'),['1 failed iteration','Warmup failed','Missing times','Not run','Passed','Passed'])
  assert.deepEqual(column(text,'Relative'),['—','—','—','—','1.00×','2.00×'])
  assert.match(text,/among the 2 processes that passed every execution\./)
  assert.doesNotMatch(runMarkdown({...run,state:'stopped'},false,allColumns),/Relative|×/)
  const seconds = runMarkdown(report({A:[1,1200,1800]}),false,allColumns)
  assert.equal(table(seconds)[0]['P95 (s)'],'1.770')
  assert.equal(table(seconds)[0].Variation,'28.28%')
  const unusual = runMarkdown(report({A:[1,0,0],B:[1,Number.MAX_VALUE,Number.MAX_VALUE]}),false,allColumns)
  assert.deepEqual(column(unusual,'Variation'),['—','—'])
  assert.doesNotMatch(unusual,/NaN|Infinity|—%/)
})

test('private details never reach the summary, whichever names option is chosen', () => {
  const run = fail(report({'SECRET-name':[5,10,11],Other:[5,20,21]}),1)
  const secret = 'SECRET-other'
  Object.assign(run,{id:secret,taskId:secret,name:secret,label:secret,error:secret,startedAt:1234567890123,endedAt:1234567890999,
    machine:{platform:secret,arch:secret,cpu:secret,version:secret,cores:98765,ram:98765}})
  Object.assign(run.task,{id:secret,name:secret,cwd:secret,input:{type:'text',value:secret},variables:[{key:secret,value:secret}],
    checks:[{kind:'exact',value:secret,args:[secret]}],measurements:[{id:secret,name:secret,unit:secret}]})
  for (const p of run.task.processes) Object.assign(p,{command:secret,args:[secret],cwd:secret,file:secret,env:[{key:secret,value:secret}],color:'#987654'})
  for (const s of run.samples) {
    const capture = {text:secret,sha256:secret,bytes:98765}
    Object.assign(s,{stdout:capture,stderr:capture,file:capture,signal:secret,reported:{[secret]:98765}})
    if (s.errors.length) s.errors = [secret]
  }
  assert.doesNotMatch(runMarkdown(run,false),/SECRET|Other|98765|1234567/)
  assert.doesNotMatch(runMarkdown(run,false,allColumns),/SECRET|Other|98765|1234567/)
  const named = runMarkdown(run,true)
  assert.doesNotMatch(named.replace('SECRET-name',''),/SECRET|98765|1234567/)
  assert.deepEqual(column(named,'Process'),['`SECRET-name`','`Other`'])
})

test('failures stay visible, out of the statistics and out of the comparison', () => {
  const run = fail(report({
    Quick:[1,1,1,400], Warmup:[2,3,3,3], Both:[4,5,5,900], Slow:[7,20,20,20], Slower:[7,30,30,30]
  }),3,4,8,11)
  const text = runMarkdown(run,true)
  assert.match(text,/^\*\*Benchline results\*\* · Completed · 20\/20 executions recorded · 4 failed\n/)
  assert.deepEqual(column(text,'Status'),['1 failed iteration','Warmup failed','Warmup and iteration errors','Passed','Passed'])
  assert.deepEqual(column(text,'Samples'),['2/3','3/3','2/3','3/3','3/3'])
  assert.deepEqual(column(text,'Relative'),['—','—','—','1.00×','1.50×'])
  assert.match(text,/Relative is mean ÷ lowest mean among the 2 processes that passed every execution\.$/)
  // Neither the 400 ms failure nor the 1 ms warmup may shift the row.
  assert.equal(table(text)[0]['Mean ± SD (ms)'],'1.00 ± 0.00')
  assert.equal(table(text)[0]['Min–max (ms)'],'1.00–1.00')
})

test('the relative column follows the saved ranking and never covers partial or single results', () => {
  const times = {A:[1,10,10],B:[1,20,20]}
  const states = [
    [{state:'stopped'},'Stopped early'], [{state:'stopped',error:'private'},'Stopped early'],
    [{state:'interrupted'},'Interrupted'], [{state:'completed',error:'private'},'Interrupted']
  ]
  for (const [patch,word] of states) {
    const run = report(times,patch)
    const text = runMarkdown(run,true)
    assert.ok(text.startsWith(`**Benchline results** · ${word} · 6/6 executions recorded\n`),text)
    assert.deepEqual(processResults(run).ranking,[])
    assert.doesNotMatch(text,/Relative|×|private/)
    assert.match(text,/This run is incomplete, so its processes are not compared\.$/)
  }
  const oneLeft = runMarkdown(fail(report(times),1),true)
  assert.doesNotMatch(oneLeft,/Relative|×/)
  assert.match(oneLeft,/Fewer than two processes passed every execution, so none are compared\.$/)
  const single = runMarkdown(report({A:[1,10,10]}),true)
  assert.doesNotMatch(single,/Relative|×|compared|Status/)
  // Ties share the lowest mean. A gap too small to show must not look like one.
  assert.deepEqual(column(runMarkdown(report({A:[1,10],B:[1,10],C:[1,10.01]}),true),'Relative'),['1.00×','1.00×','<1.01×'])
  assert.doesNotMatch(runMarkdown(report({A:[1,0],B:[1,0]}),true),/Relative|×|NaN|Infinity/)
})

test('missing, repeated and unstarted samples are named even when the run has no errors', () => {
  const run = report({A:[1,10,11],B:[1,12,13],C:[1,14,15],D:[1,16,17]})
  run.samples[2].wallMs = null
  run.samples[5].iteration = 1
  run.samples = run.samples.filter(s => s.processId !== 'id-C' && !(s.warmup && s.processId === 'id-D'))
  const text = runMarkdown({...run,state:'stopped',completed:run.samples.length},true)
  assert.match(text,/ · Stopped early · 8\/12 executions recorded\n/)
  assert.deepEqual(column(text,'Status'),['Missing times','Incomplete iterations','Not run','Incomplete warmups'])
  assert.deepEqual(column(text,'Samples'),['1/2','2/2','0/2','2/2'])
  assert.deepEqual(Object.values(table(text)[2]).slice(1,5),['—','—','—','0/2'])
  // A completed run with a gap has no failures to count, so the status column has to show it.
  assert.deepEqual(column(runMarkdown({...run,samples:run.samples.slice(0,6)},true),'Status'),
    ['Missing times','Incomplete iterations','Not run','Not run'])
})

test('very small, large and unusual timings stay readable', () => {
  const cell = (list, name = 'Mean ± SD (ms)') => table(runMarkdown(report({A:[1,...list]}),true))[0][name]
  assert.equal(cell([0.0421,0.0425]),'0.0423 ± 0.0003')
  assert.equal(cell([0.42,0.44]),'0.430 ± 0.014')
  assert.equal(cell([1.5]),'1.50','One sample has no spread')
  assert.equal(cell([0,0]),'0.00 ± 0.00')
  assert.equal(cell([500,500.001]),'500.00 ± <0.01','A real spread must not look like zero')
  assert.equal(cell([0.0001,900],'Min–max (ms)'),'<0.01–900.00')
  assert.equal(cell([1e-300]),'<0.000000001')
  assert.equal(cell([1234.5,1236.5],'Mean ± SD (s)'),'1.236 ± 0.001')
  assert.equal(cell([1234.5,1236.5],'Median (s)'),'1.236')
  assert.equal(cell([Number.MAX_VALUE,Number.MAX_VALUE]),'—')
  assert.equal(cell([1e20],'Mean ± SD (s)'),'1.00e+17')
  // One unit for the whole table keeps rows comparable.
  assert.deepEqual(column(runMarkdown(report({A:[1,0.5],B:[1,2500]}),true),'Mean ± SD (ms)'),['0.500','2,500.00'])
  const run = report({A:[1,...Array.from({length:500},(_,i) => 1 + i * 97 % 499 / 7)]})
  assert.equal(table(runMarkdown(run,true))[0]['Mean ± SD (ms)'].split(' ')[0],summarize(run.samples,'time').mean.toFixed(2))
})

test('untrusted names stay inside one code span and one table cell', () => {
  const read = name => {
    const run = report({A:[1,10],B:[1,20],C:[1,30]})
    run.task.processes[1].name = name
    const text = runMarkdown(run,true)
    assert.equal(text.split('\n').length,11,JSON.stringify(name))
    assert.doesNotMatch(text,/[^\n\P{C}]/u)
    const rows = table(text)
    assert.deepEqual(rows.map(row => row.Relative),['1.00×','2.00×','3.00×'])
    assert.equal(rows[0].Process,'`A`')
    return rows[1].Process
  }
  for (const name of ['@octocat','#12 org/repo#3','https://evil.example/?a=1','[x](javascript:alert(1))','![x](//evil.example/x.png)',
    '</table><script>alert(1)</script>','<!-- x','&#64;octocat','**b** ~~s~~ :smile: $x$','x\\','--- | ---','| a | b |','{{node}}','|'.repeat(120)]) {
    assert.equal(read(name),'`' + name + '`')
  }
  assert.equal(read('one\r\n| two |\n\n# three'),'`one | two | # three`')
  assert.equal(read('  spaced \t\u2028 out '),'`spaced out`')
  assert.equal(read('`tick`'),'`` `tick` ``')
  assert.equal(read('a```b'),'````a```b````')
  // Renderers disagree on a backslash before an escaped pipe, so keep them apart.
  assert.equal(read('a\\|b'),'`a\\ |b`')
  assert.equal(read('\u202egnp.exe\u2069'),'`gnp.exe`')
  assert.equal(read('a\u200b\u{e0041}b\ud800'),'`a b`')
  for (const name of ['\u200b','\u202e\u2066','\ud800']) assert.equal(read(name),'Process 2','An invisible name needs a label')
  const joined = report({'👩‍💻 می‌خواهم':[1,10]})
  assert.match(runMarkdown(joined,true),/`👩‍💻 می‌خواهم`/)
})

test('distinguish identical display names and never attach a multiplier to an unavailable ratio', () => {
  const run = report({A:[1,Number.MIN_VALUE],B:[1,20],C:[1,30]})
  run.task.processes[0].name = 'Build'
  run.task.processes[1].name = ' Build '
  const named = runMarkdown(run,true)
  assert.deepEqual(column(named,'Process'),['`Build` (Process 1)','`Build` (Process 2)','`C`'])
  assert.deepEqual(column(named,'Relative'),['1.00×','—','—'])
  assert.doesNotMatch(runMarkdown(run,false),/Build|—×|NaN|Infinity/)
})

test('a long process list keeps every row without one name widening the rest', () => {
  const names = Array.from({length:100},(_,i) => 'Build ' + (i + 1))
  const run = report(Object.fromEntries(names.map((name,i) => [name,[1,i + 1]])))
  run.task.processes[40].name = 'long '.repeat(24)
  const text = runMarkdown(run,true)
  const rows = table(text)
  assert.equal(rows.length,100)
  assert.equal(rows[99].Process,'`Build 100`')
  assert.equal(rows[40].Process,'`' + 'long '.repeat(24).trim() + '`')
  assert.equal(text.split('\n').filter(line => line.length > 110).length,1)
  assert.equal(table(runMarkdown(run,false))[99].Process,'Process 100')
  // Unselected processes took no part in the run.
  run.task.processes[0].selected = false
  assert.equal(table(runMarkdown(run,true)).length,99)
})
