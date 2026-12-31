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

test('early exit with unread input keeps the actual exit code and native measurements',async t=>{
  const {execute,runtime}=await fixture(t)
  const task=make([spec('Done','process.exit(0)'),spec('Nonzero','process.exit(7)')])
  task.input={type:'text',value:'x'.repeat(512*1024)}
  for (const probe of [runtime.probe,undefined]) {
    runtime.probe=probe
    const {samples:[done,failed]}=await execute(task)
    assert.deepEqual(done.errors,[])
    assert.equal(done.code,0)
    assert.equal(failed.code,7)
    assert.deepEqual(failed.errors,['Expected exit code 0, received 7.'])
    if (probe) for (const s of [done,failed]) assert.ok(s.rss>0 && s.userMs!==null)
  }
})

test('Windows overrides replace inherited names regardless of case and preserve Node mode only for this runtime',async t=>{
  const {launchEnvironment}=require('../dist/desktop/checks')
  const original=Object.getOwnPropertyDescriptor(process,'platform')
  const electron=Object.getOwnPropertyDescriptor(process.versions,'electron')
  t.after(()=>{
    Object.defineProperty(process,'platform',original)
    if (electron) Object.defineProperty(process.versions,'electron',electron)
    else delete process.versions.electron
  })
  Object.defineProperty(process,'platform',{...original,value:'win32'})
  if (!electron) Object.defineProperty(process.versions,'electron',{configurable:true,value:'test'})
  const base={PATH:'old',electron_run_as_node:'1',VALUE:'inherited',SystemRoot:'root'}
  const env=launchEnvironment(base,'other.exe',[{key:'Path',value:'new'},{key:'value',value:'override'}])
  assert.deepEqual({...env},{Path:'new',value:'override',SystemRoot:'root'})
  const self=launchEnvironment(base,process.execPath.toUpperCase().replaceAll('\\','/'))
  assert.equal(self.ELECTRON_RUN_AS_NODE,'1')
  assert.ok(!Object.hasOwn(self,'electron_run_as_node'))
  assert.equal(base.PATH,'old')
})

test('inactive input never exposes a stale value in a command or materialized file',async t=>{
  const {execute}=await fixture(t)
  const task=make([spec('Read','',{args:['-e',
    'console.log([process.argv[1],require("node:fs").readFileSync(process.argv[2],"utf8")].join(":"))',
    '{{input}}','{{inputFile}}']})])
  task.input={type:'none',value:'stale'}
  const {previewValues}=require('../dist/shared/command')
  assert.equal(previewValues(task).get('input').value,'')
  assert.equal((await execute(task)).samples[0].stdout.text,':\n')
})

test('JSON pointers use JSON array indexes and numeric equality treats negative zero as zero',async t=>{
  const {execute}=await fixture(t)
  const task=make([spec('JSON',"console.log('{\"a\":[-0],\"b\":{\"length\":3,\"0\":0}}')")],{},[
    rule('json','{"b":{"0":-0,"length":3},"a":[0]}'),rule('pointer','0','/a/0'),
    rule('pointer','3','/b/length'),rule('pointer','1','/a/length'),rule('pointer','0','/a/00')
  ])
  task.measurements=['/a/length','/b/length'].map((selector,i)=>({
    id:'value'+i,name:'Count '+i,source:'result',format:'pointer',unit:'',selector,min:'',max:''
  }))
  const {samples:[s]}=await execute(task)
  assert.deepEqual({...s.reported},{value1:3})
  assert.equal(s.errors.length,3)
  assert.ok(s.errors.every(e=>/Missing JSON value at \/a\/(00|length)/.test(e)),s.errors.join('\n'))
})

test('text and JSON are decoded once per captured source even across metrics and rules',async t=>{
  const {execute}=await fixture(t)
  const body='{"count":42}'
  const task=make([spec('JSON','console.log(\'{"count":42}\')')],{},[
    rule('json',body),rule('pointer','42','/count'),rule('contains','count')
  ])
  task.measurements=[{id:'count',name:'Count',source:'stdout',format:'pointer',selector:'/count',unit:'',min:'',max:''}]
  const {parse}=JSON
  let reads=0
  t.mock.method(JSON,'parse',(text,...args)=>{
    if (text===body+'\n') reads++
    return parse(text,...args)
  })
  const run=await execute(task)
  assert.equal(run.failed,0)
  assert.equal(reads,1)
})

