const test = require('node:test')
const assert = require('node:assert/strict')
const { getEventListeners } = require('node:events')
const threads = require('node:worker_threads')
const { mkdtemp, rm } = require('node:fs/promises')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')

// Record every pattern worker so tests can check reuse, replacement and shutdown.
const workers = []
threads.Worker = class extends threads.Worker {
  constructor(...args) {
    super(...args)
    workers.push(this)
    this.exited = new Promise(done => this.once('exit', done))
  }
}
const { Patterns } = require('../dist/desktop/checks')
const { benchmark, makeRun } = require('../dist/desktop/runner')
const { machineInfo } = require('../dist/desktop/examples')
const { newProcess, newRule, newTask } = require('../dist/shared/model')

const slow = ['^(a+)+$', 'a'.repeat(40) + '!']
const rule = (value, extra = '') => ({ ...newRule('regex'), value, extra })
// Print exactly the given text, without the newline console.log would add.
const print = text => `process.stdout.write(${JSON.stringify(text)})`
const spec = (name, code, checks = []) => ({ ...newProcess(0), name, command: process.execPath, args: ['-e', code], checks })
const score = (selector, min = '', max = '') =>
  ({ id: 'score', name: 'Score', source: 'stdout', format: 'regex', selector, min, max, unit: 'points' })
const stopped = list => Promise.all(list.map(worker => worker.exited))
// Once a request settles, only the worker's late-error guard and the exit listener installed above remain.
const idle = worker => worker.listenerCount('message') === 0 && worker.listenerCount('error') === 1 && worker.listenerCount('exit') === 1

async function execute(t, processes, { checks = [], measurements = [], iterations = 1, warmups = 0, order = 'rotate', signal } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'benchline-patterns-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const task = newTask('Patterns')
  Object.assign(task.options, { iterations, warmups, order })
  Object.assign(task, { processes, checks, measurements })
  const run = makeRun(task, machineInfo(false, 'test'), 'test')
  const before = workers.length
  await benchmark(run, { home: root, examples: resolve('resources'), artifacts: join(root, 'retained') },
    signal ?? new AbortController().signal, { active() {}, async finished() {} })
  assert.notEqual(run.state, 'interrupted', run.error)
  return { run, started: workers.slice(before) }
}

test('a run reuses one pattern worker for checks and metrics, compiles each pattern afresh and then stops it', async t => {
  const checks = [rule('^\\d+ points$'), rule('4', 'g'), rule('4', 'y'), rule('POINTS', 'i')]
  for (const order of ['grouped', 'rotate']) {
    const { run, started } = await execute(t, [spec('First', print('42 points')), spec('Second', print('42 points'))], {
      checks, measurements: [score('^(\\d+) points')], iterations: 3, warmups: 1, order
    })
    assert.equal(run.completed, 8)
    assert.deepEqual(run.samples.flatMap(s => s.errors), [])
    assert.deepEqual(run.samples.map(s => s.reported.score), Array(8).fill(42))
    assert.equal(started.length, 1, order)
    await stopped(started)
  }
})

test('runs without patterns start no worker', async t => {
  const { run, started } = await execute(t, [spec('Plain', print('42'), [{ ...newRule('trim'), value: '42' }])], {
    measurements: [{ ...score(''), format: 'number' }], iterations: 2
  })
  assert.deepEqual(run.samples.flatMap(s => s.errors), [])
  assert.equal(run.samples[1].reported.score, 42)
  assert.equal(started.length, 0)
})

