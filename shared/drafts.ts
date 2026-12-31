import { icons, type Input, type Pair, type ProcessSpec, type Task, type Workspace } from './model'
import { fieldLimit, maxArguments, maxProcesses, safeId } from './validate'
import { batchLimit, type BatchChoice, type VariantTarget } from './processBatch'

export type TaskDraft = { type:'task'; task:Task; fresh:boolean }
export type ProcessDraft = { type:'process'; taskId:string; spec:ProcessSpec; codes:string; fresh:boolean; taskInput?:Input; taskVariables?:Pair[] }
export type BatchDraft = {type:'batch'; taskId:string; source:string; choices:BatchChoice[]; editing:boolean; variant?:VariantTarget}
export type Draft = TaskDraft | ProcessDraft | BatchDraft
export type DraftUpdate = Draft
  | {type:'edit-task';id:string;task:Partial<Task>}
  | {type:'edit-batch';taskId:string;batch:Partial<Pick<BatchDraft,'source'|'choices'|'editing'|'variant'>>}
  | {type:'edit-process';id:string;taskId:string;spec:Partial<ProcessSpec>;codes:string;taskInput?:Input|null;taskVariables?:Pair[]|null}

function changed<T extends object>(before:T,after:T,pending?:Partial<T>) {
  const changes:Partial<T>={...pending}
  for (const key in after) if (Object.hasOwn(after,key) && before[key]!==after[key]) changes[key]=after[key]
  return changes
}

// Carry unacknowledged edits forward if a previous message was refused. Leave
// unchanged fields out so a keystroke needn't copy megabytes of shared input.
export function draftUpdate(before:Draft|null,next:Draft|null,pending?:DraftUpdate|null):DraftUpdate|null {
  if (before?.type==='batch' && next?.type==='batch' && before.taskId===next.taskId) {
    const prior=pending?.type==='edit-batch' && pending.taskId===next.taskId ? pending.batch : undefined
    if (before.variant?.processId!==next.variant?.processId) return next
    const {source,choices,editing,variant}=next
    return {type:'edit-batch',taskId:next.taskId,batch:changed(before,{source,choices,editing,variant},prior)}
  }
  if (before?.type==='task' && next?.type==='task' && before.task.id===next.task.id) {
    const prior=pending?.type==='edit-task' && pending.id===next.task.id ? pending.task : undefined
    return {type:'edit-task',id:next.task.id,task:changed(before.task,next.task,prior)}
  }
  if (before?.type==='process' && next?.type==='process' && before.taskId===next.taskId && before.spec.id===next.spec.id) {
    const prior=pending?.type==='edit-process' && pending.taskId===next.taskId && pending.id===next.spec.id ? pending : undefined
    return {type:'edit-process',id:next.spec.id,taskId:next.taskId,spec:changed(before.spec,next.spec,prior?.spec),codes:next.codes,
      taskInput:before.taskInput===next.taskInput ? prior?.taskInput : next.taskInput ?? null,
      taskVariables:before.taskVariables===next.taskVariables ? prior?.taskVariables : next.taskVariables ?? null}
  }
  return next
}

export function applyDraftUpdate(before:Draft|null,update:DraftUpdate|null):Draft|null {
  if (update===null) return null
  let next:Draft
  if (update.type==='edit-task') {
    if (before?.type!=='task' || before.task.id!==update.id || !update.task || Object.hasOwn(update.task,'id'))
      throw Error('This task draft is no longer active.')
    next={...before,task:{...before.task,...update.task}}
  } else if (update.type==='edit-batch') {
    if (before?.type!=='batch' || before.taskId!==update.taskId || !update.batch ||
        Object.keys(update.batch).some(key=>!['source','choices','editing','variant'].includes(key)) ||
        ('variant' in update.batch && update.batch.variant?.processId!==before.variant?.processId))
      throw Error('This command draft is no longer active.')
    next={...before,...update.batch}
  } else if (update.type==='edit-process') {
    if (before?.type!=='process' || before.taskId!==update.taskId || before.spec.id!==update.id ||
        !update.spec || Object.hasOwn(update.spec,'id')) throw Error('This process draft is no longer active.')
    next={...before,spec:{...before.spec,...update.spec},codes:update.codes}
    if (update.taskInput!==undefined) next.taskInput=update.taskInput ?? undefined
    if (update.taskVariables!==undefined) next.taskVariables=update.taskVariables ?? undefined
  } else next=update
  if (!structured(next)) throw Error('Invalid editor draft.')
  return next
}