test('references reuse stable digests, detect replacement, and never reuse a missing file',async t=>{
  const {execute,root}=await fixture(t)
  const commands=require('../dist/desktop/invoke')
  const {captureFile}=commands
  const file=join(root,'reference')
  await writeFile(file,'hello')
  let reads=0
  t.mock.method(commands,'captureFile',async(...args)=>{reads++;return captureFile(...args)})
  const task=make([spec('Print','process.stdout.write("hello")')],{iterations:5},[rule('reference',file)])
  const run=await execute(task,{finished:async s=>{
    if (s.iteration===2) { await rm(file); await writeFile(file,'other') }
    if (s.iteration===3) await rm(file)
    if (s.iteration===4) await writeFile(file,'hello')
  }})
  assert.deepEqual(run.samples.map(s=>s.errors.length),[0,0,1,1,0])
  assert.match(run.samples[2].errors[0],/Output differs/)
  assert.ok(reads<=4,reads+' file reads')
})

test('plain commands need no temporary directories, and large text files stay private per execution',async t=>{
  const {execute}=await fixture(t)
  const fs=require('node:fs/promises')
  const {mkdtemp}=fs
  let directories=0
  t.mock.method(fs,'mkdtemp',(...args)=>{directories++;return mkdtemp(...args)})
  const run=await execute(make([spec('Plain','console.log(1)')]))
  assert.deepEqual(run.samples[0].errors,[])
  assert.equal(directories,0)
  const task=make([spec('Edit','',{stdin:{type:'none',value:''},args:['-e',
    'const fs=require("node:fs"),f=process.argv[1]; console.log(fs.statSync(f).size); fs.writeFileSync(f,"changed")',
    '{{inputFile}}']})],{iterations:2})
  task.input={type:'text',value:'x'.repeat(1024*1024)}
  assert.deepEqual((await execute(task)).samples.map(s=>s.stdout.text),['1048576\n','1048576\n'])
})

test('a cancelled or failed journal append never publishes an unsaved sample or loses the error',async t=>{
  const {runtime}=await fixture(t)
  const run=makeRun(make([spec('Print','console.log(1)')],{keep:'all'}),machineInfo(true,'test'))
  const controller=new AbortController()
  let notified=0
  await benchmark(run,runtime,controller.signal,{
    active(){},async persist(){controller.abort();throw Error('disk full')},async finished(){notified++}
  })
  assert.equal(run.state,'interrupted')
  assert.match(run.error,/disk full/)
  assert.equal(run.completed,0)
  assert.equal(run.samples.length,0)
  assert.equal(notified,0)
  await assert.rejects(stat(join(runtime.artifacts,run.id,'1')),{code:'ENOENT'})
})

test('a short command keeps both streams and reported metrics when opening the output files takes longer than the command',async t=>{
  const {execute,runtime}=await fixture(t)
  const fs=require('node:fs/promises')
  const children=require('node:child_process')
  const {spawn}=children, {open}=fs
  let exited
  t.mock.method(children,'spawn',(...args)=>{
    const child=spawn(...args)
    exited=new Promise(resolve=>child.once('exit',()=>setImmediate(resolve)))
    return child
  })
  t.mock.method(fs,'open',async(...args)=>{
    if (args[1]==='wx') await exited
    return open(...args)
  })
  const task=make([spec('Short',`process.stdout.write('done'); process.stderr.write('{"terms":42}')`)],{keep:'all'})
  task.measurements=[{id:'terms',name:'Terms',unit:'',source:'stderr',format:'pointer',selector:'/terms',min:'',max:''}]
  for (const probe of new Set([runtime.probe,undefined])) {
    runtime.probe=probe
    const run=await execute(task)
    const [sample]=run.samples
    assert.equal(sample.stdout.text,'done')
    assert.equal(sample.stderr.text,'{"terms":42}')
    assert.equal(sample.reported.terms,42)
    assert.deepEqual(sample.errors,[])
    for (const stream of ['stdout','stderr']) {
      const bytes=await readFile(join(runtime.artifacts,run.id,'1',stream))
      assert.equal(hash(bytes),sample[stream].sha256)
      assert.equal(bytes.toString(),sample[stream].text)
    }
  }
})

test('retaining a silent command still creates both empty output files',async t=>{
  const {execute,runtime}=await fixture(t)
  const run=await execute(make([spec('Silent','')],{keep:'all'}))
  assert.equal(run.failed,0)
  for (const stream of ['stdout','stderr']) {
    assert.equal(run.samples[0][stream].bytes,0)
    assert.equal((await stat(join(runtime.artifacts,run.id,'1',stream))).size,0)
  }
})

