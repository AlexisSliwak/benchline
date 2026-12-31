import type { Options, RunInfo, RunSetup } from './model'
import { optionKeys, type View } from './preferences'
import { same } from './taskChanges'

export function runsOnDay(history: RunInfo[], day?: string) {
  if (!day) return history
  // Local midnights can be 23 or 25 hours apart.
  const start = new Date(day + 'T00:00')
  const end = new Date(start)
  end.setHours(24,0,0,0)
  const from = start.getTime(), until = end.getTime()
  return history.filter(r => r.startedAt >= from && r.startedAt < until)
}

export function matchesHistoryStatus(run: RunInfo, status: string, baselines?: ReadonlyMap<string,RunInfo>) {
  switch (status) {
    case 'passed': return run.state === 'completed' && !run.failed && !run.error
    case 'failed': return !!run.failed || !!run.error
    case 'interrupted': return run.state === 'interrupted' || (!!run.error && run.state !== 'stopped')
    case 'stopped': return run.state === 'stopped'
    case 'examples': return !!run.example
    case 'baselines': return baselines?.get(run.taskId)?.id === run.id
    default: return true
  }
}

// Candidates are newest first for one task. Opening the baseline itself
// compares the newest other report against it, never against itself.
export function comparisonPair(candidates: RunInfo[], target?: string, baseline?: string) {
  const current = candidates.find(r=>r.id===target) ?? candidates[0]
  if (candidates.length < 2) return {a:'', b:current?.id ?? ''}
  const saved = candidates.find(r=>r.id===baseline)
  const other = current === candidates[0] ? candidates[1] : candidates[0]
  return {a:(saved ?? other).id, b:(saved === current ? other : current).id}
}

// The workspace supplies newest first. Keep that order for ties and avoid
// changing the order used by task boards or the previous-run shortcut.
export function sortHistory(runs: RunInfo[], order?: View['historySort']) {
  if (!order || order === 'newest') return runs
  const names = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'})
  return runs.toSorted((a,b) => {
    switch (order) {
      case 'oldest': return a.startedAt - b.startedAt
      case 'task': return names.compare(a.name,b.name)
      case 'label': return Number(!a.label) - Number(!b.label) || names.compare(a.label,b.label)
      case 'duration':
      case 'shortest':
        if (a.endedAt === null || b.endedAt === null) return Number(a.endedAt === null) - Number(b.endedAt === null)
        return (order === 'shortest' ? 1 : -1) * ((a.endedAt-a.startedAt) - (b.endedAt-b.startedAt))
      case 'failures': return b.failed - a.failed
      case 'processes': return b.processes - a.processes
      case 'iterations': return b.iterations - a.iterations
    }
  })
}

// Search the full history once, independently of paging and filters. An imported
// copy with the same start time isn't an earlier benchmark.
export function previousRuns(history: RunInfo[]) {
  const previous = new Map<string,RunInfo>()
  const latest = new Map<string,RunInfo>()
  for (const run of history.filter(r => !r.example).sort((a,b) => a.startedAt - b.startedAt)) {
    const last = latest.get(run.taskId)
    const before = last?.startedAt === run.startedAt ? previous.get(last.id) : last
    if (before) previous.set(run.id,before)
    latest.set(run.taskId,run)
  }
  return previous
}

// Only show known labels, never arbitrary keys or free text from imported reports.
function changedFields<T extends object>(a: T, b: T, names: Record<keyof T,string>) {
  const fields = new Set<string>()
  for (const key in {...a,...b}) {
    if (!same(a[key],b[key])) fields.add(Object.hasOwn(names,key) ? names[key] : 'Other saved fields')
  }
  return [...fields].join(' · ')
}

const optionNames: Record<keyof Options,string> = {
  iterations:'Iterations', warmups:'Warmups', timeoutMs:'Timeout', delayMs:'Delay',
  order:'Execution order', keep:'Retain full output', units:'Work units'
}
function optionValue(o: Options, key: keyof Options) {
  if (key === 'order') return {rotate:'Round robin',random:'Shuffle each iteration',grouped:'Group by process'}[o.order]
  if (key === 'keep') return {none:'Never',errors:'On failure',all:'Every execution'}[o.keep]
  return Number.isFinite(o[key]) ? String(o[key]) + (key.endsWith('Ms') ? ' ms' : '') : 'Unknown'
}

// Removing the last metric leaves an empty list. Older snapshots omit it.
export function comparableTask(task:RunSetup['task']) {
  return task.measurements===undefined ? {...task,measurements:[]} : task
}

export function configurationChanges(a: RunSetup, b: RunSetup) {
  const changes: [string,string][] = []
  const {options:left,processes:before,...taskA} = comparableTask(a.task)
  const {options:right,processes:after,...taskB} = comparableTask(b.task)
  for (const key of optionKeys) if (left[key] !== right[key])
    changes.push([optionNames[key],optionValue(left,key) + ' → ' + optionValue(right,key)])
  if (!changes.length && !same(left,right)) changes.push(['Run options','Other saved fields'])
  if (a.previews !== b.previews) changes.push(['Output previews',b.previews ? 'Off → On' : 'On → Off'])
  const shared = changedFields(taskA,taskB,{
    name:'Name', id:'Task ID', icon:'Icon', overrides:'Pinned defaults', preview:'Preview override',
    input:'Shared input', cwd:'Working directory', variables:'Variables', checks:'Checks', measurements:'Custom metrics'
  })
  if (shared) changes.push(['Task',shared])

  const byId = new Map(before.map((p,i) => [p.id,{p,index:i+1}]))
  let last = 0, reordered = false
  for (const [i,p] of after.entries()) {
    const original = byId.get(p.id)
    if (!original) {
      changes.push(['Process ' + (i+1) + ' in B',p.selected ? 'Added and selected' : 'Added, unselected'])
      continue
    }
    byId.delete(p.id)
    if (original.index < last) reordered = true
    last = original.index
    const fields = changedFields(original.p,p,{
      name:'Name', color:'Color', id:'Process ID', selected:p.selected ? 'Selected in B' : 'Deselected in B',
      command:'Executable', args:'Arguments', cwd:'Working directory', env:'Environment', inheritEnv:'Environment inheritance',
      stdin:'Standard input', output:'Result source', file:'Result path', allowUnchanged:'Accept unchanged files',
      exitCodes:'Allowed exit codes', checks:'Checks'
    })
    const position = original.index === i+1 ? String(i+1) : original.index + ' → ' + (i+1)
    if (fields) changes.push(['Process ' + position,fields])
  }
  for (const {p,index} of byId.values())
    changes.push(['Process ' + index + ' in A',p.selected ? 'Removed, selected in A' : 'Removed, unselected in A'])
  if (reordered) changes.push(['Process order','Reordered'])
  const machine = changedFields(a.machine,b.machine,{
    platform:'Operating system', arch:'Architecture', cpu:'CPU', cores:'Core count', ram:'Memory',
    native:'Native measurements', version:'App version'
  })
  if (machine) changes.push(['Machine',machine])
  return changes
}
