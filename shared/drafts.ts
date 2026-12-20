import { icons, type Input, type ProcessSpec, type Task, type Workspace } from './model'
import { safeId } from './validate'

export type TaskDraft = { type:'task'; task:Task; fresh:boolean }
export type ProcessDraft = { type:'process'; taskId:string; spec:ProcessSpec; codes:string; fresh:boolean; taskInput?:Input }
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
    const input=draft.taskInput
    if (input!==undefined && (!input || !['none','text','file'].includes(input.type) || typeof input.value!=='string')) return false
    if (!task || workspace.current!==task.id || !p || !safeId(p.id) || typeof p.name!=='string' ||
        typeof draft.codes!=='string' || typeof p.command!=='string' || typeof p.file!=='string' ||
        !Array.isArray(p.args) || !p.args.every(arg=>typeof arg==='string') ||
        !Array.isArray(p.env) || !p.env.every(pair=>typeof pair?.value==='string') ||
        !Array.isArray(p.checks) || !Array.isArray(p.exitCodes) || typeof p.stdin?.value!=='string') return false
    return task.processes.some(item=>item.id===p.id)!==draft.fresh
  }
  return false
}
