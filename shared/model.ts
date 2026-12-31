import type { Shortcuts, View } from './preferences'
import type { Draft, DraftUpdate } from './drafts'
import type { BackupReview, Build, Channel, Feedback, LogEntry, ReportReview, UpdateState } from './services'

export const colors = ['#b6ef65', '#ab91ff', '#54c7f7', '#ffa66b', '#ff7898', '#59e2c5', '#f7d266', '#6d90ff']
export const icons = ['sort', 'code', 'archive', 'search', 'terminal', 'database', 'image', 'hash', 'file', 'cpu'] as const
export type TaskIcon = typeof icons[number]

export type Pair = { key: string; value: string; cycle?: boolean }
export type Input = { type: 'none' | 'text' | 'file'; value: string }
export type Output = 'stdout' | 'stderr' | 'file' | 'exit'
export type Source = 'result' | 'stdout' | 'stderr'
export const checks = {
  exact: 'Exact text', trim: 'Text, trimmed', contains: 'Contains', excludes: 'Does not contain',
  regex: 'Regular expression', empty: 'Is empty', nonempty: 'Is not empty',
  json: 'Equivalent JSON', pointer: 'JSON pointer equals', number: 'Number ± tolerance',
  bytes: 'Size in bytes', sha256: 'SHA-256 digest', reference: 'Matches file',
  same: 'Matches first process', custom: 'Custom validator', maxTime: 'Time limit (ms)',
  maxMemory: 'Memory limit (MiB)'
}
export type Operator = keyof typeof checks
export const expandableChecks: Operator[] = ['exact', 'trim', 'contains', 'excludes', 'number', 'json', 'pointer', 'sha256']
export interface Rule {
  kind: Operator
  expand?: boolean
  source: Source
  value: string
  extra: string
  args: string[]
}
export interface Measurement {
  id: string
  name: string
  unit: string
  source: Source
  format: 'number' | 'pointer' | 'regex'
  selector: string
  min: string
  max: string
}
export interface ProcessSpec {
  id: string
  name: string
  color: string
  selected: boolean
  command: string
  args: string[]
  cwd: string
  env: Pair[]
  inheritEnv: boolean
  stdin: Input | { type: 'task'; value: '' }
  output: Output
  file: string
  allowUnchanged: boolean
  exitCodes: number[]
  checks: Rule[]
}
export interface Options {
  iterations: number
  warmups: number
  timeoutMs: number
  delayMs: number
  order: 'rotate' | 'random' | 'grouped'
  keep: 'none' | 'errors' | 'all'
  units: number
}
export interface Task {
  id: string
  name: string
  icon: TaskIcon
  options: Options
  overrides?: (keyof Options)[]
  preview?: boolean
  input: Input
  cwd: string
  variables: Pair[]
  measurements?: Measurement[]
  checks: Rule[]
  processes: ProcessSpec[]
}
export type Preferences = {
  theme: 'dark' | 'light' | 'system'
  showSystem: boolean
  compact: boolean
  savePreviews: boolean
  defaults: Options
  channel: Channel
  updateChoice: boolean
  autoCheck: boolean
  autoDownload: boolean
  notifyUpdates: boolean
  notifyComplete: boolean
  notifyErrors: boolean
  shortcuts: Shortcuts
}
export const workspaceFormat = 1
export type Workspace = { format?: number; tasks: Task[]; current: string; prefs: Preferences }
export interface Machine {
  platform: string
  arch: string
  cpu: string
  cores: number
  ram: number
  native: boolean
  version: string
}
export interface Telemetry {
  cpu: number
  used: number
}
export interface Capture {
  bytes: number
  sha256: string
  text: string
  truncated: boolean
  binary: boolean
}
export interface Sample {
  processId: string
  iteration: number
  warmup: boolean
  startedAt: number
  wallMs: number | null
  rss: number | null
  userMs: number | null
  systemMs: number | null
  faults: number | null
  switches: number | null
  code: number | null
  signal: string | null
  stdout: Capture | null
  stderr: Capture | null
  file: Capture | null
  resultBytes: number | null
  reported?: Record<string, number>
  errors: string[]
  artifact: boolean
}
export interface RunInfo {
  id: string
  taskId: string
  name: string
  startedAt: number
  endedAt: number | null
  pausedMs?: number
  state: 'running' | 'completed' | 'stopped' | 'interrupted'
  example?: boolean
  filesUnavailable?: boolean
  label: string
  processes: number
  iterations: number
  total: number
  completed: number
  failed: number
  error?: string
}
export interface Run extends RunInfo {
  task: Task
  machine: Machine
  samples: Sample[]
  previews: boolean
}
export type DisplayRun = Omit<Run, 'samples'> & { samples: Sample[] | string }
export type RunSetup = Pick<Run, 'task' | 'machine' | 'previews'>
export type RunStep = Pick<Sample,'iteration'|'warmup'>
export type Active = RunStep & { processId: string }
export type PauseState = { phase:'pending' } | { phase:'paused'; since:number } | null
export type Progress = { type: 'start'; run: Run }
  | { type: 'pause'; id:string; pause:PauseState; pausedMs?:number }
  | { type: 'active'; id: string; active: Active }
  | { type: 'sample'; id: string; sample: Sample }
  | { type: 'end'; info: RunInfo }