function variableList(value:Pair[]) {
  return Array.isArray(value) && value.every(item => typeof item?.key === 'string' && typeof item.value === 'string' &&
    (item.cycle === undefined || typeof item.cycle === 'boolean'))
}

// A half-written field is allowed to be invalid. Check structure here so
// the editor can reopen it. Normal task validation still gates save and run.
function structured(draft:Draft) {
  if (draft?.type==='batch') {
    const {source,choices,editing,variant}=draft
    if (variant!==undefined && (!safeId(variant?.processId) || !Number.isSafeInteger(variant.argument) ||
        variant.argument<0 || variant.argument>=maxArguments)) return false
    return safeId(draft.taskId) && typeof editing==='boolean' && typeof source==='string' && source.length<=batchLimit &&
      Array.isArray(choices) && choices.length<=maxProcesses &&
      choices.every(c=>safeId(c?.id) && Number.isSafeInteger(c.line) && c.line>0 &&
        typeof c.name==='string' && c.name.length<=120 && typeof c.selected==='boolean' &&
        typeof c.command==='string' && c.command.length<=fieldLimit) &&
      new Set(choices.map(c=>c.id)).size===choices.length
  }
  if (!draft || typeof draft.fresh!=='boolean') return false
  if (draft.type==='task') {
    const t=draft.task
    if (!t || !safeId(t.id) || typeof t.name!=='string' || !icons.includes(t.icon) || !t.input ||
        !t.options || !variableList(t.variables) || !Array.isArray(t.checks) || !Array.isArray(t.processes) ||
        !Array.isArray(t.measurements ?? []) || !Array.isArray(t.overrides ?? [])) return false
    return true
  }
  if (draft.type==='process') {
    const p=draft.spec
    const input=draft.taskInput
    if (draft.taskVariables !== undefined && !variableList(draft.taskVariables)) return false
    if (input!==undefined && (!input || !['none','text','file'].includes(input.type) || typeof input.value!=='string')) return false
    if (!safeId(draft.taskId) || !p || !safeId(p.id) || typeof p.name!=='string' ||
        typeof draft.codes!=='string' || typeof p.command!=='string' || typeof p.file!=='string' ||
        !Array.isArray(p.args) || !p.args.every(arg=>typeof arg==='string') ||
        !Array.isArray(p.env) || !p.env.every(pair=>typeof pair?.value==='string') ||
        !Array.isArray(p.checks) || !Array.isArray(p.exitCodes) || typeof p.stdin?.value!=='string') return false
    return true
  }
  return false
}

export function recoverable(draft:Draft,workspace:Workspace) {
  if (!structured(draft)) return false
  if (draft.type==='task') return workspace.tasks.some(item=>item.id===draft.task.id)!==draft.fresh
  const task=workspace.tasks.find(t=>t.id===draft.taskId)
  if (draft.type==='batch') {
    const {variant}=draft
    return !!task && workspace.current===task.id &&
      (!variant || task.processes.some(p=>p.id===variant.processId && variant.argument<=p.args.length)) &&
      !draft.choices.some(c=>task.processes.some(p=>p.id===c.id))
  }
  return !!task && workspace.current===task.id && task.processes.some(item=>item.id===draft.spec.id)!==draft.fresh
}
