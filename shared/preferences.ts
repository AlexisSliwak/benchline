import { statistics, type Statistic } from './stats'
import { defaults, workspaceFormat, type Options, type Preferences, type Task, type Workspace } from './model'

export const shortcutNames = {
  create: 'New task', search: 'Find a task or run', run: 'Run benchmark',
  history: 'Run history', settings: 'Settings', sidebar: 'Toggle sidebar',
  undo: 'Undo task edit', redo: 'Redo task edit'
}
export type Action = keyof typeof shortcutNames
export type Shortcuts = Record<Action,string>
export const shortcutIds = Object.keys(shortcutNames) as Action[]
export const optionKeys = Object.keys(defaults) as (keyof Options)[]

export function defaultPreferences(): Preferences {
  return {
    theme:'dark', compact:false, showSystem:true, savePreviews:true, defaults:{...defaults},
    channel:'stable', updateChoice:false, autoCheck:false, autoDownload:false,
    notifyUpdates:true, notifyComplete:true, notifyErrors:true,
    shortcuts:{
      create:'Mod+N', search:'Mod+K', run:'Mod+Enter', history:'Mod+H',
      settings:'Mod+,', sidebar:'Mod+B', undo:'Mod+Z', redo:'Mod+Shift+Z'
    }
  }
}

// Older tasks have fully specified options. Preserve them until the user
// explicitly chooses to follow global defaults.
export function withDefaults(task: Task, global: Options): Task {
  if (!task.overrides) return task
  const options = {...global}
  for (const key of task.overrides) Object.assign(options,{[key]:task.options[key]})
  return {...task,options}
}
// When importing from another workspace, a setting that followed its defaults
// must not change the next time an unrelated preference is saved here.
export function preservePlan(task: Task, local: Options): Task {
  const {overrides, options} = task
  if (!overrides) return task
  const extra = optionKeys.filter(key=>!overrides.includes(key) && options[key]!==local[key])
  return extra.length ? {...task,overrides:[...overrides,...extra]} : task
}
export function applyPreferences(workspace: Workspace, prefs: Preferences): Workspace {
  return {...workspace,prefs,tasks:workspace.tasks.map(task=>withDefaults(task,prefs.defaults))}
}
export function upgradeWorkspace(data: Workspace) {
  if (data?.format!==undefined && data.format!==workspaceFormat)
    throw Object.assign(Error('This workspace needs a compatible version of Benchline. Reopen it with the version that saved it. Your files are unchanged.'),{code:'EWORKSPACE'})
  if (!data?.prefs || !Array.isArray(data.tasks)) throw Error('Missing preferences or tasks.')
  const defaults = defaultPreferences()
  const prefs = {...defaults,...data.prefs,shortcuts:{...defaults.shortcuts,...data.prefs.shortcuts}}
  // The original default was on. Only an explicit opt-out can be inferred.
  if (data.prefs.updateChoice===undefined) {
    prefs.updateChoice=data.prefs.autoCheck===false
    prefs.autoCheck=prefs.autoDownload=false
  }
  return {...data,prefs}
}