test('on-failure retention avoids scratch files for small passing streams, including empty ones',async t=>{
  const {execute}=await fixture(t)
  const fs=require('node:fs/promises')
  const temporary=t.mock.method(fs,'mkdtemp')
  const run=await execute(make([
    spec('Silent',''),
    spec('Small',"process.stdout.write('ok'); process.stderr.write('notice')"),
    spec('Boundary','process.stdout.write(Buffer.alloc(128*1024,2))')
  ],{keep:'errors',iterations:2}),{previews:false})
  assert.equal(run.failed,0)
  assert.ok(run.samples.every(s=>!s.artifact && !s.stdout.text && !s.stderr.text))
  assert.equal(run.samples[2].stdout.sha256,hash(Buffer.alloc(128*1024,2)))
  assert.equal(temporary.mock.callCount(),0)
})

test('failure retention keeps exact buffered and spilled bytes, silent streams and exit codes without previews',async t=>{
  const {execute,runtime}=await fixture(t)
  const fs=require('node:fs/promises')
  const temporary=t.mock.method(fs,'mkdtemp')
  const small=Buffer.from([255,0,3,208,123])
  const large=Buffer.alloc(128*1024+1,246)
  const run=await execute(make([
    spec('Failed check',"process.stdout.write(Buffer.from([255,0,3,208,123]))",{checks:[rule('empty')]}),
    spec('Both large',"process.stdout.write(Buffer.alloc(128*1024+1,246)); process.stderr.write(Buffer.alloc(128*1024+1,246));process.exitCode=7",{output:'exit'}),
    spec('Silent exit','process.exitCode=3',{output:'exit'}),
    spec('Pass','process.stdout.write(Buffer.alloc(256*1024))')
  ],{keep:'errors'}),{previews:false})
  assert.deepEqual(run.samples.map(s=>s.artifact),[true,true,true,false])
  assert.equal(run.failed,3)
  const file=(n,key)=>readFile(join(runtime.artifacts,run.id,String(n),key))
  assert.deepEqual(await file(1,'stdout'),small)
  assert.equal((await file(1,'stderr')).length,0)
  assert.deepEqual(await file(2,'stdout'),large)
  assert.deepEqual(await file(2,'stderr'),large)
  assert.equal(String(await file(2,'exit-code')),'7')
  assert.equal(String(await file(3,'exit-code')),'3')
  assert.equal((await file(3,'stdout')).length,0)
  assert.equal((await file(3,'stderr')).length,0)
  await assert.rejects(file(4,'stdout'),{code:'ENOENT'})
  assert.equal(temporary.mock.callCount(),2,'Both spilled streams share a directory for one execution')
  for(const call of temporary.mock.calls) await assert.rejects(stat(await call.result),{code:'ENOENT'})
})

test('failed output retention reports the problem and lets the next execution run',async t=>{
  const {execute,runtime}=await fixture(t)
  await writeFile(runtime.artifacts,'blocked')
  const task=make([
    spec('Wrong output',"process.stdout.write('unexpected')",{checks:[rule('empty')]}),
    spec('Next',"process.stdout.write('ok')")
  ],{keep:'errors'})
  const run=await execute(task)
  assert.equal(run.completed,2)
  assert.equal(run.failed,1)
  assert.equal(run.samples[0].artifact,false)
  assert.match(run.samples[0].errors.at(-1),/Could not retain output/)
  assert.equal(run.samples[1].stdout.text,'ok')
  assert.equal(await readFile(runtime.artifacts,'utf8'),'blocked')
})

test('an unavailable spill directory fails one capture without publishing partial output as a full file',async t=>{
  const {execute,runtime}=await fixture(t)
  const fs=require('node:fs/promises')
  t.mock.method(fs,'mkdtemp',async()=>{ throw Error('Scratch space unavailable') })
  const run=await execute(make([
    spec('Too big',"process.stdout.write(Buffer.alloc(256*1024,65))"),
    spec('Next',"process.stdout.write('ok')")
  ],{keep:'errors'}))
  assert.equal(run.failed,1)
  assert.match(run.samples[0].errors.join(' '),/Scratch space unavailable/)
  assert.equal(run.samples[0].stdout,null)
  await assert.rejects(stat(join(runtime.artifacts,run.id,'1','stdout')),{code:'ENOENT'})
  assert.equal(run.samples[1].stdout.text,'ok')
})

