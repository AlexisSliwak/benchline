import { randomInt, randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { describeError, pushSample, selected, variableReader, type Active, type Machine, type ProcessSpec,
  type Run, type Sample, type Task } from '../shared/model'
import { taskError } from '../shared/validate'
import { expandTokens } from '../shared/command'
import { capture, captureFile, invoke, signature, type Launch } from './invoke'
import { extractMetrics, launchEnvironment, needsText, verify, type Fingerprints, type Sources } from './checks'

export type Runtime = { probe?: string; examples: string; artifacts: string; home?: string }
type Context = { runtime: Runtime; run: Run; signal: AbortSignal; baselines: Map<string, Fingerprints> }

export function makeRun(task: Task, machine: Machine, label = '', previews = true): Run {
  const error = taskError(task, true)
  if (error) throw Error(error)
  if (typeof label !== 'string' || label.length > 150) throw Error('Run labels can have up to 150 characters.')
  const { iterations, warmups } = task.options
  return {
    id: randomUUID(), taskId: task.id, name: task.name, task: structuredClone(task), machine, label, previews,
    state: 'running', startedAt: Date.now(), endedAt: null,
    iterations, processes: selected(task).length, total: selected(task).length * (iterations + warmups),
    failed: 0, completed: 0, samples: []
  }
}

/** Keep the reference first when comparing byte-for-byte, including in shuffled runs. */
export function* schedule(task: Task) {
  const list = selected(task)
  const fixed = [...task.checks, ...list.flatMap(p => p.checks)].some(c => c.kind === 'same') ? 1 : 0
  const { order, warmups, iterations } = task.options
  for (const warmup of [true, false]) {
    const count = warmup ? warmups : iterations
    if (order === 'grouped') {
      for (const spec of list) for (let iteration = 1; iteration <= count; iteration++) yield { spec, warmup, iteration }
    } else {
      for (let iteration = 1; iteration <= count; iteration++) {
        const tail = list.slice(fixed)
        if (order === 'random') {
          for (let i = tail.length - 1; i > 0; i--) {
            const j = randomInt(i + 1)
            ;[tail[i], tail[j]] = [tail[j], tail[i]]
          }
        } else if (tail.length > 1) tail.push(...tail.splice(0, (iteration - 1) % tail.length))
        for (const spec of list.slice(0, fixed).concat(tail)) yield { spec, warmup, iteration }
      }
    }
  }
}

function prepare(task: Task) {
  const variables = new Map(task.variables.map(pair => [pair.key, variableReader(pair)]))
  // Check raw templates once, including tokens used only by validators. Paths stay per execution.
  const files = new Map<ProcessSpec | Task['checks'], boolean>()
  function usesInputFile(value: ProcessSpec | Task['checks']) {
    if (!files.has(value)) files.set(value, JSON.stringify(value).includes('{{inputFile}}'))
    return files.get(value)
  }
  return { variables, usesInputFile }
}

export function interpolate(value: string, vars: Record<string, string>, lookup?: (name: string) => string | undefined) {
  if (!value.includes('{{')) return value
  return expandTokens(value, process.platform === 'win32', name => {
    const result = Object.hasOwn(vars, name) ? vars[name] : lookup?.(name)
    if (result === undefined) throw Error(`Unknown variable {{${name}}}.`)
    return result
  })
}

type SetupContext = Context & { prepared?: ReturnType<typeof prepare> }
async function setup(ctx: SetupContext, spec: ProcessSpec, sample: Sample, dir: string) {
  const { task, previews } = ctx.run
  const { runtime, signal } = ctx
  const home = runtime.home ?? homedir()
  const scratch = join(dir, 'work')
  await mkdir(scratch)
  const { variables, usesInputFile } = ctx.prepared ??= prepare(task)
  const vars: Record<string, string> = {
    task: task.name, process: spec.name, iteration: String(sample.iteration),
    phase: sample.warmup ? 'warmup' : 'measure', output: join(scratch, 'output'), dir: scratch,
    node: process.execPath, examples: runtime.examples
  }
  const expand = (value: string, extra?: Record<string, string>) => interpolate(value, vars, name =>
    extra && Object.hasOwn(extra, name) ? extra[name] : variables.get(name)?.(sample.iteration))
  const base = resolve(home, expand(task.cwd))
  vars.input = task.input.type === 'file' ? resolve(base, expand(task.input.value)) : task.input.value
  vars.inputFile = task.input.type === 'file' ? vars.input : join(dir, 'input')
  const cwd = resolve(base, expand(spec.cwd))
  const command = expand(spec.command)
  const args = spec.args.map(a => expand(a))
  const baseEnv = spec.inheritEnv ? { ...process.env } : {}
  for (const { key, value } of spec.env) baseEnv[key] = expand(value)
  const env = launchEnvironment(baseEnv, command)
  const input = spec.stdin.type === 'task' ? { ...task.input, value: vars.input }
    : spec.stdin.type === 'file' ? { ...spec.stdin, value: resolve(cwd, expand(spec.stdin.value)) } : spec.stdin
  const rules = task.checks.concat(spec.checks)
  const writeStreams = task.options.keep !== 'none' || rules.some(c => c.kind === 'custom')
  if (task.input.type !== 'file' && (usesInputFile(task.checks) || usesInputFile(spec)))
    await writeFile(vars.inputFile, vars.input, { mode: 0o600 })
  const file = spec.output === 'file' ? resolve(cwd, expand(spec.file)) : null
  const before = file && !spec.allowUnchanged ? await signature(file) : null
  const launch: Launch = {
    probe: runtime.probe, command, args, cwd, env, input, dir, signal, timeoutMs: task.options.timeoutMs,
    preview: previews, writeStreams, needText: !!task.measurements?.length || needsText(rules)
  }
  return { launch, rules, expand, file, before }
}

export function artifactDir(runtime: Runtime, runId: string, index: number) {
  return join(runtime.artifacts, runId, String(index + 1))
}
async function execute(ctx: Context, spec: ProcessSpec, sample: Sample) {
  const { run, runtime, signal, baselines } = ctx
  const { task } = run
  const dir = await mkdtemp(join(tmpdir(), 'benchline-'))
  let validatedFile: string | null = null
  try {
    const { launch, rules, expand, file, before } = await setup(ctx, spec, sample, dir)
    const { stdout, stderr, readings, error } = await invoke(launch)
    Object.assign(sample, readings, { stdout: stdout?.view ?? null, stderr: stderr?.view ?? null })
    if (error) sample.errors.push(error)
    else if (sample.code === null || !spec.exitCodes.includes(sample.code))
      sample.errors.push(`Expected exit code ${spec.exitCodes.join(' or ')}, received ${sample.code}.`)
    const data: Sources = { stdout, stderr, result: null }
    if (spec.output === 'stdout' || spec.output === 'stderr') data.result = data[spec.output]
    if (spec.output === 'exit' && sample.code !== null) {
      const path = join(dir, 'exit-code')
      data.result = await capture(Readable.from([Buffer.from(String(sample.code))]), path, launch.writeStreams ? path : undefined, run.previews, true, signal)
    }
    if (file) {
      try {
        const after = await signature(file)
        if (after === null) throw Error('File was not created.')
        if (before === after) throw Error('File was unchanged. A previous result cannot satisfy this check.')
        data.result = await captureFile(file, run.previews, launch.needText, signal)
        sample.file = data.result.view
        validatedFile = file
      } catch (e) {
        sample.errors.push(`Output file ${file} · ${describeError(e)}`)
      }
    }
    sample.resultBytes = data.result?.view.bytes ?? null
    const key = sample.warmup + '/' + sample.iteration
    if (spec.id === selected(task)[0].id) baselines.set(key, {
      result: data.result?.view.sha256, stdout: stdout?.view.sha256, stderr: stderr?.view.sha256
    })
    const context = { launch, sample, expand, data, baseline: baselines.get(key) }
    await extractMetrics(task.measurements || [], context)
    await verify(rules, context)
  } catch (error) {
    if (signal.aborted) throw error
    sample.errors.push(describeError(error))
  } finally {
    try {
      const keep = task.options.keep
      if (!signal.aborted && (keep === 'all' || (keep === 'errors' && sample.errors.length))) {
        const dest = artifactDir(runtime, run.id, run.completed)
        await mkdir(dest, { recursive: true, mode: 0o700 })
        const files = ['stdout', 'stderr', 'exit-code'].map(key => [join(dir, key), key])
        if (validatedFile) files.push([validatedFile, 'result'])
        for (const [path, key] of files) {
          if (await signature(path)) {
            await copyFile(path, join(dest, key))
            sample.artifact = true
          }
        }
      }
    } catch (error) {
      sample.errors.push(`Could not retain output · ${describeError(error)}`)
    }
    await rm(dir, { force: true, recursive: true, maxRetries: 2 })
  }
}

interface Hooks {
  active(item: Active): void
  finished(sample: Sample): Promise<void>
}
export async function benchmark(run: Run, runtime: Runtime, signal: AbortSignal, hooks: Hooks) {
  const ctx: Context = { run, runtime, signal, baselines: new Map() }
  try {
    for (const { spec, iteration, warmup } of schedule(run.task)) {
      signal.throwIfAborted()
      if (run.completed && run.task.options.delayMs) await delay(run.task.options.delayMs, undefined, { signal })
      const active = { processId: spec.id, iteration, warmup }
      hooks.active(active)
      const sample: Sample = {
        ...active, startedAt: Date.now(), code: null, signal: null, wallMs: null, rss: null, userMs: null,
        systemMs: null, faults: null, switches: null, stdout: null, stderr: null, file: null,
        resultBytes: null, errors: [], artifact: false
      }
      try { await execute(ctx, spec, sample) }
      catch (error) {
        if (signal.aborted) break
        sample.errors.push(describeError(error))
      }
      if (signal.aborted) break
      pushSample(run, sample)
      await hooks.finished(sample)
    }
    run.state = signal.aborted ? 'stopped' : 'completed'
  } catch (e) {
    run.state = signal.aborted ? 'stopped' : 'interrupted'
    if (!signal.aborted) run.error = describeError(e)
  }
  run.endedAt = Date.now()
}
