import type { ProcessSpec, Task } from './model'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Imported objects can have different key order. Avoid serializing large inputs on selection changes.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v,i) => same(v,b[i]))
  if (!isRecord(a) || !isRecord(b)) return false
  return Object.keys({...a,...b}).every(key => same(a[key],b[key]))
}

// The runner uses the resolved options, regardless of which defaults are pinned.
function sharedSetup({ processes: _processes, overrides: _overrides, icon: _icon, measurements = [], ...task }: Task) {
  return { ...task, measurements }
}

function processSetup({ selected: _selected, color: _color, ...spec }: ProcessSpec) {
  return spec
}

/** Selection is for the next run. Match saved setups by ID even when the list moves. */
export function taskChanges(task: Task, saved: Task) {
  const { processes } = task
  const recorded = saved.processes
  const shared = !same(sharedSetup(task),sharedSetup(saved))
  const byId = new Map(recorded.map(p => [p.id, p]))
  const edited = new Set<string>()
  for (const p of processes) {
    const previous = byId.get(p.id)
    if (previous && (shared || !same(processSetup(p),processSetup(previous)))) edited.add(p.id)
  }
  const listChanged = processes.length !== recorded.length || processes.some((p,i) => p.id !== recorded[i].id)
  return { changed: shared || listChanged || edited.size > 0, edited }
}