test('a partial spill on disk is not copied as a complete capture',async t=>{
  const {execute,runtime}=await fixture(t)
  const fs=require('node:fs/promises')
  const {open}=fs
  t.mock.method(fs,'open',async(path,flags,mode)=>{
    const handle=await open(path,flags,mode)
    if (flags==='wx' && path.endsWith('stdout')) {
      const write=handle.writeFile.bind(handle)
      t.mock.method(handle,'writeFile',async data=>{
        await write(data.subarray(0,16))
        throw Error('Spill write failed')
      })
    }
    return handle
  })
  const run=await execute(make([spec('Large',"process.stdout.write(Buffer.alloc(256*1024,65))")],{keep:'errors'}))
  assert.match(run.samples[0].errors.join(' '),/Spill write failed/)
  await assert.rejects(stat(join(runtime.artifacts,run.id,'1','stdout')),{code:'ENOENT'})
})

test('static launch fields resolve once per process and run while changing overrides still expand every step',async t=>{
  const {execute}=await fixture(t)
  const resolveEnv=t.mock.method(require('../dist/desktop/checks'),'launchEnvironment')
  const printable=spec('Print',"process.stdout.write(process.env.NUM)",{env:[{key:'NUM',value:'{{n}}'}]})
  const task=make([printable],{iterations:3,warmups:1})
  task.variables=[{key:'n',value:'one'}]
  const first=await execute(task)
  assert.deepEqual(first.samples.map(s=>s.stdout.text),Array(4).fill('one'))
  assert.equal(resolveEnv.mock.callCount(),1)
  task.variables[0].value='two'
  const second=await execute(task)
  assert.deepEqual(second.samples.map(s=>s.stdout.text),Array(4).fill('two'))
  assert.equal(resolveEnv.mock.callCount(),2)
  task.variables[0]={key:'n',value:'a\nb',cycle:true}
  printable.env[0].value='{{n}}-{{phase}}-{{iteration}}'
  const third=await execute(task)
  assert.deepEqual(third.samples.map(s=>s.stdout.text),['a-warmup-1','a-measure-1','b-measure-2','a-measure-3'])
})

test('buffered capture writes exact binary data while bounding small disk writes',async t=>{
  const {root}=await fixture(t)
  const {capture}=require('../dist/desktop/invoke')
  const fs=require('node:fs/promises')
  const {open}=fs
  const path=join(root,'chunks')
  let writes=0
  t.mock.method(fs,'open',async(...args)=>{
    const file=await open(...args)
    const write=file.writeFile.bind(file)
    file.writeFile=(...args)=>{writes++;return write(...args)}
    return file
  })
  const chunks=Array.from({length:2049},(_,i)=>Buffer.alloc(193,i))
  chunks.splice(900,0,Buffer.alloc(500000,17))
  const expected=Buffer.concat(chunks)
  const data=await capture(chunks,path,path,true,true,new AbortController().signal)
  assert.deepEqual(await readFile(path),expected)
  assert.deepEqual(data.body,expected)
  assert.equal(data.view.sha256,hash(expected))
  assert.ok(writes<15,writes+' writes')
})

