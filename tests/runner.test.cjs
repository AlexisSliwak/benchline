const test = require('node:test')
const assert = require('node:assert/strict')
const { existsSync } = require('node:fs')
const { readFile, writeFile, mkdtemp, mkdir, rm, stat } = require('node:fs/promises')
const { createHash } = require('node:crypto')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const { newProcess, newTask, newRule } = require('../dist/shared/model')
const { taskError, processError } = require('../dist/shared/validate')
const { metric, processResults, stats, summarize } = require('../dist/shared/stats')
const { benchmark, makeRun, schedule, interpolate } = require('../dist/desktop/runner')
const { examples, machineInfo } = require('../dist/desktop/examples')

const native = resolve('bin',process.platform === 'win32' ? 'probe.exe' : 'probe')
const hash = v => createHash('sha256').update(v).digest('hex')
const rule = (kind,value='',extra='',source='result') => ({...newRule(kind),value,extra,source})
const spec = (name,code,options={}) => ({...newProcess(0),name,command:process.execPath,args:['-e',code],...options})
const make = (processes,options={},checks=[]) => {
  const task = newTask('Test')
  Object.assign(task.options,{iterations:1,warmups:0},options)
  return Object.assign(task,{processes,checks})
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'benchline-runner-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const runtime = {
    probe:existsSync(native) ? native : undefined,
    home:root, examples:resolve('resources'), artifacts:join(root,'retained')
  }
  async function execute(task,opts={}) {
    const run = makeRun(task,machineInfo(!!runtime.probe,'test'),'test',opts.previews ?? true)
    const active = []
    const signal = opts.controller?.signal || new AbortController().signal
    await benchmark(run,runtime,signal,{
      active(v){active.push(v); opts.active?.(v)},
      async finished(s){await opts.finished?.(s)}
    })
    assert.notEqual(run.state,'interrupted',run.error)
    assert.ok(run.endedAt >= run.startedAt)
    return run
  }
  return {root,runtime,execute}
}

test('input sweep demonstration verifies stdout and -o files and clearly identifies the optional error',async t=>{
  const {execute}=await fixture(t)
  const {task}=JSON.parse(await readFile('resources/series.benchline.json','utf8'))
  assert.equal(task.processes[2].selected,false)
  task.processes[2].selected = true
  Object.assign(task.options,{iterations:3,warmups:0,order:'random'})
  const run=await execute(task)
  assert.equal(run.completed,9)
  assert.equal(run.failed,3)
  for (const s of run.samples) {
    assert.equal(s.reported.terms,[1000000,10000000,50000000][s.iteration-1])
    if (s.processId==='sum-off-by-one') {
      assert.match(s.errors[0],/Mismatch at character/)
      assert.equal(s.artifact,true)
    } else assert.deepEqual(s.errors,[])
  }
})

test('the system sort executable handles piped text, a bad result, and a later -o result file',async t=>{
  const {execute}=await fixture(t)
  const windows = process.platform === 'win32'
  const separator = windows ? '\r\n' : '\n'
  const lines = values => values.join(separator) + separator
  const command = windows ? 'sort.exe' : 'sort'
  const path = windows ? join(process.env.SystemRoot,'System32','sort.exe') : '/usr/bin/sort'
  const expected = lines([1,3,3,9])
  const task = make([
    spec('Standard output','',{command,args:[]}),
    spec('Reversed','',{command,args:[windows ? '/r' : '-r']}),
    spec('Output file','',{command:path,args:[windows ? '/o' : '-o','{{output}}'],output:'file'})
  ],{},[rule('exact',expected)])
  task.input = {type:'text',value:lines([9,3,1,3])}
  const run = await execute(task)
  const [fromStdout,wrong,fromFile] = run.samples
  assert.deepEqual(fromStdout.errors,[])
  assert.equal(fromStdout.stdout.text,expected)
  assert.match(wrong.errors[0],/Mismatch at character 1/)
  assert.equal(wrong.stdout.text,lines([9,3,3,1]))
  assert.deepEqual(fromFile.errors,[])
  assert.equal(fromFile.file.sha256,fromStdout.stdout.sha256)
  assert.equal(run.failed,1)
  assert.equal(run.completed,3)
  assert.ok(run.samples.every(s=>s.wallMs>0))
})

