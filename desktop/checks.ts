import { isUtf8 } from 'node:buffer'
import { join, resolve, win32 } from 'node:path'
import { Worker } from 'node:worker_threads'
import { checks, describeError, type Measurement, type Pair, type ProcessSpec, type Rule, type Sample, type Source } from '../shared/model'
import { ruleError } from '../shared/validate'
import { MiB } from '../shared/stats'
import { captureFile, invoke, signature, type Data, type Launch } from './invoke'

export type Sources = Record<Source, Data | null>
export type Fingerprints = Record<Source, string | undefined>
export class CheckCache {
  readonly expected = new WeakMap<Rule, unknown>()
  readonly references = new Map<Rule, { path: string; stamp: string; bytes: number; sha256: string }>()
}
export interface CheckContext {
  data: Sources
  reference: ProcessSpec
  baseline?: Fingerprints
  sample: Sample
  expand(value: string, extra?: Record<string, string>): string
  launch: Launch
  patterns: Patterns
  cache: CheckCache
}
const snippet = (text: string) => JSON.stringify(text.length > 140 ? text.slice(0, 140) + '…' : text)

// A stopped worker can still deliver the error of a request that has already settled.
const ignoreLateError = () => {}
/** Matches one serial run's patterns in a worker started on first use and replaced after any failure. */
export class Patterns {
  private worker?: Worker
  stop(worker = this.worker) {
    void worker?.terminate()
    if (worker === this.worker) this.worker = undefined
  }
  match(pattern: string, flags: string, text: string, signal: AbortSignal, extract = false) {
    return new Promise<boolean | string | null>((accept, reject) => {
      signal.throwIfAborted()
      const worker = this.worker ??= new Worker(join(__dirname, 'regex.js')).on('error', ignoreLateError)
      const settle = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        worker.off('message', done).off('error', fail).off('exit', exit)
      }
      const done = (result: boolean | string | null) => { settle(); accept(result) }
      const fail = (error: unknown) => { settle(); this.stop(worker); reject(error) }
      const exit = () => fail(Error('Pattern worker stopped.'))
      const abort = () => fail(signal.reason)
      const timer = setTimeout(() => fail(Error('Pattern exceeded the 2 second verification limit.')), 2000)
      signal.addEventListener('abort', abort, { once: true })
      worker.on('message', done).on('error', fail).on('exit', exit)
      try { worker.postMessage({ pattern, flags, text, extract }) } catch (error) { fail(error) }
    })
  }
}
function readPointer(data: unknown, path: string) {
  if (path === '') return data
  for (const part of path.slice(1).split('/')) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
    if (!data || typeof data !== 'object' || (Array.isArray(data) && !/^(0|[1-9]\d*)$/.test(key)) ||
        !Object.hasOwn(data, key)) throw Error(`Missing JSON value at ${path}.`)
    data = (data as Record<string, unknown>)[key]
  }
  return data
}
function checkText(source: Data) {
  if (source.text !== undefined) return source.text
  if (!source.body) throw Error('Text exceeds 8 MiB. Use a digest, reference file or custom validator.')
  if (!isUtf8(source.body)) throw Error('Expected UTF-8 text, received invalid UTF-8. Use a binary check.')
  return source.text = source.body.toString('utf8')
}
function checkJson(source: Data): unknown {
  if (source.json === undefined) source.json = JSON.parse(checkText(source))
  return source.json
}
// JSON numbers have a single zero. Objects compare by key, arrays by position.
function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length &&
    left.every((v: unknown,i) => sameJson(v,right[i]))
  if (Array.isArray(right)) return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right,key) && sameJson(Reflect.get(left,key), Reflect.get(right,key)))
}
export async function extractMetrics(items: Measurement[], ctx: CheckContext) {
  if (!items.length) return
  const values: Record<string, number> = Object.create(null)
  for (const item of items) {
    ctx.launch.signal.throwIfAborted()
    try {
      const input = ctx.data[item.source]
      if (!input) throw Error('Output unavailable.')
      const text = checkText(input)
      let raw: unknown = text
      if (item.format === 'pointer') raw = readPointer(checkJson(input), item.selector)
      if (item.format === 'regex') raw = await ctx.patterns.match(item.selector, 'm', text, ctx.launch.signal, true)
      if (!(typeof raw === 'number' || (typeof raw === 'string' && raw.trim())) || !Number.isFinite(+raw))
        throw Error('Expected a finite number in ' + item.source + '.')
      const value = +raw
      values[item.id] = value
      if (item.min && value < +item.min) throw Error(`Expected at least ${item.min}, received ${value} ${item.unit}.`)
      if (item.max && value > +item.max) throw Error(`Expected at most ${item.max}, received ${value} ${item.unit}.`)
    } catch (error) {
      ctx.sample.errors.push(`Metric “${item.name}” · ${describeError(error).slice(0,500)}`)
    }
  }
  ctx.sample.reported = values
}
export function needsText(rules: Rule[]) {
  return rules.some(r => ['exact','trim','contains','excludes','json','pointer','regex','number'].includes(r.kind))
}
async function verifyOne(rule: Rule, ctx: CheckContext) {
  if (rule.expand) {
    rule = { ...rule, expand: false, value: ctx.expand(rule.value) }
    const problem = ruleError(rule)
    if (problem) return 'Invalid expanded expectation. ' + problem
  }
  const { kind, source, value, extra } = rule
  const { sample, data, reference, baseline, expand, launch } = ctx
  if (kind === 'same' && sample.processId === reference.id) return
  if (kind === 'maxTime' || kind === 'maxMemory') {
    const actual = kind === 'maxTime' ? sample.wallMs : sample.rss === null ? null : sample.rss / MiB
    if (actual === null) return 'Metric unavailable.'
    if (actual > +value) return `Maximum ${value}, measured ${actual.toFixed(3)}.`
    return
  }
  const item = data[source]
  if (!item) return 'No captured output available.'
  const { bytes, sha256 } = item.view
  switch (kind) {
    case 'empty': return bytes ? `Expected no output, received ${bytes} bytes.` : undefined
    case 'nonempty': return !bytes ? 'Output is empty.' : undefined
    case 'bytes':
      if ((value && bytes < +value) || (extra && bytes > +extra))
        return `Expected ${value || 0} to ${extra || 'unlimited'} bytes, received ${bytes}.`
      return
    case 'sha256':
      if (sha256 !== value.trim().toLowerCase()) return `Expected ${value}, received ${sha256}.`
      return
    case 'same': {
      const expected = baseline?.[source]
      if (expected === sha256) return
      const step = (sample.warmup ? 'warmup ' : 'iteration ') + sample.iteration
      if (!baseline) return `Reference “${reference.name}” failed on ${step}.`
      if (!expected) return `No ${source} available from “${reference.name}” for ${step}.`
      return `Different from “${reference.name}” for ${step}. Expected SHA-256 ${expected}, received ${sha256}.`
    }
    case 'reference': {
      const path = resolve(launch.cwd, expand(value))
      const stamp = await signature(path)
      let ref = ctx.cache.references.get(rule)
      if (!ref || ref.path !== path || ref.stamp !== stamp) {
        const {view} = await captureFile(path, false, false, launch.signal)
        ref = {path,stamp:stamp ?? '',bytes:view.bytes,sha256:view.sha256}
        if (stamp && await signature(path) === stamp) ctx.cache.references.set(rule,ref)
      }
      if (ref.sha256 !== sha256) return `Output differs from ${path} (${ref.bytes} expected bytes, ${bytes} received).`
      return
    }
    case 'custom': {
      const tokens = { result: item.path, stdout: data.stdout?.path ?? '', stderr: data.stderr?.path ?? '', exitCode: String(sample.code ?? '') }
      const command = expand(value, tokens)
      const result = await invoke({
        ...launch, command, env: launchEnvironment(launch.env, command),
        args: rule.args.map(arg => expand(arg, tokens)), input: { type: 'none', value: '' },
        writeStreams: false, preview: true, needText: false
      })
      if (result.error || result.readings.code !== 0) {
        const diagnostic = (result.stderr?.view.text || result.stdout?.view.text || '').trim().slice(0, 500)
        return `Validator ${result.error || 'exited with ' + result.readings.code}${diagnostic ? ' · ' + diagnostic : ''}`
      }
      return
    }
  }
  const text = checkText(item)
  switch (kind) {
    case 'exact':
    case 'trim': {
      const expected = kind === 'trim' ? value.trim() : value
      const actual = kind === 'trim' ? text.trim() : text
      if (actual !== expected) {
        let i = 0
        while (i < expected.length && i < actual.length && expected[i] === actual[i]) i++
        const start = Math.max(i - 25, 0)
        return `Mismatch at character ${i + 1}. Expected ${snippet(expected.slice(start))}, received ${snippet(actual.slice(start))}.`
      }
      return
    }
    case 'contains': if (!text.includes(value)) return `Missing ${snippet(value)} in ${snippet(text)}.`; return
    case 'excludes': if (text.includes(value)) return `Unexpected ${snippet(value)} in output.`; return
    case 'regex': if (!await ctx.patterns.match(value, extra, text, launch.signal)) return `No match for /${value}/${extra} in ${snippet(text)}.`; return
    case 'number':
      if (!text.trim() || !Number.isFinite(+text) || Math.abs(+text - +value) > Number(extra || 0))
        return `Expected ${value} ± ${extra || 0}, received ${snippet(text)}.`
      return
    case 'json':
    case 'pointer': {
      const expected: unknown = ctx.cache.expected.has(rule) ? ctx.cache.expected.get(rule) : JSON.parse(value)
      ctx.cache.expected.set(rule,expected)
      const actual = readPointer(checkJson(item), kind === 'pointer' ? extra : '')
      if (!sameJson(actual, expected)) return `Expected ${snippet(value)}, received ${snippet(JSON.stringify(actual))}.`
    }
  }
}
export function launchEnvironment(base: NodeJS.ProcessEnv, command: string, overrides: Pair[] = []) {
  const windows = process.platform === 'win32'
  const env: NodeJS.ProcessEnv = Object.create(null)
  // Windows looks up names without regard to case. Enumerating tools still
  // see the spelling of the inherited name or the last explicit override.
  const names = windows ? new Map<string,string>() : undefined
  function assign(key:string,value:string|undefined) {
    if (names) {
      const folded = key.toUpperCase()
      const previous = names.get(folded)
      if (previous !== undefined && key !== previous) delete env[previous]
      names.set(folded,key)
    }
    env[key] = value
  }
  for (const [key,value] of Object.entries(base)) assign(key,value)
  for (const {key,value} of overrides) assign(key,value)
  const self = windows ? win32.isAbsolute(command) && !win32.relative(process.execPath,command) : command === process.execPath
  if (self && process.versions.electron) assign('ELECTRON_RUN_AS_NODE','1')
  else delete env[names?.get('ELECTRON_RUN_AS_NODE') ?? 'ELECTRON_RUN_AS_NODE']
  return env
}
export async function verify(rules: Rule[], ctx: CheckContext) {
  for (const rule of rules) {
    ctx.launch.signal.throwIfAborted()
    let detail: string | undefined
    try { detail = await verifyOne(rule, ctx) }
    catch (error) { detail = describeError(error) }
    if (detail) {
      const title = checks[rule.kind]
      const name = rule.source === 'result' || ['maxTime','maxMemory'].includes(rule.kind) ? title : `${title} (${rule.source})`
      ctx.sample.errors.push(`${name} · ${detail.slice(0, 900)}`)
    }
  }
}
