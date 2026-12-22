import { scanVariables } from './command'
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
// Output previews only change what samples keep. Names are compared below.
function sharedSetup({ processes: _processes, overrides: _overrides, icon: _icon, name: _name, preview: _preview,
  measurements = [], ...task }: Task) {
  return { ...task, measurements }
}

function processSetup({ selected: _selected, color: _color, name: _name, ...spec }: ProcessSpec) {
  return spec
}

// IDs of processes that expand {{task}} or {{process}}. A task-level use reaches every process.
function nameUses(task: Task, windows: boolean) {
  const uses = { windows, task: new Set<string>(), process: new Set<string>() }
  scanVariables(task,windows,(key,_location,_source,p) => {
    if (key === 'task' || key === 'process') for (const {id} of p ? [p] : task.processes) uses[key].add(id)
  })
  return uses
}
// A saved run never changes. Scan it once, and only after a rename.
const scans = new WeakMap<Task, ReturnType<typeof nameUses>>()

/** Selection is for the next run. Match saved setups by ID even when the list moves. */
export function taskChanges(task: Task, saved: Task, windows: boolean) {
  const { processes } = task
  const recorded = saved.processes
  const shared = !same(sharedSetup(task),sharedSetup(saved))
  const byId = new Map(recorded.map(p => [p.id, p]))
  // Other fields match whenever this is called, so the saved run shows the same uses.
  const uses = (key: 'task' | 'process', id: string) => {
    let found = scans.get(saved)
    if (!found || found.windows !== windows) scans.set(saved, found = nameUses(saved,windows))
    return found[key].has(id)
  }
  const edited = new Set<string>()
  for (const p of processes) {
    const previous = byId.get(p.id)
    if (previous && (shared || !same(processSetup(p),processSetup(previous))
      || (task.name !== saved.name && uses('task',p.id)) || (p.name !== previous.name && uses('process',p.id)))) edited.add(p.id)
  }
  const listChanged = processes.length !== recorded.length || processes.some((p,i) => p.id !== recorded[i].id)
  return { changed: shared || listChanged || edited.size > 0, edited }
}
