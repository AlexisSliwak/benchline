// Refresh the bundled, explicitly marked example runs using real local commands.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { examples, machineInfo } from '../dist/desktop/examples.js'
import { benchmark, makeRun } from '../dist/desktop/runner.js'

const runtime = {
  probe: resolve('bin', process.platform === 'win32' ? 'probe.exe' : 'probe'),
  examples: resolve('resources'),
  artifacts: resolve('bin/artifacts')
}
const {version} = JSON.parse(await readFile('package.json','utf8'))
const machine = machineInfo(true, version)
const runs = []
for (const task of examples().tasks.reverse()) {
  if (process.argv[2] && task.id !== process.argv[2]) continue
  const run = makeRun(task, machine, 'Example run')
  run.example = true
  run.id = 'example-' + task.id
  await benchmark(run, runtime, new AbortController().signal, { active() {}, async finished(sample) {
    if (sample.errors.length) throw Error(sample.errors.join(', '))
  } })
  if (run.failed || run.state !== 'completed') throw Error(run.error || 'Incomplete recording')
  for (const spec of task.processes) {
    console.log(spec.name, run.samples.filter(s => s.processId === spec.id && !s.warmup).map(s => Math.round(s.wallMs)).join(' '))
  }
  runs.push(run)
}
const output = process.argv[2] ? 'bin/recording.json' : 'resources/recordings.json'
await writeFile(output, JSON.stringify(runs) + '\n')
