import { selected, type ProcessSpec, type Sample, type Task } from './model'

export type RetryPlan = {
  task: Task
  failed: number
  reference?: ProcessSpec
  compares: boolean
}

const matchesFirst = (item: Task | ProcessSpec) => item.checks.some(rule => rule.kind === 'same')

export function retryPlan(task: Task, samples: Sample[]): RetryPlan | undefined {
  const list = selected(task)
  const ids = new Set(samples.filter(sample => sample.errors.length).map(sample => sample.processId))
  const failed = list.filter(p => ids.has(p.id))
  if (!failed.length) return

  // The runner skips "Matches first process" on the first selected command.
  // Preserve that identity even when the original execution order was shuffled.
  const shared = matchesFirst(task)
  const reference = shared || failed.some(matchesFirst) ? list[0] : undefined
  const processes = reference && !ids.has(reference.id) ? [reference,...failed] : failed
  return {
    task: { ...task, processes, options: { ...task.options, iterations:1, warmups:0, keep:'none' } },
    failed: failed.length,
    reference,
    compares: failed.some(p => p !== reference && (shared || matchesFirst(p)))
  }
}