export type OnceProgress = { active: Active } | { sample: Sample; previews: boolean }
export type OnceResult = Pick<RunInfo, 'state' | 'error'>
export type BundledPaths = { node: string; examples: string }
export interface Session {
  bundledPaths: BundledPaths
  workspace: Workspace
  draft?: Draft
  view: View
  maximized: boolean
  updates: UpdateState
  history: RunInfo[]
  machine: Machine
  live: Run | null
  active: Active | null
  pause: PauseState
  platform: string
  warning?: string
}
export interface Bridge {
  load(): Promise<Session>
  save(workspace: Workspace, finishDraft?:boolean): Promise<void>
  saveDraft(draft:DraftUpdate|null): Promise<void>
  saveView(view: View): Promise<void>
  backup(): Promise<boolean | null>
  cancelTransfer(): Promise<void>
  previewBackup(): Promise<BackupReview | null>
  restoreBackup(token: string): Promise<void>
  cancelImport(token: string): Promise<void>
  previewReport(): Promise<ReportReview | null>
  importReport(token: string): Promise<RunInfo>
  diagnostics(): Promise<LogEntry[]>
  exportDiagnostics(): Promise<boolean>
  feedback(value: Feedback): Promise<void>
  // Passing a channel previews it without committing a settings change.
  checkUpdates(channel?:Channel): Promise<UpdateState>
  cancelUpdatePreview(): Promise<void>
  installUpdate(reviewed:Build): Promise<UpdateState>
  cancelDownload(): Promise<void>
  openInstaller(name: string): Promise<void>
  restart(reviewed:Build): Promise<void>
  openReleases(): Promise<void>
  onUpdates(callback: (state:UpdateState, alert:boolean) => void): () => void
  getRun(id: string): Promise<Run>
  /** With a receiver, samples contains the tail after the ordered JSON batches. */
  getRun(id: string, format: 'compact', receive?:(batch:string)=>void): Promise<DisplayRun>
  getRun(id: string, format: 'setup'): Promise<RunSetup>
  removeRun(id: string): Promise<string|undefined>
  start(task: Task, label: string): Promise<void>
  setPaused(id:string, paused:boolean): Promise<void>
  runOnce(task: Task, progress: (event: OnceProgress) => void, step?: RunStep): Promise<OnceResult>
  stop(): Promise<void>
  copyText(text: string): Promise<void>
  exportRun(id: string, format: 'json' | 'csv'): Promise<boolean>
  exportTask(task: Task): Promise<boolean>
  importTask(): Promise<Task | null>
  starterTasks(): Promise<Task[]>
  pick(kind: 'file' | 'directory' | 'program'): Promise<string | null>
  openFolder(kind: 'data' | 'artifacts', runId?: string, index?: number): Promise<void>
  control(action: 'minimize' | 'maximize' | 'close'): void
  onProgress(callback: (progress: Progress) => void): () => void
  onTelemetry(callback: (info: Telemetry) => void): () => void
  onMaximized(callback: (maximized: boolean) => void): () => void
}
export const defaults: Options = {
  iterations: 20, warmups: 2, timeoutMs: 30000, delayMs: 0, order: 'rotate', keep: 'none', units: 1
}
export function newTask(name: string, options = defaults): Task {
  return {
    id: crypto.randomUUID(), name, icon: 'terminal', options: { ...options },
    cwd: '', input: { type: 'none', value: '' }, variables: [], checks: [], processes: []
  }
}
export function newProcess(index: number): ProcessSpec {
  return {
    id: crypto.randomUUID(), name: '', color: colors[index % colors.length], selected: true,
    command: '', args: [], cwd: '', env: [], inheritEnv: true, stdin: { type: 'task', value: '' },
    output: 'stdout', file: '{{output}}', allowUnchanged: false, exitCodes: [0], checks: []
  }
}
export function newRule(kind: Operator = 'exact'): Rule {
  return { kind, value: '', extra: '', args: [], source: 'result' }
}
// Stop at limit + 1 if a longer list cannot repeat in this report.
export function cycleLength(value:string,limit=Infinity) {
  let length = 1
  for (let i=value.indexOf('\n'); i>=0; i=value.indexOf('\n',i+1)) {
    if (++length>limit) break
  }
  return length
}