test('arguments stay separate, literal and in order, including variable values',async t=>{
  const {root,execute} = await fixture(t)
  const cwd = 'with spaces'
  await mkdir(join(root,cwd))
  const args = ['','a b','one"two', 'one\\','semi;colon','*','-o','--flag=value','😺','{{literal}}','{{iteration}}','{{phase}}']
  const script = "process.stdout.write(JSON.stringify([process.argv.slice(1),process.cwd(),process.env.TEST_VAR]))"
  const p = spec('Arguments','',{args:['-e',script,'--',...args],cwd,env:[{key:'TEST_VAR',value:'{{literal}}'}]})
  const task = make([p],{warmups:1,iterations:2})
  task.variables=[{key:'literal',value:'$HOME & | {{notRecursive}}'}]
  const run = await execute(task)
  assert.equal(run.completed,3)
  for(const s of run.samples) {
    assert.deepEqual(s.errors,[])
    const expected = [...args.slice(0,-3),task.variables[0].value,String(s.iteration),s.warmup?'warmup':'measure']
    assert.deepEqual(JSON.parse(s.stdout.text),[expected,join(root,cwd),task.variables[0].value])
    assert.ok(s.wallMs>0)
    if(existsSync(native)) {
      assert.ok(s.rss>0)
      assert.ok(s.userMs>=0 && s.systemMs>=0)
      assert.ok(s.faults>=0)
    }
  }
  assert.throws(()=>interpolate('{{nope}}',{}),/Unknown variable/)
})

test('failed validations and launch errors are isolated from the rest of the benchmark',async t=>{
  const {execute} = await fixture(t)
  const task = make([
    spec('Good',"console.log('hello')"),
    spec('Wrong',"console.log('bye')"),
    spec('Missing','',{command:'this-does-not-exist-9bc8'}),
    spec('Disabled','',{selected:false}),
    spec('Exit',"console.log('hello'); process.exitCode=7"),
    spec('Again',"console.log('hello')")
  ],{warmups:1,iterations:2},[rule('exact','hello\n')])
  const events = []
  const run = await execute(task,{finished:s=>events.push([s.processId,s.errors.length])})
  assert.equal(run.completed,15)
  assert.equal(run.failed,9)
  assert.equal(events.length,15)
  assert.equal(run.state,'completed')
  assert.match(run.samples[1].errors[0],/Expected "hello\\n", received "bye\\n"/)
  assert.match(run.samples[2].errors[0],/not found|ENOENT/)
  assert.match(run.samples[3].errors[0],/received 7/)
  assert.equal(run.samples.filter(s=>!s.errors.length).length,6)
  assert.ok(!run.samples.some(s=>s.processId===task.processes[3].id))
  assert.equal(summarize(run.samples,'time').count,4)
})

test('binary stdin, arbitrary output paths, stale and missing files, retained output',async t=>{
  const {execute,root,runtime}=await fixture(t)
  const data = Buffer.from([0,255,2,3,4,16,192,191,99])
  await writeFile(join(root,'source file'),data)
  await writeFile(join(root,'stale'),data)
  const write = "const fs=require('node:fs');fs.writeFileSync(process.argv[2],fs.readFileSync(0)); console.error('done')"
  const command = spec('Copies stdin','',{
    output:'file',file:'{{dir}}/test {{iteration}}.bin',args:['-e',write,'--','-o','{{dir}}/test {{iteration}}.bin'],
    checks:[rule('bytes','9','9'),rule('sha256',hash(data)),rule('reference','source file'),rule('trim','done','','stderr')]
  })
  const task=make([command,spec('Stale','',{output:'file',file:'stale'}),spec('Missing','',{output:'file'})],{keep:'all'})
  task.input={type:'file',value:'source file'}
  const run=await execute(task)
  const [copy,stale,missing]=run.samples
  assert.deepEqual(copy.errors,[])
  assert.equal(copy.file.text,data.toString('hex'))
  assert.equal(copy.resultBytes,9)
  assert.equal(copy.file.binary,true)
  assert.deepEqual(await readFile(join(runtime.artifacts,run.id,'1/result')),data)
  assert.match(stale.errors[0],/unchanged/)
  assert.match(missing.errors[0],/not created/)
  assert.deepEqual(await readFile(join(root,'stale')),data)
})

