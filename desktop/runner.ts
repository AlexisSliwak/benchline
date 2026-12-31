import { randomInt, randomUUID } from 'node:crypto'
import { constants, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { describeError, pushSample, selected, variableReader, type Active, type Machine, type ProcessSpec,
  type Run, type RunStep, type Sample, type Task } from '../shared/model'
import { taskError } from '../shared/validate'
import { selection } from '../shared/runPlan'
import { expandTokens, scanVariables } from '../shared/command'
import { captureFile, captureStream, invoke, Repeater, signature, type DeferredFile, type Launch } from './invoke'
import { CheckCache, extractMetrics, launchEnvironment, needsText, Patterns, verify, type Fingerprints, type Sources } from './checks'

export type Runtime = { probe?: string; examples: string; artifacts: string; home?: string }
type Context = ReturnType<typeof prepare> & {
  runtime: Runtime; run: Run; signal: AbortSignal; reference: ProcessSpec; patterns: Patterns; cache: CheckCache
  template?: string
}

export function makeRun(task: Task, machine: Machine, label = '', previews = true): Run {
  const error = taskError(task, true)
  if (error) throw Error(error)
  if (typeof label !== 'string' || label.length > 150) throw Error('Run labels can have up to 150 characters.')
  const { iterations, warmups } = task.options
  const processes = selected(task).length
  return {
    id: randomUUID(), taskId: task.id, name: task.name, task: structuredClone(task), machine, label, previews,
    state: 'running', startedAt: Date.now(), endedAt: null,
    iterations, processes, total: processes * (iterations + warmups),
    failed: 0, completed: 0, samples: []
  }
}

export function* schedule(task: Task, { list, fixed } = selection(task), only?:RunStep) {
  const { order, warmups, iterations } = task.options
  const tail = fixed ? list.slice(1) : list
  // Start directly at the requested round so trials keep the original rotation and variable values.
  const first = only?.iteration ?? 1
  for (const warmup of [true, false]) {
    if (only && only.warmup!==warmup) continue
    const count = only?.iteration ?? (warmup ? warmups : iterations)
    if (order === 'grouped') {
      for (const spec of list) for (let iteration = first; iteration <= count; iteration++) yield { spec, warmup, iteration }
    } else for (let iteration = first; iteration <= count; iteration++) {
      const row = order === 'random' ? tail.slice() : tail
      if (order === 'random') for (let i = row.length - 1; i > 0; i--) {
        const j = randomInt(i + 1)
        ;[row[i], row[j]] = [row[j], row[i]]
      }
      if (fixed) yield { spec: list[0], warmup, iteration }
      const start = order === 'rotate' ? iteration - 1 : 0
      for (let i = 0; i < row.length; i++) yield { spec: row[(start + i) % row.length], warmup, iteration }
    }
  }
}

function prepare(task: Task, list: ProcessSpec[]) {
  const variables = new Map(task.variables.map(pair => [pair.key, variableReader(pair)]))
  // Task-wide fields have no owner. Literal text and disabled fields need no paths.
  const work = new Set<ProcessSpec | undefined>(), inputs = new Set<ProcessSpec | undefined>()
  let changing = false
  const dynamic=new Set(['iteration','phase','dir','output','inputFile',...task.variables.filter(v=>v.cycle).map(v=>v.key)])
  scanVariables(task, process.platform === 'win32', (key, _location, _source, owner) => {
    if (key === 'dir' || key === 'output') work.add(owner)
    if (key === 'inputFile') inputs.add(owner)
    if (dynamic.has(key)) changing=true
  }, list)
  // Reuse introduces stream relays. Use the same pipe layout for every
  // participant in a comparison and bound the number of idle helpers.
  const reuse = !changing && list.length <= 8 && task.options.iterations + task.options.warmups > 1 &&
    list.every(spec => (spec.stdin.type === 'task' ? task.input : spec.stdin).type === 'none')
  const plans = new Map(list.map(spec => {
    const rules = task.checks.concat(spec.checks)
    const writeStreams = task.options.keep === 'all' || rules.some(c => c.kind === 'custom')
    const scratch = work.has(undefined) || work.has(spec)
    const materialize = task.input.type !== 'file' && (inputs.has(undefined) || inputs.has(spec))
    const helper = reuse ? new Repeater() : undefined
    return [spec,{ rules, writeStreams, scratch, materialize, helper, needText: !!task.measurements?.length || needsText(rules) }]
  }))
  // Only immutable launch fields belong in this per-run cache. File inputs,
  // output signatures and check expressions still resolve on every execution.
  const launches = changing ? undefined : new Map<ProcessSpec,Pick<Launch,'command'|'args'|'env'|'cwd'>>()
  return { variables, plans, launches }
}

export function interpolate(value: string, vars: Record<string, string>, lookup?: (name: string) => string | undefined) {
  if (!value.includes('{{')) return value
  return expandTokens(value, process.platform === 'win32', name => {
    const result = Object.hasOwn(vars, name) ? vars[name] : lookup?.(name)
    if (result === undefined) throw Error(`Unknown variable {{${name}}}.`)
    return result
  })
}

async function setup(ctx: Context, spec: ProcessSpec, sample: Sample, dir: string) {
  const { task, previews } = ctx.run
  const { runtime, signal, variables } = ctx
  const plan = ctx.plans.get(spec)!
  const home = runtime.home ?? homedir()
  const scratch = join(dir, 'work')
  if (plan.scratch) await mkdir(scratch)
  const vars: Record<string, string> = {
    task: task.name, process: spec.name, iteration: String(sample.iteration),
    phase: sample.warmup ? 'warmup' : 'measure', output: join(scratch, 'output'), dir: scratch,
    node: process.execPath, examples: runtime.examples
  }
  const expand = (value: string, extra?: Record<string, string>) => interpolate(value, vars, name =>
    extra && Object.hasOwn(extra, name) ? extra[name] : variables.get(name)?.(sample.iteration))
  const base = resolve(home, expand(task.cwd))
  vars.input = task.input.type === 'file' ? resolve(base, expand(task.input.value)) : task.input.type === 'none' ? '' : task.input.value
  vars.inputFile = task.input.type === 'file' ? vars.input : join(dir, 'input')
  let fields = ctx.launches?.get(spec)
  if (!fields) {
    const cwd = resolve(base,expand(spec.cwd))
    const command = expand(spec.command)
    const args = spec.args.map(a=>expand(a))
    const env = launchEnvironment(spec.inheritEnv ? process.env : {}, command,
      spec.env.map(({key,value}) => ({key,value:expand(value)})))
    fields = {command,env,args,cwd}
    ctx.launches?.set(spec,fields)
  }
  const {cwd} = fields
  const input = spec.stdin.type === 'task' ? { ...task.input, value: vars.input }
    : spec.stdin.type === 'file' ? { ...spec.stdin, value: resolve(cwd, expand(spec.stdin.value)) } : spec.stdin
  if (plan.materialize) {
    if (vars.input.length >= 256 * 1024 && ctx.run.total > 1) {
      // Give every target a fresh, writable file. Filesystems with reflinks can
      // share the original blocks without letting a process change later input.
      if (!ctx.template) {
        const root = await mkdtemp(join(tmpdir(), 'benchline-input-'))
        try { await writeFile(join(root,'source'), vars.input, {mode:0o600}) }
        catch (error) { await rm(root,{recursive:true,force:true}); throw error }
        ctx.template = root
      }
      await copyFile(join(ctx.template,'source'), vars.inputFile, constants.COPYFILE_FICLONE)
    } else await writeFile(vars.inputFile, vars.input, { mode: 0o600 })
  }
  const file = spec.output === 'file' ? resolve(cwd, expand(spec.file)) : null
  const before = file && !spec.allowUnchanged ? await signature(file) : null
  const launch: Launch = {
    probe: runtime.probe, ...fields, input, dir, signal, timeoutMs: task.options.timeoutMs,
    preview: previews, writeStreams:plan.writeStreams, needText:plan.needText
  }
  return { launch, rules:plan.rules, expand, file, before }
}

export function artifactDir(runtime: Runtime, runId: string, index: number) {
  return join(runtime.artifacts, runId, String(index + 1))
}
async function execute(ctx: Context, spec: ProcessSpec, sample: Sample, baseline?: Fingerprints) {
  const { run, runtime, signal, reference } = ctx
  const { task } = run
  const plan = ctx.plans.get(spec)!
  const temporary = () => mkdtemp(join(tmpdir(), 'benchline-'))
  let dir = plan.scratch || plan.materialize || plan.writeStreams ? await temporary() : ''
  // Both pipes can overflow at once. Share one folder, scoped to this sample.
  let spilling: Promise<string> | undefined
  function defer(key:string):DeferredFile {
    return {path:async()=>{
      if (!dir) dir = await (spilling ??= temporary())
      return join(dir,key)
    }}
  }
  const buffered = !plan.writeStreams && task.options.keep==='errors'
    ? {stdout:defer('stdout'),stderr:defer('stderr'),'exit-code':defer('exit-code')} : undefined
  let validatedFile: string | null = null
  try {
    const { launch, rules, expand, file, before } = await setup(ctx, spec, sample, dir)
    if (buffered) launch.writeStreams = buffered
    const { stdout, stderr, readings, error } = await invoke(launch,plan.helper)
    Object.assign(sample, readings, { stdout: stdout?.view ?? null, stderr: stderr?.view ?? null })
    if (error) sample.errors.push(error)
    else if (sample.code === null || !spec.exitCodes.includes(sample.code))
      sample.errors.push(`Expected exit code ${spec.exitCodes.join(' or ')}, received ${sample.code}.`)
    const data: Sources = { stdout, stderr, result: null }
    if (spec.output === 'stdout' || spec.output === 'stderr') data.result = data[spec.output]
    if (spec.output === 'exit' && sample.code !== null) {
      data.result = await captureStream(Readable.from([Buffer.from(String(sample.code))]), 'exit-code', launch)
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
    const context = { launch, sample, expand, data, reference, baseline, patterns: ctx.patterns, cache:ctx.cache }
    await extractMetrics(task.measurements || [], context)
    await verify(rules, context)
    return data.result?.view
  } catch (error) {
    if (signal.aborted) throw error
    sample.errors.push(describeError(error))
  } finally {
    try {
      const keep = task.options.keep
      if (!signal.aborted && (keep === 'all' || (keep === 'errors' && sample.errors.length))) {
        const dest = artifactDir(runtime, run.id, run.completed)
        await mkdir(dest, { recursive: true, mode: 0o700 })
        async function retain(path:string,key:string) {
          if (await signature(path)) {
            await copyFile(path, join(dest, key))
            sample.artifact = true
          }
        }
        for (const key of ['stdout','stderr','exit-code'] as const) {
          const data = buffered?.[key].captured
          if (Buffer.isBuffer(data)) {
            await writeFile(join(dest,key),data,{mode:0o600,flag:'wx'})
            sample.artifact = true
          } else if (dir && (!buffered || data==='disk')) await retain(join(dir,key),key)
        }
        if (validatedFile) await retain(validatedFile,'result')
      }
    } catch (error) {
      sample.errors.push(`Could not retain output · ${describeError(error)}`)
    }
    if (dir) await rm(dir, { force: true, recursive: true, maxRetries: 2 })
  }
}

interface Hooks {
  active(item: Active): void
  pause?: { readonly waiting?: Promise<void> }
  persist?(sample: Sample): Promise<void>
  finished(sample: Sample): Promise<void>
}
export async function benchmark(run: Run, runtime: Runtime, signal: AbortSignal, hooks: Hooks, only?:RunStep) {
  const { task } = run
  const plan = selection(task)
  const patterns = new Patterns()
  const baselines = plan.compare ? new Array<Fingerprints | undefined>() : undefined
  const { delayMs, order } = task.options
  const ctx: Context = { run, runtime, signal, reference: plan.list[0], patterns, cache:new CheckCache(), ...prepare(task, plan.list) }
  try {
    signal.throwIfAborted()
    for (const { spec, iteration, warmup } of schedule(task, plan, only)) {
      signal.throwIfAborted()
      if (run.completed && delayMs) await delay(delayMs, undefined, { signal })
      // Resume, cancellation and a second pause can all arrive between launches.
      while (hooks.pause?.waiting) {
        await hooks.pause.waiting
        signal.throwIfAborted()
      }
      const active = { processId: spec.id, iteration, warmup }
      hooks.active(active)
      const sample: Sample = {
        ...active, startedAt: Date.now(), code: null, signal: null, wallMs: null, rss: null, userMs: null,
        systemMs: null, faults: null, switches: null, stdout: null, stderr: null, file: null,
        resultBytes: null, errors: [], artifact: false
      }
      const slot = order === 'grouped' ? iteration - 1 : 0
      let result
      try { result = await execute(ctx, spec, sample, baselines?.[slot]) }
      catch (error) { if (!signal.aborted) sample.errors.push(describeError(error)) }
      let committed = false
      try {
        if (signal.aborted) break
        await hooks.persist?.(sample)
        committed = true
      } catch (error) {
        run.error = 'Could not save sample · ' + describeError(error)
        throw error
      } finally {
        if (!committed && sample.artifact)
          await rm(artifactDir(runtime,run.id,run.completed),{recursive:true,force:true}).catch(()=>{})
      }
      // A failure, including output retention, must clear the reused slot.
      if (baselines && spec === ctx.reference) baselines[slot] = sample.errors.length ? undefined : {
        result: result?.sha256, stdout: sample.stdout?.sha256, stderr: sample.stderr?.sha256
      }
      pushSample(run, sample)
      await hooks.finished(sample)
    }
    run.state = signal.aborted ? 'stopped' : 'completed'
  } catch (e) {
    run.state = signal.aborted && !run.error ? 'stopped' : 'interrupted'
    if (!signal.aborted) run.error ??= describeError(e)
  } finally {
    patterns.stop()
    await Promise.all([...ctx.plans.values()].map(plan=>plan.helper?.close()))
    if (ctx.template) await rm(ctx.template,{force:true,recursive:true,maxRetries:2}).catch(error=>{
      run.state = 'interrupted'
      run.error ??= 'Could not clean up temporary input · ' + describeError(error)
    })
  }
  run.endedAt = Date.now()
}