test('captures, missing matches and failed samples do not affect later matches', async t => {
  const { run, started } = await execute(t, [
    spec('Whole', print('7')),
    spec('Captured', print('took 12 ms')),
    spec('Missing', print('none')),
    spec('Mismatch', print('9'), [rule('^1')]),
    spec('After', print('8'))
  ], { measurements: [score('(?:took )?(\\d+)', '0', '50')] })
  assert.deepEqual(run.samples.map(s => s.reported.score), [7, 12, undefined, 9, 8])
  assert.match(run.samples[2].errors[0], /Metric “Score” · Expected a finite number/)
  assert.match(run.samples[3].errors[0], /No match for \/\^1\//)
  assert.deepEqual([0, 1, 4].flatMap(i => run.samples[i].errors), [])
  assert.equal(run.failed, 2)
  assert.equal(started.length, 1)
  await stopped(started)
})

test('a pattern over the 2 second limit fails only its own sample and the next pattern gets a new worker', { timeout: 15000 }, async t => {
  const { run, started } = await execute(t, [
    spec('Slow', print(slow[1]), [rule(slow[0]), rule('!$')]),
    spec('After', print('ok'), [rule('^ok$')])
  ])
  assert.equal(run.samples[0].errors.length, 1)
  assert.match(run.samples[0].errors[0], /exceeded the 2 second verification limit/)
  assert.deepEqual(run.samples[1].errors, [])
  assert.equal(started.length, 2)
  await stopped(started)
})

test('stopping a run while a pattern is matching ends it promptly and terminates the worker', { timeout: 15000 }, async t => {
  const controller = new AbortController()
  let abortedAt = 0
  const count = workers.length
  // Stop shortly after the pattern worker starts, well before the 2 second limit.
  const timer = setInterval(() => {
    if (workers.length === count) return
    clearInterval(timer)
    setTimeout(() => { abortedAt = Date.now(); controller.abort() }, 100)
  }, 5)
  const { run, started } = await execute(t, [
    spec('Slow', print(slow[1]), [rule(slow[0])]),
    spec('Never', print('later'), [rule('later')])
  ], { signal: controller.signal })
  assert.equal(run.state, 'stopped')
  assert.equal(run.completed, 0)
  assert.ok(abortedAt && Date.now() - abortedAt < 1000)
  assert.equal(started.length, 1)
  await stopped(started)
})

test('concurrent runs sharing one signal keep separate workers and results', async t => {
  const signal = new AbortController().signal
  const before = workers.length
  const runs = await Promise.all([['alpha', 1], ['beta', 2]].map(([name, n]) => execute(t, [
    spec(name, print(name + ' ' + n), [rule('^' + name + ' ' + n + '$')])
  ], { signal, iterations: 6, measurements: [score('^' + name + ' (\\d)$')] })))
  for (const [i, { run }] of runs.entries()) {
    assert.deepEqual(run.samples.flatMap(s => s.errors), [])
    assert.deepEqual(run.samples.map(s => s.reported.score), Array(6).fill(i + 1))
  }
  // The runs overlap, so count their workers together: two distinct workers serve all 24 requests.
  const started = workers.slice(before)
  assert.equal(started.length, 2)
  assert.notEqual(started[0], started[1])
  await stopped(started)
})

test('direct matches clean up listeners after results, errors and failed requests', async () => {
  const patterns = new Patterns()
  const signal = new AbortController().signal
  const before = workers.length
  for (let i = 0; i < 20; i++) assert.equal(await patterns.match('x', 'g', 'axb', signal), true)
  assert.equal(await patterns.match('a(\\d+)', '', 'a12 a34', signal, true), '12')
  assert.equal(await patterns.match('\\d+', '', 'n42', signal, true), '42')
  assert.equal(await patterns.match('z', '', 'abc', signal, true), null)
  assert.equal(await patterns.match('Z', '', 'abc', signal), false)
  assert.equal(workers.length - before, 1)
  const first = workers[before]
  assert.ok(idle(first))
  assert.equal(getEventListeners(signal, 'abort').length, 0)

  await assert.rejects(patterns.match('(', '', 'x', signal), SyntaxError)
  await first.exited
  // A value that cannot be cloned fails while sending, before the worker sees it.
  await assert.rejects(patterns.match('x', '', () => {}, signal), { name: 'DataCloneError' })
  assert.equal(await patterns.match('x', '', 'x', signal), true)
  const started = workers.slice(before)
  assert.equal(started.length, 3)
  assert.ok(idle(started[2]))
  assert.equal(getEventListeners(signal, 'abort').length, 0)

  const aborted = AbortSignal.abort(Error('Stopped first'))
  await assert.rejects(patterns.match('x', '', 'x', aborted), /Stopped first/)
  patterns.stop()
  patterns.stop()
  await stopped(started)
  assert.equal(workers.length - before, 3)
})

test('an invalid pattern error delivered after the request was stopped is ignored', async () => {
  const patterns = new Patterns()
  const controller = new AbortController()
  const before = workers.length
  assert.equal(await patterns.match('x', '', 'x', controller.signal), true)
  const pending = patterns.match('(', '', 'x', controller.signal)
  // The worker throws while this thread is busy, so its error arrives only after the stop.
  const end = Date.now() + 200
  while (Date.now() < end);
  controller.abort(Error('Stopped'))
  await assert.rejects(pending, /Stopped/)
  await workers[before].exited
  await new Promise(done => setImmediate(done))
  assert.equal(workers.length - before, 1)
})