test('text, stdin override, exact whitespace, JSON, regex, digest, byte and numeric rules',async t=>{
  const {execute}=await fixture(t)
  const task=make([
    spec('Text',"process.stdin.pipe(process.stdout)",{
      checks:[rule('exact','  hi \n'),rule('trim','hi'),rule('contains',' h'),rule('excludes','!'),
        rule('regex','^ +HI','i'),rule('nonempty'),rule('empty','','','stderr'),rule('sha256',hash('  hi \n'))]}),
    spec('JSON',"console.log(JSON.stringify({a:[3],b:{'k/y':false}}))",{
      checks:[rule('json','{"b":{"k/y": false}, "a":[3]}'),rule('pointer','false','/b/k~1y'),rule('pointer','3','/a/0')]}),
    spec('Numeric',"process.stdin.pipe(process.stderr)",{stdin:{type:'text',value:'42.01'},output:'stderr',
      checks:[rule('number','42','0.011'),rule('bytes','5','5'),rule('empty','','','stdout')]}),
    spec('Code','process.exitCode=12',{exitCodes:[3,12],output:'exit',checks:[rule('exact','12')]}),
    spec('Materialized','',{args:['-e',"process.stdout.write(require('node:fs').readFileSync(process.argv[1]))",'{{inputFile}}'],
      checks:[rule('exact','  hi \n')]})
  ])
  task.input={type:'text',value:'  hi \n'}
  const run=await execute(task)
  assert.deepEqual(run.samples.flatMap(s=>s.errors),[])
  assert.equal(run.samples[3].resultBytes,2)
})

test('custom validators receive real stream files and return useful diagnostics',async t=>{
  const {execute}=await fixture(t)
  const check={...rule('custom','{{node}}'),args:['-e',`const fs=require('node:fs')
const read=i=>fs.readFileSync(process.argv[i],'utf8').trim()
if(read(1)!=='yes'||read(2)!=='ok'||process.argv[3]!=='0'){ console.error('check failed at '+process.argv[4]); process.exitCode=1 }`,
    '{{result}}','{{stderr}}','{{exitCode}}','{{iteration}}']}
  const task=make([spec('Valid',"console.log('yes');console.error('ok')"),spec('Invalid',"console.log('no')")],{},[check])
  const run=await execute(task)
  assert.deepEqual(run.samples[0].errors,[])
  assert.equal(run.failed,1)
  assert.match(run.samples[1].errors[0],/check failed at 1/)
})

test('all supported verification errors name the mismatch, including exact newlines',async t=>{
  const {execute}=await fixture(t)
  const badRules = [rule('exact','1'),rule('trim','a'),rule('contains','q'),rule('excludes','1'),rule('regex','^xx'),
    rule('empty'),rule('nonempty','','','stderr'),rule('json','2'),rule('pointer','1','/x'),rule('number','3','0.1'),
    rule('bytes','200','500'),rule('sha256','f'.repeat(64)),rule('maxTime','0'),rule('maxMemory','0')]
  const run=await execute(make([spec('Rules',"console.log(1)")],{},badRules))
  assert.equal(run.samples[0].errors.length,badRules.length)
  assert.match(run.samples[0].errors[0],/character 2/)
  assert.match(run.samples[0].errors[8],/Missing JSON value/)
})

test('same-output reads reference digests only for selected peers and preserves ordering',async t=>{
  const {execute}=await fixture(t)
  const commands=require('../dist/desktop/invoke')
  const {invoke}=commands
  let reads=0
  t.mock.method(commands,'invoke',async launch=>{
    const result=await invoke(launch)
    const {view}=result.stdout
    const {sha256}=view
    Object.defineProperty(view,'sha256',{get(){reads++; return sha256}})
    return result
  })
  const first=spec('A',''), second=spec('B',''), third=spec('C','')
  const task=make([first,second,third],{iterations:2})
  const order=()=>[...schedule(task)].map(s=>s.spec.name).join('')
  await execute(task)
  third.selected=false
  third.checks=[rule('same')]
  assert.equal(order(),'ABBA')
  await execute(task)
  first.checks=[rule('same')]
  assert.equal(order(),'ABAB')
  await execute(task)
  second.selected=false
  task.checks=[rule('same')]
  await execute(task)
  assert.equal(reads,0)
  second.selected=true
  assert.equal((await execute(task)).failed,0)
  assert.ok(reads>0)
})

