import { optionKeys, shortcutError } from './preferences'
import { checks, expandableChecks, icons, selected, workspaceFormat } from './model'
import type { Input, Measurement, Options, Pair, ProcessSpec, Rule, Task, Workspace } from './model'

export const builtins = ['input', 'inputFile', 'output', 'dir', 'iteration', 'phase', 'task', 'process', 'node', 'examples']
export const checkerTokens = ['result', 'stdout', 'stderr', 'exitCode']
export const maxChecks = 100
export const maxMetrics = 24
export const maxVariables = 500
export const maxArguments = 4096
export const maxProcesses = 100
export const maxExecutions = 20000
export const fieldLimit = 65536
export const argumentLimit = 1024 * 1024
export const textLimit = 4 * 1024 * 1024
export const safeId = (s: string) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(s)
function string(s: unknown, max = fieldLimit): s is string {
  return typeof s === 'string' && s.length <= max && !s.includes('\0')
}
function inRange(n: number, min: number, max: number) {
  return Number.isSafeInteger(n) && n >= min && n <= max
}
export function optionsError(o: Options) {
  if (!o || !inRange(o.iterations, 1, 10000)) return 'Choose between 1 and 10,000 iterations.'
  if (!inRange(o.warmups, 0, 1000)) return 'Choose between 0 and 1,000 warmups.'
  if (!inRange(o.timeoutMs, 1, 86400000)) return 'Use a timeout between 1 ms and 24 hours.'
  if (!inRange(o.delayMs, 0, 3600000)) return 'Choose a delay between 0 ms and 1 hour.'
  if (!Number.isFinite(o.units) || o.units <= 0 || o.units > 1e15) return 'Enter a positive number of work units.'
  if (!['rotate', 'random', 'grouped'].includes(o.order) || !['none', 'errors', 'all'].includes(o.keep)) return 'Invalid scheduling or output policy.'
}
export function inputError(input: Input | ProcessSpec['stdin'], task = false) {
  if (!input || !string(input.value, textLimit) || !['none', 'text', 'file', ...(task ? [] : ['task'])].includes(input.type)) return 'Invalid input. Use a file for more than 4 MiB.'
  if (input.type === 'file' && !input.value.trim()) return 'Choose an input file.'
}
function numeric(v: string) {
  return !!v.trim() && Number.isFinite(Number(v))
}
function argsValid(args: string[]) {
  return Array.isArray(args) && args.length <= maxArguments && args.every(arg => string(arg, argumentLimit))
}
export function ruleError(rule: Rule): string | undefined {
  if (!rule || !Object.hasOwn(checks, rule.kind) || !['result', 'stdout', 'stderr'].includes(rule.source)
    || !string(rule.value, textLimit) || !string(rule.extra) || !argsValid(rule.args)) return 'Invalid check configuration.'
  const { kind, value, extra } = rule
  if (rule.expand !== undefined && (typeof rule.expand !== 'boolean' || (rule.expand && !expandableChecks.includes(kind))))
    return 'This check cannot expand variables.'
  // Validate templated expectations after substitution for each input.
  const dynamic = rule.expand && /\{\{[A-Za-z_][\w.-]*\}\}/.test(value)
  if (['json', 'pointer'].includes(kind)) {
    if (!dynamic) {
      try { JSON.parse(value) } catch { return 'Enter valid JSON as the expected value.' }
    }
    if (kind === 'pointer' && extra && !extra.startsWith('/')) return 'A JSON pointer must begin with /.'
  }
  if (kind === 'regex') {
    try { new RegExp(value, extra) } catch { return 'Invalid regular expression or flags.' }
  }
  if (kind === 'number' && ((!dynamic && !numeric(value)) || (extra && (!numeric(extra) || +extra < 0)))) return 'Enter a number and an optional nonnegative tolerance.'
  if (kind === 'sha256' && !dynamic && !/^[\da-f]{64}$/i.test(value.trim())) return 'Enter a 64-digit SHA-256 hex digest.'
  if (kind === 'bytes' && ((!numeric(value) && !numeric(extra)) || [value, extra].some(v => v && (!numeric(v) || +v < 0 || !Number.isInteger(+v))) || (value && extra && +value > +extra))) return 'Choose valid minimum or maximum byte counts.'
  if (['maxTime', 'maxMemory'].includes(kind) && (!numeric(value) || +value < 0)) return 'Enter a nonnegative upper limit.'
  if (['custom', 'reference', 'contains', 'excludes', 'regex'].includes(kind) && !value.trim() && !(value && ['contains', 'excludes'].includes(kind))) return 'Fill in the value for this check.'
}
function rulesIssue(rules: Rule[]) {
  if (!Array.isArray(rules) || rules.length > maxChecks) return {message:`Use at most ${maxChecks} checks.`}
  for (const [i, rule] of rules.entries()) {
    const err = ruleError(rule)
    if (err) return {message:`Check ${i + 1} · ${err}`,index:i}
  }
}
export function pairError(pair:Pair) {
  if (!pair || !string(pair.key,256) || !/^[A-Za-z_][\w.-]*$/.test(pair.key))
    return 'Enter a name like size, without braces or spaces. Start with a letter or underscore.'
  if (!string(pair.value)) return 'Enter a value of up to 65,536 characters without null bytes.'
}
function pairsIssue(pairs: Pair[], variable = false) {
  if (!Array.isArray(pairs) || pairs.length > maxVariables) return {message:`Use at most ${maxVariables} variables.`}
  const seen = new Set<string>()
  for (const [index,pair] of pairs.entries()) {
    const issue=pairError(pair)
    if (issue) return {index,message:issue}
    if (pair.cycle !== undefined && (!variable || typeof pair.cycle !== 'boolean')) return {index,message:'Invalid cycling option.'}
    if (seen.has(pair.key)) return {index,message:`Duplicate variable “${pair.key}”.`}
    if (variable && [...builtins, ...checkerTokens].includes(pair.key)) return {index,message:`“${pair.key}” is a built-in variable.`}
    seen.add(pair.key)
  }
}
export function variablesError(pairs: Pair[]) {
  return pairsIssue(pairs, true)?.message
}
function commandError(p: ProcessSpec) {
  if (!p || !safeId(p.id) || !string(p.name, 120) || !p.name.trim()) return 'Enter a process name, up to 120 characters.'
  if (!string(p.command) || !p.command.trim()) return 'Enter the executable name or path.'
  if (!argsValid(p.args) || !string(p.file)) return 'Invalid arguments or path.'
  if (!string(p.color, 7) || !/^#[\da-f]{6}$/i.test(p.color) || typeof p.inheritEnv !== 'boolean' || typeof p.selected !== 'boolean' || typeof p.allowUnchanged !== 'boolean') return 'Invalid process options.'
  if (!['stdout', 'stderr', 'file', 'exit'].includes(p.output)) return 'Choose a result source.'
  if (p.output === 'file' && !p.file.trim()) return 'Enter the path of the file to read.'
  return inputError(p.stdin)
}
export function processIssue(p: ProcessSpec) {
  const setup = commandError(p)
  if (setup) return {section:'setup', message:setup} as const
  if (!Array.isArray(p.exitCodes) || !p.exitCodes.length || !p.exitCodes.every(code => inRange(code, 0, 4294967295)))
    return {section:'checks', message:'Enter one or more allowed exit codes.'} as const
  const env = string(p.cwd) ? pairsIssue(p.env) : {message:'Enter a valid working directory.'}
  if (env) return {section:'env', ...env} as const
  const checks = rulesIssue(p.checks)
  if (checks) return {section:'checks', ...checks} as const
}
export function processError(p: ProcessSpec) {
  return processIssue(p)?.message
}
function measurementsIssue(list: Measurement[] = []) {
  if (!Array.isArray(list) || list.length > maxMetrics) return {message:`Use up to ${maxMetrics} custom metrics per task.`}
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const [index,m] of list.entries()) {
    if (!m || !safeId(m.id) || ids.has(m.id) || !string(m.name,48) || !m.name.trim() || !string(m.unit,14)
      || !string(m.selector,4096) || !['result','stdout','stderr'].includes(m.source) ||
      !['number','pointer','regex'].includes(m.format)) return {index,message:'Give each custom metric a name and a valid source.'}
    if (names.has(m.name.trim().toLowerCase())) return {index,message:'Give each custom metric a distinct name.'}
    names.add(m.name.trim().toLowerCase())
    ids.add(m.id)
    if (m.format === 'pointer' && m.selector && !m.selector.startsWith('/')) return {index,message:'Start the metric JSON pointer with /.'}
    if (m.format === 'regex') {
      if (!m.selector) return {index,message:'Enter the pattern to extract a numeric value.'}
      try { new RegExp(m.selector,'m') } catch { return {index,message:'Invalid metric pattern.'} }
    }
    if ([m.min,m.max].some(v => !string(v,50) || (v && !numeric(v))) || (m.min && m.max && +m.min > +m.max))
      return {index,message:'Choose valid minimum and maximum metric values.'}
  }
}
export function executionLimitError(total: number) {
  if (total > maxExecutions) return 'Keep each run to 20,000 executions or fewer, including warmups.'
}
export function processLimitError(total: number) {
  if (total > maxProcesses) return 'A task can have up to ' + maxProcesses + ' processes. Delete one to make room.'
}
type TaskIssue = {section:'general'|'input'|'checks'|'metrics'; message:string; index?:number}
export function taskIssue(t: Task, forRun = false): TaskIssue | undefined {
  const general = (message:string): TaskIssue => ({section:'general',message})
  if (!t || !safeId(t.id) || !string(t.name, 120) || !t.name.trim()) return general('Enter a task name, up to 120 characters.')
  if (!icons.includes(t.icon) || !Array.isArray(t.processes)) return general('Invalid task configuration.')
  if (!string(t.cwd)) return {section:'input',message:'Enter a valid working directory.'}
  if (t.preview !== undefined && typeof t.preview !== 'boolean') return general('Invalid output preview preference.')
  if (t.overrides !== undefined && (!Array.isArray(t.overrides) || t.overrides.length > optionKeys.length ||
      t.overrides.some(k => !optionKeys.includes(k)) || new Set(t.overrides).size !== t.overrides.length)) return general('Invalid task overrides.')
  const error = processLimitError(t.processes.length) || optionsError(t.options)
  if (error) return general(error)
  const input = inputError(t.input, true) || variablesError(t.variables)
  if (input) return {section:'input',message:input}
  const checks = rulesIssue(t.checks)
  if (checks) return {section:'checks',...checks}
  const metrics = measurementsIssue(t.measurements)
  if (metrics) return {section:'metrics',...metrics}
  const seen = new Set<string>()
  for (const p of t.processes) {
    const problem = processError(p)
    if (problem) return general(`${p?.name || 'Process'} · ${problem}`)
    if (seen.has(p.id)) return general('Duplicate process ID.')
    seen.add(p.id)
  }
  if (forRun) {
    const count = selected(t).length
    if (!count) return general('Select at least one process.')
    const limit = executionLimitError(count * (t.options.iterations + t.options.warmups))
    if (limit) return general(limit)
  }
}
export function taskError(t: Task, forRun = false): string | undefined {
  return taskIssue(t,forRun)?.message
}
export function validateWorkspace(w: Workspace) {
  if (!w || (w.format!==undefined && w.format!==workspaceFormat) || !Array.isArray(w.tasks) || !string(w.current, 100) || !w.prefs || !['dark','light','system'].includes(w.prefs.theme) ||
      !['stable','nightly'].includes(w.prefs.channel) || shortcutError(w.prefs.shortcuts) ||
      (w.prefs.autoCheck && !w.prefs.updateChoice) || (w.prefs.autoDownload && !w.prefs.autoCheck) ||
      [w.prefs.compact, w.prefs.showSystem, w.prefs.savePreviews, w.prefs.updateChoice, w.prefs.autoCheck, w.prefs.autoDownload, w.prefs.notifyUpdates,
        w.prefs.notifyComplete, w.prefs.notifyErrors].some(v => typeof v !== 'boolean') ||
      optionsError(w.prefs.defaults) || new Set(w.tasks.map(t => t.id)).size !== w.tasks.length) throw Error('Invalid workspace data.')
  for (const task of w.tasks) {
    const error = taskError(task)
    if (error) throw Error(error)
  }
}
