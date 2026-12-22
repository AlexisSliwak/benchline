const test = require('node:test')
const assert = require('node:assert/strict')
const { newTask, newProcess, newRule, variableReader } = require('../dist/shared/model')
const { makeRun, benchmark } = require('../dist/desktop/runner')

const runtime = { examples: '', artifacts: '' }
const hooks = { active() {}, async finished() {} }
const command = (name, ...args) => ({ ...newProcess(0), name, command: '{{node}}', args })

test('cycling readers preserve empty rows, CRLF and lone CR across jumps and restarts', () => {
  for (const value of ['', '\n', 'one\r\ntwo\n', '\r\n\nx\ry\r', 'a\n'.repeat(32768),
    ['a'.repeat(63), 'b'.repeat(64), 'c'.repeat(65), '', '🙂'.repeat(8192)].join('\r\n'),
    'x'.repeat(65536), '\n'.repeat(8192) + 'a'.repeat(4096) + '\r\nb\n']) {
    const read = variableReader({ key: 'x', value, cycle: true })
    const rows = value.split(/\r?\n/)
    for (const i of [1, 3, 2, 4, 1, 10000, 7, 5, 8193, 10, 6, 8193, 1]) assert.equal(read(i), rows[(i - 1) % rows.length])
  }
})

test('expansion keeps variables in the run snapshot and failures local to a sample', async () => {
  const task = newTask('Cycles')
  Object.assign(task.options, { iterations: 3, warmups: 1, order: 'grouped' })
  task.variables = [{ key: '__proto__', value: 'a b\r\n{{phase}}\n', cycle: true }]
  task.processes = [
    command('Missing', '-e', '0', '{{constructor}}'),
    command('Literal', '-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))',
      '{{phase}}', '{{__proto__}}', '--x={{__proto__}}', '\\{{iteration}}')
  ]
  const first = makeRun(task, {})
  task.variables[0].value = 'changed'
  const second = makeRun(task, {})
  for (const run of [first, second]) {
    const saved = structuredClone(run.task)
    await benchmark(run, runtime, new AbortController().signal, hooks)
    assert.equal(run.state, 'completed')
    assert.equal(run.completed, 8)
    assert.equal(run.failed, 4)
    assert.deepEqual(run.task, saved)
    for (const s of run.samples) {
      if (s.processId === task.processes[0].id) {
        assert.deepEqual(s.errors, ['Unknown variable {{constructor}}.'])
        assert.equal(s.wallMs, null)
      } else {
        const value = run === first ? ['a b', '{{phase}}', ''][s.iteration - 1] : 'changed'
        const escaped = process.platform === 'win32' ? '\\' + s.iteration : '{{iteration}}'
        assert.deepEqual(JSON.parse(s.stdout.text), [s.warmup ? 'warmup' : 'measure', value, '--x=' + value, escaped])
      }
    }
  }
})

test('a task or process validator alone can request a fresh input file for each execution', async () => {
  const task = newTask('Validator input')
  Object.assign(task.options, { iterations: 2, warmups: 0 })
  task.input = { type: 'text', value: 'literal {{iteration}}\r\n' }
  const spec = command('Copy', '-e', 'process.stdin.pipe(process.stdout)')
  task.processes = [spec]
  const validator = { ...newRule('custom'), value: '{{node}}', args: [
    '-e', `const { readFileSync } = require('node:fs')
      const [input, result] = process.argv.slice(1)
      require('node:assert/strict').deepEqual(readFileSync(input), readFileSync(result))`,
    '{{inputFile}}', '{{result}}'
  ] }
  for (const owner of [task, spec]) {
    owner.checks = [validator]
    const run = makeRun(task, {})
    owner.checks = []
    await benchmark(run, runtime, new AbortController().signal, hooks)
    assert.equal(run.completed, 2)
    assert.deepEqual(run.samples.flatMap(s => s.errors), [])
    for (const s of run.samples) assert.equal(s.stdout.text, task.input.value)
  }
})

test('only expanded paths create temporary files, and cleanup follows each execution', async t => {
  const fs = require('node:fs/promises')
  const { basename } = require('node:path')
  const created = []
  for (const [operation, name] of [['mkdir', 'work'], ['writeFile', 'input']]) {
    const original = fs[operation]
    t.mock.method(fs, operation, (path, ...args) => {
      if (basename(path) === name) created.push(path)
      return original(path, ...args)
    })
  }
  const task = newTask('Temporary paths')
  Object.assign(task.options, { iterations: 1, warmups: 1 })
  task.input = { type: 'text', value: 'original' }
  const literal = command('Literal', '-e', 'process.stdin.pipe(process.stdout)')
  literal.stdin = { type: 'text', value: '{{inputFile}} {{dir}}' }
  literal.checks = [{ ...newRule('exact'), value: literal.stdin.value }]
  const check = command('Validator', '-e', '0')
  check.checks = [{ ...newRule('custom'), value: '{{node}}', args: [
    '-e', `const fs = require('node:fs'), [dir, path] = process.argv.slice(1)
      if (!fs.statSync(dir).isDirectory() || fs.readFileSync(path, 'utf8') !== 'original') process.exit(3)`,
    '{{dir}}', '{{inputFile}}'
  ] }]
  const output = command('Output', '-e', "require('node:fs').writeFileSync(process.argv[1], 'saved')", '{{output}}')
  output.output = 'file'
  task.processes = [literal, check, output]
  const run = makeRun(task, {})
  await benchmark(run, runtime, new AbortController().signal, hooks)
  assert.equal(run.completed, 6)
  assert.deepEqual(run.samples.flatMap(s => s.errors), [])
  for (const sample of run.samples) {
    if (sample.processId === literal.id) assert.equal(sample.stdout.text, literal.stdin.value)
    if (sample.processId === output.id) assert.equal(sample.file.text, 'saved')
  }
  assert.equal(new Set(created).size, 6)
  assert.deepEqual(created.map(p => basename(p)).sort(), ['input', 'input', 'work', 'work', 'work', 'work'])
  for (const path of created) await assert.rejects(fs.stat(path), { code: 'ENOENT' })
})