test('same-output reference is keyed by phase, iteration and stream, independent of schedule',async t=>{
  const {execute} = await fixture(t)
  for (const order of ['rotate','random','grouped']) {
    const list = [0,1,2].map(n=>spec('Reference ' + n,'',{args:['-e',n===2?"console.log('wrong')":"console.log(process.argv.slice(1).join('.'))",'{{iteration}}','{{phase}}']}))
    const task = make(list,{iterations:2,warmups:1,order},[rule('same')])
    const run = await execute(task)
    assert.equal(run.failed,3)
    assert.ok(run.samples.filter(s=>s.errors.length).every(s=>s.processId===list[2].id && /Different/.test(s.errors[0])))
  }
})

test('same-output checks cannot rank matching bytes from a failed reference',async t=>{
  const {execute}=await fixture(t)
  const first=spec('Original','console.log(42); process.exitCode=2')
  const task=make([first,spec('Copy A','console.log(42)'),spec('Copy B','console.log(42)')],
    {iterations:2,warmups:1,keep:'errors'},[rule('same')])
  const run=await execute(task)
  assert.equal(run.state,'completed')
  assert.equal(run.completed,9)
  assert.deepEqual(processResults(run).ranking,[])
  assert.equal(run.failed,9)
  for (const s of run.samples) {
    assert.equal(s.stdout.text,'42\n')
    assert.equal(s.artifact,true)
    if (s.processId===first.id) assert.deepEqual(s.errors,['Expected exit code 0, received 2.'])
    else {
      assert.equal(s.code,0)
      assert.equal(s.errors.length,1)
      assert.match(s.errors[0],/Matches first process .*Original.*failed/)
      assert.ok(s.errors[0].includes((s.warmup?'warmup ':'iteration ')+s.iteration))
      assert.doesNotMatch(s.errors[0],/Different|SHA-256/)
    }
  }
})

test('a process-only comparison depends on the reference checks for just its phase and iteration',async t=>{
  const {execute}=await fixture(t)
  const first=spec('Source',"console.log(42); console.error('{{phase}} {{iteration}}')",
    {checks:[rule('excludes','measure 1','','stderr')]})
  const copy=spec('Copy','console.log(42)',{checks:[rule('same','','','stdout')]})
  const other=spec('Independent','console.log(7)',{checks:[rule('trim','7')]})
  for (const order of ['rotate','random','grouped']) {
    const run=await execute(make([spec('Skipped','',{selected:false}),first,copy,other],{iterations:2,warmups:1,order}))
    assert.equal(run.completed,9)
    assert.equal(run.failed,2)
    assert.deepEqual(processResults(run).ranking.map(r=>r.spec.id),[other.id])
    for (const s of run.samples) {
      if (s.warmup || s.iteration===2 || s.processId===other.id) assert.deepEqual(s.errors,[])
      else if (s.processId===first.id) assert.match(s.errors[0],/Unexpected "measure 1"/)
      else assert.match(s.errors[0],/Matches first process \(stdout\).*Source.*failed/)
    }
  }
})

test('same-output accepts allowed exit codes, a single selection and a rule on the reference alone',async t=>{
  const {execute}=await fixture(t)
  const first=spec('Allowed','console.log(42); process.exitCode=2',{exitCodes:[2]})
  const single=await execute(make([first],{},[rule('same')]))
  assert.equal(single.failed,0)
  assert.equal(processResults(single).ranking.length,1)
  const compared=await execute(make([first,spec('Copy','console.log(42)')],{},[rule('same')]))
  assert.equal(compared.failed,0)
  assert.equal(processResults(compared).ranking.length,2)
  const referenceOnly=make([{...first,checks:[rule('same')]},spec('Other','console.log(7)')])
  const independent=await execute(referenceOnly)
  assert.equal(independent.failed,0)
  assert.equal(processResults(independent).ranking.length,2)
  referenceOnly.processes[0].exitCodes=[0]
  const failed=await execute(referenceOnly)
  assert.deepEqual(failed.samples[0].errors,['Expected exit code 0, received 2.'])
  assert.deepEqual(processResults(failed).ranking.map(r=>r.spec.name),['Other'])
})

