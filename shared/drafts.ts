import { icons, type ProcessSpec, type Task, type Workspace } from './model'
import { safeId } from './validate'

export type TaskDraft = { type:'task'; task:Task; fresh:boolean }
export type ProcessDraft = { type:'process'; taskId:string; spec:ProcessSpec; codes:string; fresh:boolean }
export type Draft = TaskDraft | ProcessDraft

// A half-written field is allowed to be invalid. Check structure here so
// the editor can reopen it. Normal task validation still gates save and run.
export function recoverable(draft:Draft,workspace:Workspace) {
  if (!draft || typeof draft.fresh!=='boolean') return false
  if (draft.type==='task') {
    const t=draft.task
    if (!t || !safeId(t.id) || typeof t.name!=='string' || !icons.includes(t.icon) || !t.input ||
        !t.options || !Array.isArray(t.variables) || !Array.isArray(t.checks) || !Array.isArray(t.processes) ||
        !Array.isArray(t.measurements ?? []) || !Array.isArray(t.overrides ?? [])) return false
    return workspace.tasks.some(item=>item.id===t.id)!==draft.fresh
  }
  if (draft.type==='process') {
    const task=workspace.tasks.find(t=>t.id===draft.taskId)
    const p=draft.spec
    if (!task || workspace.current!==task.id || !p || !safeId(p.id) || typeof p.name!=='string' ||
        typeof draft.codes!=='string' || !Array.isArray(p.args) || !Array.isArray(p.env) ||
        !Array.isArray(p.checks) || !Array.isArray(p.exitCodes) || !p.stdin) return false
    return task.processes.some(item=>item.id===p.id)!==draft.fresh
  }
  return false
}