export function shortcutError(map: Shortcuts) {
  const seen = new Map<string,Action>()
  for (const action of shortcutIds) {
    const key = map?.[action]
    if (typeof key !== 'string' || !/^(Mod\+|Alt\+|Mod\+Alt\+)(Shift\+)?([A-Z0-9]|Enter|,|\.|\/|;|F(?:[1-9]|1[0-2]))$/.test(key))
      return 'Use Ctrl or Alt with a letter, number, function key, punctuation or Enter.'
    if (['Mod+Q','Mod+W','Mod+R','Mod+Shift+R','Mod+Shift+I','Alt+F4','Alt+Tab'].includes(key))
      return 'That combination is reserved. Choose a different shortcut.'
    const other = seen.get(key)
    if (other) return shortcutNames[other] + ' and ' + shortcutNames[action] + ' use the same shortcut.'
    seen.set(key,action)
  }
}
type Key = { key:string; code:string; ctrlKey:boolean; metaKey:boolean; shiftKey:boolean; altKey:boolean }
export function shortcutFromKey(e: Key) {
  if (!e.ctrlKey && !e.metaKey && !e.altKey) return ''
  const punctuation: Record<string,string> = {Comma:',',Period:'.',Slash:'/',Semicolon:';'}
  const key = punctuation[e.code] || (/^Digit[0-9]$/.test(e.code) ? e.code.slice(-1) : e.key.length === 1 ? e.key.toUpperCase() : e.key)
  if (!/^(?:[A-Z0-9]|Enter|,|\.|\/|;|F(?:[1-9]|1[0-2]))$/.test(key)) return ''
  return (e.ctrlKey || e.metaKey ? 'Mod+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + key
}
export const displayShortcut = (key: string, mac = false) => key.replace('Mod+', mac ? '⌘+' : 'Ctrl+').replaceAll('+',' ')

export type Page = 'task' | 'history' | 'report' | 'compare'
export const taskSorts = { name:'Name (A–Z)', recent:'Recently opened', processes:'Most processes' }
// Keep the sidebar order in the bounded session file, outside saved task configurations.
export const pinLimit = 50
// Leave space in the 16 KiB session for task pins, recent items and the history search.
export const baselineLimit = 40
export const historyQueryLimit = 500
type RecordId = {id:string; taskId:string}
export function savedBaselines<T extends RecordId>(runs: T[], ids?: string[]) {
  const saved = new Map<string,T>()
  if (!ids?.length) return saved
  const wanted = new Set(ids)
  const found = new Map(runs.filter(r=>wanted.has(r.id)).map(r=>[r.id,r]))
  for (const id of wanted) {
    const run = found.get(id)
    if (run && !saved.has(run.taskId)) saved.set(run.taskId,run)
    if (saved.size === baselineLimit) break
  }
  return saved
}
// "all" is both the legacy unfiltered setting and a valid task ID. A colon cannot occur in an ID.
export const historyTaskFilter = (id:string) => id==='all' ? 'task:all' : id
export const historySorts = {
  newest:'Newest first', oldest:'Oldest first', task:'Task name', label:'Run label',
  duration:'Longest duration', shortest:'Shortest duration', failures:'Most failures', processes:'Most processes', iterations:'Most iterations'
}
export type View = {
  page:Page; target?:string; currentTask?:string; filter:string; collapsed:boolean; recent:string[]
  pinned?:string[]
  baselines?:string[]
  taskSort?:keyof typeof taskSorts
  historyQuery:string; historyStatus:string; historySelection?:string[]; historyDay?:string
  historyAnchor?:string; historySort?:keyof typeof historySorts
  dismissedUpdate?:string
  reportFrom?:{ page:Exclude<Page,'report'>; runId:string }
  comparison?:{ a:string; b:string; metric:string; statistic?:Statistic }
  chart?:{ metric:string; bars:boolean }
}
export function defaultView(): View {
  return {page:'task',filter:'all',collapsed:false,recent:[],historyQuery:'',historyStatus:'all'}
}
export function restoreView(data: Partial<View> | undefined, runs: RecordId[], tasks: Pick<Task,'id'>[] = [], unreadable?:ReadonlySet<string>): View {
  const view = defaultView()
  if (!data) return view
  const has = (id:unknown) => typeof id === 'string' && runs.some(r => r.id===id)
  if (has(data.target)) view.target=data.target
  if (typeof data.currentTask==='string' && data.currentTask.length<=100) view.currentTask=data.currentTask
  if (has(data.historyAnchor)) view.historyAnchor=data.historyAnchor
  if (typeof data.historySort==='string' && Object.hasOwn(historySorts,data.historySort)) view.historySort=data.historySort
  if (typeof data.dismissedUpdate==='string' && data.dismissedUpdate.length<=100) view.dismissedUpdate=data.dismissedUpdate
  if (data.page==='history' || data.page==='compare' || (data.page==='report' && view.target)) view.page=data.page
  if (typeof data.filter === 'string' && runs.some(r => historyTaskFilter(r.taskId)===data.filter)) view.filter=data.filter
  view.collapsed = data.collapsed === true
  if (typeof data.taskSort==='string' && Object.hasOwn(taskSorts,data.taskSort)) view.taskSort=data.taskSort
  if (Array.isArray(data.recent)) view.recent = data.recent.filter(id => typeof id==='string' && id.length<=100).slice(0,15)
  if (Array.isArray(data.pinned)) {
    const ids = new Set(tasks.map(t => t.id))
    view.pinned = [...new Set(data.pinned.filter(id => ids.has(id)))].slice(0,pinLimit)
  }
  if (Array.isArray(data.baselines)) {
    const ids = new Set([...savedBaselines(runs,data.baselines).values()].map(r=>r.id))
    // Keep a temporarily unreadable run behind any replacement the user chose.
    if (unreadable?.size) for (const id of data.baselines) {
      if (ids.size===baselineLimit) break
      if (unreadable.has(id)) ids.add(id)
    }
    view.baselines = [...ids]
  }
  if (typeof data.historyQuery==='string') view.historyQuery=data.historyQuery.slice(0,historyQueryLimit)
  const day = data.historyDay
  if (typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) && !day.startsWith('0000') &&
      Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day) view.historyDay = day
  if (['all','passed','failed','stopped','interrupted','examples','baselines'].includes(data.historyStatus ?? '')) view.historyStatus=data.historyStatus!
  if (Array.isArray(data.historySelection)) {
    const [a,b] = data.historySelection.slice(0,2).map(id=>runs.find(r=>r.id===id)).filter(r=>r!==undefined)
    if (a && runs.some(r=>r.taskId===a.taskId && r.id!==a.id))
      view.historySelection=b && b.taskId===a.taskId && b.id!==a.id ? [a.id,b.id] : [a.id]
  }
  const pair = data.comparison
  if (pair && has(pair.a) && has(pair.b) && pair.a!==pair.b && typeof pair.metric==='string' &&
      runs.find(r=>r.id===pair.a)?.taskId === runs.find(r=>r.id===pair.b)?.taskId) {
    // Older views have no statistic. Drop an unknown one and keep the pair.
    const {a,b,metric,statistic} = pair
    view.comparison = {a,b,metric}
    if (typeof statistic === 'string' && Object.hasOwn(statistics,statistic)) view.comparison.statistic = statistic
  }
  // A missing baseline must not silently turn into a different comparison.
  if (data.page==='report' && data.reportFrom) {
    const {page,runId}=data.reportFrom
    if (!view.target && (page==='history' || page==='compare')) view.page='history'
    if (view.target && has(runId) && (page==='history' || page==='task' || (page==='compare' && (!pair || view.comparison))))
      view.reportFrom={page,runId}
  }
  if (view.page==='compare' && pair && !view.comparison) view.page='history'
  if (typeof data.chart?.metric==='string' && typeof data.chart.bars==='boolean') view.chart=data.chart
  return view
}
