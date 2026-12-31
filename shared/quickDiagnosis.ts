import { selected, type ProcessSpec, type Run, type RunStep, type Sample, type Task } from './model'
import { samplePhase } from './failureReview'

export type AttemptPair = { original: Sample; retry: Sample }

// A stopped retry and a narrower second retry can both leave original failures untested.
export function retryComparison(original: Sample[], retry: Sample[]) {
  const latest = new Map(retry.map(sample => [sample.processId,sample]))
  const groups = { recovered:new Set<string>(), persistent:new Set<string>(), regressed:new Set<string>(), missing:new Set<string>() }
  const pairs = new Map<string,AttemptPair>()
  for (const first of original) {
    const next = latest.get(first.processId)
    if (!next) {
      if (first.errors.length) groups.missing.add(first.processId)
      continue
    }
    pairs.set(first.processId,{original:first,retry:next})
    if (first.errors.length) {
      if (next.errors.length) groups.persistent.add(first.processId)
      else groups.recovered.add(first.processId)
    } else if (next.errors.length) groups.regressed.add(first.processId)
  }
  return {groups,pairs}
}

// Each execution can contribute several distinct messages, even when only one is visible in the list.
export function failureGroups(query: string) {
  const term = query.trim().toLowerCase()
  const positions = new Map<string,number>()
  let previousSamples: Sample[] = [], previousIndices: number[] = []
  let groups: { message: string; indices: number[] }[] = []
  return (samples: Sample[], indices: number[]) => {
    // Live samples are appended in order. A different process or phase filter may replace the prefix.
    if (previousIndices.length > indices.length ||
        previousIndices.some((index,i) => index !== indices[i] || previousSamples[index] !== samples[index])) {
      previousIndices = []
      groups = []
      positions.clear()
    }
    if (previousIndices.length === indices.length) return groups
    const next = groups.slice()
    for (let i = previousIndices.length; i < indices.length; i++) {
      const index = indices[i]
      const sample = samples[index]
      const all = !term || samplePhase(sample).toLowerCase().includes(term)
      for (const message of sample.errors) {
        if (!all && !message.toLowerCase().includes(term)) continue
        const at = positions.get(message)
        if (at === undefined) {
          positions.set(message,next.length)
          next.push({message,indices:[index]})
        } else if (next[at].indices.at(-1) !== index) {
          // Copy only changed groups so a visible page keeps an immutable snapshot.
          if (next[at] === groups[at]) next[at] = {message,indices:next[at].indices.slice()}
          next[at].indices.push(index)
        }
      }
    }
    previousSamples = samples
    previousIndices = indices
    groups = next
    return groups
  }
}

export type RetryPlan = {
  task: Task
  failed: number
  reference?: ProcessSpec
  compares: boolean
}

const matchesFirst = (item: Task | ProcessSpec) => item.checks.some(rule => rule.kind === 'same')

function scopedSelection(task: Task, ids:Set<string>) {
  const list = selected(task)
  const requested = list.filter(p => ids.has(p.id))
  if (!requested.length) return

  // The runner skips "Matches first process" on the first selected command.
  // Preserve that identity even when the original execution order was shuffled.
  const shared = matchesFirst(task)
  const reference = shared || requested.some(matchesFirst) ? list[0] : undefined
  const processes = reference && !ids.has(reference.id) ? [reference,...requested] : requested
  return { processes, reference, count:requested.length,
    compares:requested.some(p => p !== reference && (shared || matchesFirst(p))) }
}

export function sampleTask({task,previews}:Pick<Run,'task'|'previews'>, processId:string):Task|undefined {
  const scoped = scopedSelection(task,new Set([processId]))
  if (scoped) return { ...task, processes:scoped.processes, preview:previews ? task.preview : false }
}

export function retryPlan(task: Task, samples: Sample[], step?:RunStep): RetryPlan | undefined {
  const ids = new Set(samples.filter(sample => sample.errors.length).map(sample => sample.processId))
  const scoped = scopedSelection(task,ids)
  if (!scoped) return
  const { processes, reference, compares, count } = scoped
  // The main process validates a chosen round against the original bounds before narrowing it.
  const options = step ? task.options : { ...task.options, iterations:1, warmups:0 }
  return {
    task: { ...task, processes, options: { ...options, keep:'none' } },
    failed:count, reference, compares
  }
}