test('same-output distinguishes an unavailable or invalid reference from a stream mismatch',async t=>{
  const {execute}=await fixture(t)
  const copy=spec('Copy','console.log(1); console.error(42)',{checks:[rule('same','','','stderr')]})
  const missing=await execute(make([spec('Missing','',{command:'missing-reference-9bc8'}),copy]))
  assert.match(missing.samples[0].errors[0],/not found|ENOENT/)
  assert.match(missing.samples[1].errors[0],/Missing.*failed/)
  const first=spec('Source','console.log(0); console.error(42)')
  const task=make([first,copy])
  task.measurements=[{id:'score',name:'Score',source:'stdout',format:'number',unit:'',selector:'',min:'1',max:''}]
  const invalid=await execute(task)
  assert.match(invalid.samples[0].errors[0],/Metric .*Score.*Expected at least 1/)
  assert.match(invalid.samples[1].errors[0],/Source.*failed/)
  assert.deepEqual(processResults(invalid).ranking,[])
  const wrong=spec('Wrong','console.log(0); console.error(7)',{checks:copy.checks})
  const mismatch=await execute(make([first,copy,wrong]))
  assert.equal(mismatch.failed,1)
  assert.match(mismatch.samples[2].errors[0],/Different.*Source.*SHA-256/)
})

test('same-output waits for reference output retention to finish',async t=>{
  const {execute,runtime}=await fixture(t)
  const first=spec('Original','console.log(42)')
  await writeFile(runtime.artifacts,'block retention for the first sample')
  const run=await execute(make([first,spec('Copy','console.log(42)')],{keep:'all'},[rule('same')]),{
    finished:s=>{if(s.processId===first.id) return rm(runtime.artifacts)}
  })
  assert.match(run.samples[0].errors[0],/Could not retain output/)
  assert.equal(run.samples[1].artifact,true)
  assert.match(run.samples[1].errors[0],/Original.*failed/)
  assert.deepEqual(processResults(run).ranking,[])
})

test('timeouts, errors and cancellation preserve completed samples and bound runtime',async t=>{
  const {execute}=await fixture(t)
  const hang=spec('Hang','setTimeout(()=>{},60000)')
  const task=make([hang,spec('Next',"console.log('after')")],{timeoutMs:750})
  const run=await execute(task)
  assert.match(run.samples[0].errors[0],/Timed out/)
  assert.equal(run.samples[1].stdout.text,'after\n')
  assert.equal(run.failed,1)
  const controller = new AbortController()
  const canceled=await execute(make([spec('First',''),hang]),{controller,active:s=>{
    if(s.processId===hang.id) setTimeout(()=>controller.abort(),100)
  }})
  assert.equal(canceled.completed,1)
  assert.equal(canceled.state,'stopped')
  assert.ok(canceled.endedAt - canceled.startedAt < 5000)
})

test('cancelling during process startup closes inherited pipes even when stdin goes unread',{timeout:20000},async t=>{
  const {execute}=await fixture(t)
  const task = make([spec('Slow reader','setTimeout(()=>{},10000)')],{keep:'errors',timeoutMs:8000})
  task.input={type:'text',value:'seed\r\n'}
  for(const ms of [1,4,8,12,16,20,24,28,32,36,40,45,50,60,75,100]){
    const controller=new AbortController()
    const run=await execute(task,{controller,active(){setTimeout(()=>controller.abort(),ms)}})
    assert.equal(run.state,'stopped','cancel at '+ms+' ms')
    assert.equal(run.completed,0)
    assert.ok(run.endedAt-run.startedAt < 3000,'cancellation waited for the target at '+ms+' ms')
  }
})

test('a timeout stops the target and descendants holding open its streams', {skip:!existsSync(native),timeout:10000},async t=>{
  const {execute,root}=await fixture(t)
  const code="const { spawn }=require('node:child_process');spawn(process.execPath,['-e',\"require('node:fs').writeFileSync('child-ready','yes');setTimeout(()=>{},10000)\"],{stdio:'inherit'});setTimeout(()=>{},10000)"
  const task=make([spec('Tree',code),spec('Continued',"console.log('done')")],{timeoutMs:1500})
  const run=await execute(task)
  assert.equal(await readFile(join(root,'child-ready'),'utf8'),'yes')
  assert.match(run.samples[0].errors[0],/Timed out/)
  assert.equal(run.samples[1].stdout.text,'done\n')
  assert.equal(run.failed,1)
  assert.ok(run.endedAt-run.startedAt<6500)
})