test('custom validators receive real stream files and return useful diagnostics',async t=>{
  const {execute,runtime}=await fixture(t)
  const check={...rule('custom','{{node}}'),args:['-e',`const fs=require('node:fs')
const read=i=>fs.readFileSync(process.argv[i],'utf8').trim()
if(read(1)!=='yes'||read(2)!=='ok'||process.argv[3]!=='0'){ console.error('check failed at '+process.argv[4]); process.exitCode=1 }`,
    '{{result}}','{{stderr}}','{{exitCode}}','{{iteration}}']}
  const task=make([spec('Valid',"console.log('yes');console.error('ok')"),spec('Invalid',"console.log('no')")],{},[check])
  const run=await execute(task)
  assert.deepEqual(run.samples[0].errors,[])
  assert.equal(run.failed,1)
  assert.match(run.samples[1].errors[0],/check failed at 1/)
  task.options.keep='errors'
  const retained=await execute(task,{previews:false})
  assert.deepEqual(retained.samples.map(s=>s.artifact),[false,true])
  assert.deepEqual(retained.samples[0].errors,[])
  assert.match(retained.samples[1].errors[0],/check failed at 1/)
  assert.equal(await readFile(join(runtime.artifacts,retained.id,'2','stdout'),'utf8'),'no\n')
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

test('all compared processes use the same stream path even when only one changes or needs input',{skip:!existsSync(native)},async t=>{
  const {execute}=await fixture(t)
  const children=require('node:child_process')
  const {spawn}=children
  const modes=[]
  t.mock.method(children,'spawn',(file,args,options)=>{
    if (file===native) modes.push(args[0])
    return spawn(file,args,options)
  })
  const code='process.stdout.write(Buffer.alloc(512*1024,3))'
  const digest=hash(Buffer.alloc(512*1024,3))
  for (const [extra,expected] of [
    [{args:['-e',code,'{{iteration}}']},['','','','']],
    [{stdin:{type:'text',value:'data'}},['','','','']],
    [{},['.','.']]
  ]) {
    const run=await execute(make([spec('First',code),spec('Second',code,extra)],{iterations:2,order:'rotate'}))
    assert.equal(run.failed,0)
    assert.deepEqual(run.samples.map(s=>s.stdout.sha256),Array(4).fill(digest))
    assert.deepEqual(modes.splice(0),expected)
  }
})

test('identical no-input launches reuse only the helper, with fresh targets and byte-exact streams', {skip:!existsSync(native)},async t=>{
  const {execute,root}=await fixture(t)
  const code=[
    "const fs=require('node:fs')",
    "fs.appendFileSync('pids',process.ppid+' '+process.pid+'\\n')",
    "if (fs.readFileSync(0).length) process.exit(2)",
    "const index=fs.readFileSync('pids','utf8').trim().split('\\n').length",
    "process.stdout.write(Buffer.alloc(256*1024+index,index))",
    "process.stderr.write(Buffer.concat([Buffer.alloc(4),Buffer.alloc(300000,255-index)]))"
  ].join(';')
  const run=await execute(make([spec('Repeats',code)],{iterations:4,warmups:1,keep:'all'}))
  assert.equal(run.failed,0,run.samples[0]?.errors.join(' / '))
  const pids=(await readFile(join(root,'pids'),'utf8')).trim().split('\n').map(row=>row.split(' '))
  assert.equal(new Set(pids.map(row=>row[0])).size,1)
  assert.equal(new Set(pids.map(row=>row[1])).size,5)
  for(const [n,sample] of run.samples.entries()) {
    const i=n+1
    assert.equal(sample.stdout.sha256,hash(Buffer.alloc(256*1024+i,i)))
    assert.equal(sample.stderr.sha256,hash(Buffer.concat([Buffer.alloc(4),Buffer.alloc(300000,255-i)])))
    assert.ok(sample.userMs!==null && sample.rss>0)
  }
})

test('a late stream write failure retires the helper before another target can use it',{skip:!existsSync(native),timeout:15000},async t=>{
  const {Repeater,invoke}=require('../dist/desktop/invoke')
  const {root}=await fixture(t)
  const helper=new Repeater()
  const fs=require('node:fs/promises')
  const {open}=fs
  t.mock.method(fs,'open',async(...args)=>{
    const handle=await open(...args)
    if (args[0]===join(root,'stdout')) handle.writeFile=async()=>{
      // Let the helper finish while the final disk write is still pending.
      await new Promise(resolve=>setTimeout(resolve,100))
      throw Object.assign(Error('disk full'),{code:'ENOSPC'})
    }
    return handle
  })
  const config={probe:native,command:process.execPath,args:['-e',"console.log('ok')"],cwd:root,env:process.env,
    input:{type:'none',value:''},dir:root,timeoutMs:5000,signal:new AbortController().signal,preview:true,needText:false}
  try {
    const first=await invoke({...config,writeStreams:true},helper)
    assert.match(first.error,/disk full|storage is full/i)
    assert.equal(helper.child,undefined)
    const next=await invoke({...config,writeStreams:false},helper)
    assert.equal(next.error,'')
    assert.equal(next.stdout.view.text.trim(),'ok')
  } finally { await helper.close() }
})

test('a timed-out repeated command releases the helper and the next execution still runs',{skip:!existsSync(native),timeout:15000},async t=>{
  const {execute}=await fixture(t)
  const run=await execute(make([spec('Timeout only once',
    "const fs=require('fs'); if(!fs.existsSync('flag')){fs.writeFileSync('flag','');setTimeout(()=>{},15000)} else console.log('recovered')")],
    {iterations:3,timeoutMs:1000}))
  assert.equal(run.failed,1)
  assert.match(run.samples[0].errors[0],/Timed out/)
  assert.deepEqual(run.samples.slice(1).map(s=>s.stdout.text.trim()),['recovered','recovered'])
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