// List positions repeat at the least common multiple of the lengths.
// Once it exceeds the limit, no larger multiple can fit either.
export function cyclePeriod(lengths:number[],limit:number) {
  let period = 1
  for (const length of lengths) {
    let a = period, b = length
    while (b) [a,b] = [b,a%b]
    period = period / a * length
    if (period>limit) return
  }
  return period
}

export function variableReader({ value, cycle }: Pair) {
  if (!cycle) return () => value
  // Index only rows reached so far. Warmups and measurements can restart independently.
  const starts = [0], long: string[] = []
  let newline = 0
  return (iteration: number) => {
    while (starts.length <= iteration && newline >= 0) {
      newline = value.indexOf('\n', starts.at(-1))
      if (newline >= 0) starts.push(newline + 1)
    }
    const index = (iteration - 1) % starts.length
    const start = starts[index], next = starts[index + 1]
    const end = next === undefined ? value.length : next - (value[next - 2] === '\r' ? 2 : 1)
    // Reusing long slices lets grouping reuse their string hashes on later cycles.
    if (end - start >= 64) return long[index] ??= value.slice(start, end)
    return value.slice(start, end)
  }
}
// Inspection and chart navigation revisit the same list at neighboring positions.
const cycleReaders = new WeakMap<Pair,{value:string; read:ReturnType<typeof variableReader>}>()
export function variableValue(pair: Pair, iteration: number) {
  if (!pair.cycle) return pair.value
  let cached = cycleReaders.get(pair)
  if (!cached || cached.value!==pair.value) {
    cached = {value:pair.value,read:variableReader(pair)}
    cycleReaders.set(pair,cached)
  }
  return cached.read(iteration)
}
export function selected(task: Task) {
  return task.processes.filter(p => p.selected)
}
export function runInfo({ task: _task, machine: _machine, samples: _samples, previews: _previews, ...info }: Run): RunInfo {
  return info
}
export function pushSample(run: Run, sample: Sample) {
  run.samples.push(sample)
  run.completed++
  if (sample.errors.length) run.failed++
}
export function describeError(err: unknown) {
  return err instanceof Error ? err.message : String(err)
}
