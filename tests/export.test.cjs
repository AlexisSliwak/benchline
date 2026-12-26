const test = require('node:test')
const assert = require('node:assert/strict')
const { csv } = require('../dist/desktop/storage')
const { newTask } = require('../dist/shared/model')

const header = 'run_id,task,label,process,process_id,phase,iteration,started_utc,wall_ms,peak_rss_bytes,user_cpu_ms,system_cpu_ms,cpu_percent,units_per_second,page_faults,context_switches,stdout_bytes,stderr_bytes,result_bytes,result_sha256,exit_code,signal,passed,errors'

test('CSV ends the header with CRLF even when no samples were saved', () => {
  const run = { id: 'empty', name: 'Stopped', label: '', task: newTask('Stopped'), samples: [] }
  assert.equal(csv(run), header + '\r\n')
})

test('CSV preserves saved order, phases, quoted text, result sources and optional columns', () => {
  const task = newTask('Editable name')
  task.options.units = 10
  task.processes = [
    { id: '-one', name: '  =候補 "A"', output: 'exit' },
    { id: '__proto__', name: 'B, β', output: 'file' }
  ]
  task.variables = [
    { key: 'fixed', value: 'ignored' },
    { key: 'size', value: '-3\r\n+4', cycle: true },
    { key: 'kind', value: '\nx,"y"', cycle: true }
  ]
  task.measurements = [{ id: 'rate', name: '@Rate', unit: 'm/s' }, { id: 'n', name: 'N', unit: '' }]
  const sample = {
    processId: '-one', iteration: 1, warmup: true, startedAt: 0, wallMs: 4, rss: 0, userMs: 1, systemMs: 1,
    faults: null, switches: 2, stdout: { bytes: 9, sha256: 'stdout' }, stderr: null, file: { sha256: 'file' },
    resultBytes: 3, code: 0, signal: null, errors: [], reported: { rate: -1.25, n: 0 }
  }
  const run = { id: '-run', name: 'Title, "測試"', label: '\tlabel', task, samples: [
    sample,
    { ...sample, processId: '__proto__', warmup: false, wallMs: 0, code: null, signal: 'SIGTERM',
      errors: ['\rerror "a"', 'line\nbreak'], reported: undefined },
    { ...sample, warmup: false, iteration: 2 }
  ] }
  const title = `"'-run","Title, ""測試""","'\tlabel"`
  const first = `${title},"'  =候補 ""A""","'-one"`
  const time = '"1970-01-01T00:00:00.000Z"'
  const passed = '4,0,1,1,50,2500,"",2,9,"",3,"",0,"","true",""'
  assert.equal(csv(run), [
    header + `,"input.size","input.kind","'@Rate (m/s)","N"`,
    `${first},"warmup",1,${time},${passed},"'-3","",-1.25,0`,
    `${title},"B, β","__proto__","measurement",1,${time},0,0,1,1,"","","",2,9,"",3,"file","","SIGTERM",` +
      `"false","'\rerror ""a"" | line\nbreak","'-3","","",""`,
    `${first},"measurement",2,${time},${passed},"'+4","x,""y""",-1.25,0`,
    ''
  ].join('\r\n'))
})

test('CSV uses the selected stream and protects text in recovered numeric fields', () => {
  const task = newTask('Recovered')
  task.processes = [
    { id: 'a', name: 'A', output: 'stdout' },
    { id: 'b', name: 'B', output: 'stderr' }
  ]
  const sample = {
    iteration: 1, warmup: false, startedAt: 0, errors: [], rss: ' =1+1', resultBytes: 2,
    stdout: { bytes: 3, sha256: 'out' }, stderr: { bytes: 2, sha256: 'err' }
  }
  const run = { id: 'run', name: task.name, label: '', task,
    samples: task.processes.map(p => ({ ...sample, processId: p.id })) }
  const [, first, second] = csv(run).split('\r\n')
  assert.ok(first.includes(`,"' =1+1",`))
  assert.ok(first.includes(',3,2,2,"out",'))
  assert.ok(second.includes(',3,2,2,"err",'))
})

test('large and empty report exports preserve every field across write boundaries',()=>{
  const {reportChunks}=require('../dist/desktop/storage')
  const original=require('../resources/recordings.json')[0]
  for (const run of [{...original,samples:[]},structuredClone(original)]) {
    for (const sample of run.samples) sample.errors=['An error with quotes, "Unicode" and newlines\n'.repeat(400)]
    const chunks=[...reportChunks(run,'json')]
    if (run.samples.length) assert.ok(chunks.length>1)
    assert.deepEqual(JSON.parse(chunks.join('')),run)
    assert.equal([...reportChunks(run,'csv')].join(''),csv(run))
  }
})

test('CSV rejects a damaged field that would introduce extra columns', () => {
  const task = newTask('Recovered')
  task.processes = [{ id: 'a', name: 'A', output: 'exit' }]
  const sample = { processId: 'a', iteration: 1, startedAt: 0, errors: [], rss: ['bad",value,"text'] }
  assert.throws(() => csv({ id: 'run', name: task.name, label: '', task, samples: [sample] }), TypeError)
})