test('an independently detached process cannot hold the runner past a timeout',{skip:process.platform==='win32',timeout:7000},async t=>{
  const {execute,root}=await fixture(t)
  // The detached fixture exits as soon as the test releases it, even on failure.
  const marker = join(root,'hold')
  await writeFile(marker,'on')
  const helper = "const fs=require('node:fs');fs.writeFileSync('ready','yes');const timer=setInterval(()=>{if(!fs.existsSync('hold'))clearInterval(timer)},20);setTimeout(()=>clearInterval(timer),4000).unref()"
  const code="require('node:child_process').spawn(process.execPath,['-e',process.argv[1]],{stdio:'inherit',detached:true}).unref()"
  try {
    const task = make([spec('Detaches','',{args:['-e',code,helper]}),spec('Next',"console.log('after')")],{timeoutMs:600})
    const run=await execute(task)
    assert.equal(await readFile(join(root,'ready'),'utf8'),'yes')
    assert.match(run.samples[0].errors[0],/Timed out/)
    assert.ok(run.samples[0].wallMs < 2500)
    assert.equal(run.samples[1].stdout.text,'after\n')
  } finally { await rm(marker,{force:true}) }
})

test('large output is hashed entirely, saved only on failure and never compared as a truncated prefix',async t=>{
  const {root,execute}=await fixture(t)
  const data = Buffer.alloc(9*1024*1024, 97)
  const code='process.stdout.write(Buffer.alloc(9*1024*1024,97))'
  const task=make([spec('Large',code,{checks:[rule('sha256',hash(data)),rule('exact','a'.repeat(4096))]})],{keep:'errors'})
  const run=await execute(task)
  const s=run.samples[0]
  assert.equal(s.stdout.text.length,4096)
  assert.equal(s.stdout.truncated,true)
  assert.equal(s.stdout.bytes,data.length)
  assert.equal(s.errors.length,1)
  assert.match(s.errors[0],/8 MiB/)
  assert.equal((await stat(join(root,'retained',run.id,'1/stdout'))).size,data.length)
  const noPreview=await execute(make([spec('Private',"console.log('secret')",{checks:[rule('trim','secret')]})]),{previews:false})
  assert.equal(noPreview.failed,0)
  assert.equal(noPreview.samples[0].stdout.text,'')
})

test('wall time and output remain available with the optional probe missing',async t=>{
  const {runtime,execute}=await fixture(t)
  runtime.probe=undefined
  const result=await execute(make([spec('Ready',"console.log('ok')")]))
  const s=result.samples[0]
  assert.deepEqual(s.errors,[])
  assert.ok(s.wallMs>0)
  assert.equal(s.rss,null)
  assert.equal(metric(s,'cpu'),null)
  assert.equal(s.stdout.text,'ok\n')
})

test('statistics, validation, built-in examples, and rotating scheduling',async t=>{
  assert.deepEqual(stats([null]),null)
  const summary=stats([3,1,2,4,null])
  assert.equal(summary.median,2.5)
  assert.equal(summary.mean,2.5)
  assert.equal(summary.count,4)
  assert.ok(Math.abs(summary.p95 - 3.85) < 1e-10)
  assert.equal(metric({userMs:10,systemMs:5,wallMs:10},'cpu'),150)
  assert.equal(metric({wallMs:25},'throughput',300),12000)
  assert.ok(taskError(make([]),true))
  assert.ok(taskError(make([],{iterations:0})))
  assert.ok(processError(spec('Broken','',{checks:[rule('regex','[')]})))
  const task = make([spec('A',''),spec('B',''),spec('C','')],{iterations:3})
  assert.deepEqual([...schedule(task)].map(v=>v.spec.name),['A','B','C','B','C','A','C','A','B'])
  const {execute}=await fixture(t)
  for (const example of examples().tasks) {
    Object.assign(example.options,{iterations:1,warmups:0})
    const run=await execute(example)
    assert.deepEqual(run.samples.flatMap(s=>s.errors),[])
  }
})
