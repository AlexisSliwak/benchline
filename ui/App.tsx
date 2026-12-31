import { lazy, startTransition, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, Plus, X } from 'lucide-react'
import { colors, describeError, newProcess, newTask, selected, type Active, type PauseState, type Preferences, type ProcessSpec, type Progress, type Run, type RunInfo, type Sample, type Session, type Task, type Workspace } from '../shared/model'
import { applyPreferences, baselineLimit, displayShortcut, historyTaskFilter, optionKeys, pinLimit, preservePlan, restoreView, savedBaselines, shortcutFromKey, shortcutIds, type Action, type View } from '../shared/preferences'
import { executionLimitError, processLimitError } from '../shared/validate'
import { api, Button, DialogActions, Field, IconButton, Logo, Modal } from './kit'
import { SearchTasks, Shell, type Navigate, type Page, type SettingsPage } from './Shell'
import type { BatchDraft, ProcessDraft } from '../shared/drafts'
import type { Metric } from '../shared/stats'
import type { ComparisonSummary } from '../shared/runMarkdown'
import type { SettingsTab } from './SettingsSearch'
import type { FeedbackText } from './Settings'
import { UpdateConsent } from './Updates'
import { Board } from './Board'
import { RunLabel } from './RunLabel'
import { RunOnce } from './RunOnce'
import type { ProcessActions } from './Processes'
import { CompareView, HistoryView, useRecords } from './History'

const editors=()=>import('./Editors')
const inspect=()=>import('./Inspect')
const settings=()=>import('./Settings')
const TaskEditor=lazy(async()=>({default:(await editors()).TaskEditor}))
const ProcessEditor=lazy(async()=>({default:(await editors()).ProcessEditor}))
const Inspector=lazy(async()=>({default:(await inspect()).Inspector}))
const Feedback=lazy(async()=>({default:(await settings()).Feedback}))
const Help=lazy(async()=>({default:(await settings()).Help}))
const Settings=lazy(async()=>({default:(await settings()).Settings}))
const CommandReview=lazy(async()=>({default:(await import('./CommandReview')).CommandReview}))
const ShareRun=lazy(async()=>({default:(await import('./ShareRun')).ShareRun}))
const BatchProcesses=lazy(async()=>({default:(await import('./BatchProcesses')).BatchProcesses}))

type Overlay =
  | { type: SettingsPage | 'support'; settingsTab?:SettingsTab }
  | { type: 'task'; task: Task; fresh: boolean; recovered?:boolean; templates?:boolean }
  | (BatchDraft & {recovered?:boolean})
  | (Omit<ProcessDraft,'taskId'|'codes'> & {recovered?:boolean; codes?:string})
  | { type: 'inspect'; run?: Run; spec: ProcessSpec; sample?: Sample; metric?: Metric }
  | { type: 'confirm'; title: string; message: string; accept: string; danger?: boolean; action: () => void }
  | { type: 'label'; error?:string }
  | { type: 'plan'; changesFrom?:string; error?:string }
  | { type:'trial' }
  | { type: 'export'; format:'csv'|'json' }
  | { type: 'share'; source: Run | string }
  | { type: 'share-comparison'; comparison:ComparisonSummary }
  | { type: 'import' | 'rerun'; task: Task; error?:string }

type RunState = { history: RunInfo[]; live: Run | null; active: Active | null; pause: PauseState; last?: Run }
type RunAction =
  | { type: 'progress'; latest: Progress; samples: Sample[] }
  | { type: 'remove'; id: string }
  | { type: 'import'; info: RunInfo }
function transition(state: RunState, event: RunAction): RunState {
  if (event.type==='import') return {...state, history:[event.info,...state.history].sort((a,b)=>Number(!!a.example)-Number(!!b.example)||b.startedAt-a.startedAt)}
  if (event.type === 'remove') return { ...state, history:state.history.filter(h => h.id !== event.id), last: state.last?.id === event.id ? undefined : state.last }
  const {latest,samples} = event
  if (latest.type === 'start') return {...state,live:latest.run,active:null,pause:null}
  const {live} = state
  if (!live) return state
  if (latest.type === 'pause') return {...state,pause:latest.pause,
    live:latest.pausedMs===undefined ? live : {...live,pausedMs:latest.pausedMs}}
  const next = samples.length ? {
    ...live, samples:live.samples.concat(samples),
    completed:live.completed + samples.length,
    failed:samples.reduce((count, sample) => sample.errors.length ? count + 1 : count, live.failed)
  } : live
  if (latest.type !== 'end') return {...state,live:next,active:latest.type === 'active' ? latest.active : null}
  const {info} = latest
  return {...state,active:null,pause:null,live:null,last:{...next,...info},history:[info,...state.history.filter(h => h.id !== info.id)]}
}
function copyName(name:string, items:{name:string}[]) {
  const names=new Set(items.map(item=>item.name))
  for (let n=1; ; n++) {
    const suffix=n===1 ? ' copy' : ' copy '+n
    const candidate=name.slice(0,120-suffix.length).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+suffix
    if (!names.has(candidate)) return candidate
  }
}
function copyTask(task: Task, name: string) {
  const copy = structuredClone(task)
  copy.id = crypto.randomUUID()
  copy.name = name
  copy.processes.forEach(p => { p.id = crypto.randomUUID() })
  return copy
}
function nextColor(task: Task) {
  return colors.find(c => !task.processes.some(p => p.color === c)) || colors[task.processes.length % colors.length]
}
function Main({ session }: { session: Session }) {
  const [{live, active, history, last, pause}, dispatch] = useReducer(transition,{history:session.history,live:session.live,active:session.active,pause:session.pause})
  const [workspace, setWorkspace] = useState(session.workspace)
  const [appearance, previewAppearance] = useState<Pick<Preferences,'theme'|'compact'>>()
  const [overlay, setOverlay] = useState<Overlay | null>(session.draft ? {...session.draft,recovered:true} : null)
  const opened=useRef(new Set<Overlay['type']>())
  useEffect(()=>{
    if (session.live || session.draft) return
    // Warm common dialogs after the first paint, without delaying startup.
    const id=window.requestIdleCallback(()=>{ void Promise.allSettled([editors(),inspect(),settings()]) })
    return ()=>window.cancelIdleCallback(id)
  },[session])
  useLayoutEffect(()=>{ if (overlay) opened.current.add(overlay.type) },[overlay])
  function show(next:Overlay|null) {
    // Keep focus and avoid flashing a fallback on first load. Reopen synchronously.
    if (next && !opened.current.has(next.type)) startTransition(()=>setOverlay(next))
    else setOverlay(next)
  }
  const [view,setView] = useState(session.view)
  const [feedback,keepFeedback]=useState<FeedbackText>()
  const [revealProcess, setRevealProcess] = useState<string>()
  const {page,target,collapsed} = view
  const patchView = useCallback((patch:Partial<View>)=>setView(v=>({...v,...patch})),[])
  const [updates, setUpdates] = useState(session.updates)
  const askUpdates = updates.packaged && !workspace.prefs.updateChoice && !overlay
  const [saveError, setSaveError] = useState('')
  const [saving,setSaving]=useState(false)
  const previous = useRef<Workspace[]>([]), future = useRef<Workspace[]>([])
  const saveIndex = useRef(0)
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const runLabel = useRef<HTMLInputElement>(null)
  const [toast, setToast] = useState<{ text: string; error: boolean; reportId?:string } | null>(session.warning ? { text:session.warning, error:true } : null)
  const timer = useRef<number | undefined>(undefined)
  const task = workspace.tasks.find(t => t.id === workspace.current) ?? workspace.tasks[0]
  const pinned = useMemo(() => {
    if (!view.pinned?.length) return []
    const existing = new Set(workspace.tasks.map(t=>t.id))
    return view.pinned.filter(id=>existing.has(id))
  },[view.pinned,workspace.tasks])
  const baselines = useMemo(()=>savedBaselines(history,view.baselines),[history,view.baselines])
  const isReport = page === 'report'
  const here = page === 'task' && live?.taskId === task?.id && !!live
  const currentHistory = useMemo(()=>page === 'task' && !here ? history.filter(h => h.taskId === task?.id) : [],[page,here,history,task?.id])
  // History has only run IDs. An open board already has the exact snapshot under review.
  const sharing = overlay?.type === 'share' ? overlay.source : undefined
  const id = typeof sharing === 'string' ? sharing : isReport ? target : currentHistory[0]?.id
  // Keep the snapshot on screen when a different run finishes. Leaving it
  // releases the snapshot so a new comparison reads the saved measurements.
  const [displayed,setDisplayed] = useState<Run>()
  const cached = last?.id === id ? last : displayed?.id === id ? displayed : undefined
  if (displayed!==cached) setDisplayed(cached)
  const reportFor = useRecords(view,cached ? undefined : id)
  const record = reportFor(id)
  const run = here ? live : cached ?? record.record
  const visibleTask = isReport || here ? run?.task : task
  const liveTask = live?.task
  const searchTasks = useMemo(()=>liveTask ? workspace.tasks.map(t=>t.id===liveTask.id ? liveTask : t) : workspace.tasks,
    [workspace.tasks,liveTask])
  const busy = !!live || starting

  const toastMessage = useCallback((text: string, error = false, reportId?:string) => {
    window.clearTimeout(timer.current)
    setToast({text,error,reportId})
    timer.current = window.setTimeout(() => setToast(null), error || reportId ? 9000 : 3300)
  },[])
  const notify = useCallback((e: unknown) => toastMessage(describeError(e),true),[toastMessage])
  useEffect(()=>{ void api.saveView(view).catch(notify) },[view,notify])
  useEffect(()=>api.onUpdates(setUpdates),[])
  const runId = useRef(session.live?.id)
  const hasFailure = useRef(!!session.live?.failed)
  const finished = useEffectEvent(({id,taskId,error,state,failed}:RunInfo) => {
    setStopping(false)
    const reportId = page==='task' && task?.id===taskId ? undefined : id
    if (error) notify(error)
    else if (state === 'completed') {
      if (failed ? workspace.prefs.notifyErrors : workspace.prefs.notifyComplete)
        toastMessage(failed ? `Benchmark finished with ${failed} failed ${failed===1 ? 'execution' : 'executions'}` : 'Benchmark complete · Saved to history',!!failed,reportId)
    } else if (workspace.prefs.notifyComplete) toastMessage('Benchmark stopped · Partial results saved',false,reportId)
  })
  useEffect(() => {
    let samples: Sample[] = []
    let completed = session.live?.completed ?? 0
    let latest: Progress
    let timeout = 0
    function flush() {
      window.clearTimeout(timeout)
      timeout = 0
      dispatch({type:'progress',latest,samples})
      samples = []
    }
    const unsubscribe = api.onProgress(event => {
      if (event.type === 'start') {
        runId.current = event.run.id
        hasFailure.current = !!event.run.failed
        completed = event.run.completed
      }
      else if (runId.current !== (event.type === 'end' ? event.info.id : event.id)) return
      // A pause can arrive mid-execution or immediately after its final sample.
      if (event.type === 'pause' && timeout) flush()
      latest = event
      // Show the first error immediately. Batch subsequent samples and activity together.
      if (event.type === 'active' && timeout) return
      if (event.type === 'sample') {
        samples.push(event.sample)
        completed++
        if (!event.sample.errors.length || hasFailure.current) {
          // Leave more time for interaction as the plot grows. Only rendering
          // waits, and the collection window stays under a tenth of a second.
          const interval = Math.min(96,32+4*Math.floor(completed/1000))
          timeout ||= window.setTimeout(flush, interval)
          return
        }
        hasFailure.current=true
      }
      flush()
      if (event.type !== 'end') return
      runId.current = undefined
      finished(event.info)
    })
    return () => {
      unsubscribe()
      if (timeout) flush()
    }
  }, [])
  const theme=appearance?.theme ?? workspace.prefs.theme
  useLayoutEffect(() => {
    const system = matchMedia('(prefers-color-scheme: light)')
    function applyTheme() {
      document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'light' : 'dark') : theme
    }
    applyTheme()
    system.addEventListener('change',applyTheme)
    return () => system.removeEventListener('change',applyTheme)
  }, [theme])
  useEffect(() => { if (record.error) notify(record.error) }, [record.error,notify])
  async function persist(next:Workspace,finishDraft=false) {
    const index = ++saveIndex.current
    setSaving(true)
    try {
      await api.save(next,finishDraft)
      if (saveIndex.current === index) setSaveError('')
    } catch (error) {
      if (saveIndex.current === index) setSaveError('Changes are still in memory. Check available space and folder permissions, then retry saving.')
      throw error
    } finally { if (saveIndex.current===index) setSaving(false) }
  }
  function save(next:Workspace,edit = false) {
    if (edit) {
      previous.current = [...previous.current.slice(-29), workspace]
      future.current = []
    }
    setWorkspace(next)
    if (next.current!==workspace.current) patchView({currentTask:undefined})
    void persist(next,edit && (overlay?.type==='task'||overlay?.type==='process'||overlay?.type==='batch')).catch(notify)
  }
  function travel(undo:boolean) {
    if (busy) return
    const destination = (undo ? previous : future).current.pop()
    if (!destination) return
    ;(undo ? future : previous).current.push(workspace)
    save(applyPreferences(destination,workspace.prefs))
    patchView({page:'task',target:undefined})
    toastMessage(undo ? 'Task edit undone' : 'Task edit restored')
  }
  function storeTask(next: Task, fresh = false) {
    const tasks = fresh ? [...workspace.tasks,next] : workspace.tasks.map(t => t.id === next.id ? next : t)
    save({...workspace,tasks,current:next.id},true)
    if (fresh) patchView({page:'task',target:undefined,recent:[next.id,...view.recent].slice(0,15)})
    show(null)
  }
  function duplicateTask(source:Task) {
    const copy=copyTask(source,copyName(source.name,workspace.tasks))
    // Reports contain the resolved options from when they ran, even if defaults have since changed.
    if (isReport && run) {
      copy.overrides=[...optionKeys]
      if (!run.previews) copy.preview=false
    }
    show({type:'task',task:copy,fresh:true})
  }
  function pinTask(taskId:string) {
    if (pinned.includes(taskId)) patchView({pinned:pinned.filter(id=>id!==taskId)})
    else if (pinned.length>=pinLimit) toastMessage('Unpin a task first. You can pin up to '+pinLimit+' tasks.',true)
    else patchView({pinned:[taskId,...pinned]})
  }
  function toggleBaseline(run: RunInfo) {
    const previous = baselines.get(run.taskId)
    const other = (view.baselines ?? []).filter(id=>id!==previous?.id)
    if (!previous && other.length>=baselineLimit)
      return toastMessage('Clear a saved baseline first. You can save baselines for up to '+baselineLimit+' tasks.',true)
    const clear = previous?.id===run.id
    patchView({baselines:clear ? other : [run.id,...other]})
    toastMessage(clear ? 'Saved baseline cleared' : previous ? 'Saved baseline replaced' : 'Baseline saved for this task')
  }
  const historyTop = useRef(0)
  const returnFocus = useRef<string | undefined>(undefined)
  const from = isReport ? view.reportFrom : undefined
  const back = from?.page==='task' && !task ? 'history' : from?.page ?? 'history'
  useLayoutEffect(()=>{
    if (page==='history') document.querySelector('main')?.scrollTo(0,historyTop.current)
    else if (page==='task') document.querySelector('main')?.scrollTo(0,0)
  },[page,task?.id])
  // A closing search dialog restores its own focus before this effect runs.
  useEffect(()=>{
    const selector = revealProcess ? `.process-name[data-process="${CSS.escape(revealProcess)}"]` :
      page==='report' ? '.report-back' : returnFocus.current
    if (revealProcess) setRevealProcess(undefined)
    returnFocus.current=undefined
    if (!selector || document.querySelector('[role="dialog"]')) return
    const opener = document.querySelector<HTMLElement>(selector)
      ?? document.querySelector<HTMLInputElement>('.history-panel .filters input')
    opener?.focus()
  },[page,revealProcess])
  function reportOrigin(runId:string):View['reportFrom'] {
    if (isReport) return from
    // Without a pair, Compare shows the task of its target run. Search may open another task.
    if (page==='compare' && !view.comparison) runId=target ?? history[0]?.id ?? runId
    return {page,runId}
  }
  function go(next: Page, id?: string, baseline?: string) {
    if (page===next && !id) { close(); return }
    if (page==='history') historyTop.current=document.querySelector('main')?.scrollTop ?? 0
    if (next==='history' && id) historyTop.current=0
    const opener = isReport && next===back && !id ? from?.runId ?? target : undefined
    if (opener) {
      if (next==='history') returnFocus.current=`.history-name[data-run="${CSS.escape(opener)}"]`
      if (next==='compare') {
        const slot = view.comparison?.a===opener ? 'A' : view.comparison?.b===opener ? 'B' : undefined
        returnFocus.current=slot ? `[aria-label="Open run ${slot}"]` : view.comparison ? '.quick-search' : '.compare-empty button'
      }
      if (next==='task') returnFocus.current='.task-link[aria-current="page"]'
    }
    const reportFrom = next==='report' && id ? reportOrigin(id) : undefined
    const compareTarget = view.comparison?.b ?? (from?.page==='compare' ? from.runId : undefined)
    patchView({page:next,target:id ?? (next==='compare' ? compareTarget : undefined),reportFrom,
      ...(next==='task' && id ? {currentTask:id} : {}),
      ...(next==='history' && opener ? {historyAnchor:opener} : {}),
      ...(next==='history' && id ? {filter:historyTaskFilter(id),historyQuery:'',historyDay:undefined,historyStatus:'all',historySelection:undefined,historyAnchor:undefined} : {}),
      ...(next==='compare' && id ? {comparison:baseline ? {a:baseline,b:id,metric:'time'} : undefined} : {}),
      ...(id && (next==='task'||next==='report')?{recent:[id,...view.recent.filter(v=>v!==id)].slice(0,15)}:{})
    })
    if (next === 'task' && id && id!==workspace.current) setWorkspace({...workspace,current:id})
    show(null)
  }
  function createTask(templates=false) {
    show({type:'task',task:{...newTask('',workspace.prefs.defaults),overrides:[]},fresh:true,templates})
  }
  const nav: Navigate = {
    back:isReport ? back : undefined,
    go, create:()=>createTask(),
    show: type => show({type})
  }
  function close() { show(null) }
  function closeRunReview() { if (!starting) close() }
  function confirm(title: string, message: string, accept: string, action: () => void, danger = true) {
    show({type:'confirm',title,message,accept,action,danger})
  }
  function removeTask(t: Task) {
    confirm('Delete task?',`“${t.name}” and its process configurations will be removed. Saved runs will stay in history.`,'Delete task',() => {
      const tasks = workspace.tasks.filter(other => other.id !== t.id)
      save({...workspace,tasks,current:tasks[0]?.id ?? ''},true)
    })
  }
  function removeRun(info: RunInfo) {
    const saved = baselines.get(info.taskId)?.id === info.id ? ' This also clears the saved baseline for this task.' : ''
    confirm('Delete run?',`This removes the saved measurements and retained output files for this “${info.name}” run.${saved} This cannot be undone.`,'Delete run',() => {
      void api.removeRun(info.id).then(warning => {
        if (warning) toastMessage(warning,true)
        dispatch({type:'remove',id:info.id})
        setView(({baselines,...current})=>({
          ...restoreView({
            ...current,recent:current.recent.filter(id=>id!==info.id),
            ...(current.page==='report' && current.target===info.id ? {page:'history',target:undefined} : {})
          },history.filter(h=>h.id!==info.id),workspace.tasks),
          baselines:baselines?.filter(id=>id!==info.id)
        }))
      }).catch(notify)
    })
  }
  function shareRun(source: Run | string) {
    show({type:'share',source})
  }
  function exportFile(id: string, format: 'csv'|'json') {
    async function write() {
      show({type:'export',format})
      try { toastMessage(await api.exportRun(id,format) ? 'Report exported' : 'Report export canceled') }
      catch (error) { notify(error) }
      finally { close() }
    }
    if (format === 'json') confirm('Export full report?', 'The JSON contains the saved task, command arguments, environment overrides, output previews and diagnostics. Review it before sharing.', 'Choose location',write,false)
    else write()
  }
  function cancelExport() { void api.cancelTransfer().catch(notify) }
  async function importTask() {
    try {
      const config = await api.importTask()
      if (config) {
        await api.saveDraft(null)
        const exists = workspace.tasks.some(t => t.name === config.name)
        const copy=copyTask(config,exists ? copyName(config.name,workspace.tasks) : config.name)
        show({type:'import',task:preservePlan(copy,workspace.prefs.defaults)})
      }
    } catch (e) { close(); notify(e) }
  }
  function launch(t: Task, label = '') {
    const count=selected(t).length
    if (busy || !count || executionLimitError(count*(t.options.iterations+t.options.warmups))) return
    setStarting(true)
    void api.start(t,label.trim()).then(()=>{
      if (overlay) close()
      if (isReport) {
        const tasks = workspace.tasks.some(item => item.id === t.id) ? workspace.tasks :
          [...workspace.tasks,preservePlan(t,workspace.prefs.defaults)]
        save({...workspace,tasks,current:t.id})
        patchView({page:'task',target:undefined})
      }
    },error=>{
      if (overlay?.type==='label' || overlay?.type==='plan' || overlay?.type==='rerun') show({...overlay,error:describeError(error)})
      else notify(error)
    }).finally(() => setStarting(false))
  }
  function runTask() {
    if (!visibleTask || busy) return
    if (isReport) show({type:'rerun',task:run?.previews ? visibleTask : {...visibleTask,preview:false}})
    else launch(visibleTask)
  }
  function stopRun() {
    if (!live || stopping) return
    setStopping(true)
    void api.stop().catch(error=>{
      if (runId.current===live.id) {
        setStopping(false)
        notify(error)
      }
    })
  }
  function patchProcesses(processes: ProcessSpec[]) {
    if (task) storeTask({...task,processes})
  }
  const addProcessError = task && processLimitError(task.processes.length + 1)
  function createBatch(parent?:ProcessSpec) {
    if (!task || here || starting || isReport) return
    if (addProcessError) return toastMessage(addProcessError,true)
    const variant=parent && {processId:parent.id,argument:Math.max(0,parent.args.length-1)}
    show({type:'batch',taskId:task.id,source:'',choices:[],editing:true,variant})
  }
  const processActions: ProcessActions = {
    paste:()=>createBatch(),
    variants:createBatch,
    edit(p) {
      if (!task || here) return
      if (!p && addProcessError) return toastMessage(addProcessError,true)
      show({type:'process',spec:p || {...newProcess(task.processes.length),color:nextColor(task)},fresh:!p})
    },
    duplicate(p) {
      if (addProcessError) return toastMessage(addProcessError,true)
      show({type:'process',fresh:true,spec:{...structuredClone(p),id:crypto.randomUUID(),name:copyName(p.name,task.processes),color:nextColor(task)}})
    },
    remove(p) {
      confirm('Delete process?',`Remove “${p.name}” from this task? Previous measurements will stay in history.`,'Delete process',
        () => patchProcesses(task.processes.filter(item => item.id !== p.id)))
    },
    select(ids) {
      if (task.processes.every(p=>ids.has(p.id)===p.selected)) return
      patchProcesses(task.processes.map(p => ids.has(p.id)===p.selected ? p : {...p,selected:!p.selected}))
    },
    inspect(spec,sample,metric) { show({type:'inspect',spec,sample,metric}) },
    move(id,by,select) {
      const processes = task.processes.slice()
      const current = processes.findIndex(p => p.id === id)
      const [p] = processes.splice(current,1)
      processes.splice(current + by,0,select ? {...p,selected:true} : p)
      patchProcesses(processes)
    }
  }

  const shortcutKey = useEffectEvent((e:KeyboardEvent)=>{
    if (overlay || askUpdates || document.querySelector('.menu,.chart-overlay,[role="dialog"]') || e.repeat || e.isComposing || e.defaultPrevented) return
    if (e.key==='F1' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      nav.show('help')
      return
    }
    const shortcut = shortcutFromKey(e)
    const action = shortcutIds.find(id => workspace.prefs.shortcuts[id]===shortcut)
    if (!action || ((action==='undo' || action==='redo' || action==='run') && e.target instanceof HTMLElement &&
      e.target.closest('input,textarea,select,[contenteditable]'))) return
    const actions: Record<Action,()=>void> = {
      create:nav.create, search:()=>nav.show('search'), sidebar:()=>patchView({collapsed:!collapsed}),
      history:()=>go('history'),settings:()=>nav.show('preferences'),
      run:()=>{ if (page === 'task' || page === 'report') runTask() },
      undo:()=>{ if (!busy) travel(true) },redo:()=>{ if (!busy) travel(false) }
    }
    e.preventDefault()
    actions[action]()
  })
  useEffect(() => {
    const key=(e:KeyboardEvent)=>shortcutKey(e)
    document.addEventListener('keydown',key)
    return () => document.removeEventListener('keydown',key)
  },[])
  const inspection = overlay?.type === 'inspect' ? overlay.run ?? run : undefined
  const editing = overlay?.type === 'inspect' && !overlay.run && !isReport && !here ? task?.processes.find(p => p.id === overlay.spec.id) : undefined
  const opening = !run && id && (page==='task' || isReport) ? <div className="panel opening-report">
    <div className="empty">{record.error || 'Opening report…'}</div>
    {record.retry && <Button onClick={()=>{
      if (toast?.error && toast.text===record.error) setToast(null)
      document.querySelector<HTMLButtonElement>(isReport ? '.report-back' : '.more-task')?.focus()
      record.retry?.()
    }}>Retry opening report</Button>}
  </div> : null
  return <Shell {...{workspace,task,pinned,live,pause,page,nav,collapsed,updates}} compact={appearance?.compact ?? workspace.prefs.compact} setCollapsed={collapsed=>patchView({collapsed})} platform={session.platform} machine={session.machine}
      recent={view.recent} taskSort={view.taskSort} sortTasks={taskSort=>patchView({taskSort})} pinTask={pinTask}
      dismissedUpdate={view.dismissedUpdate} dismissUpdate={dismissedUpdate=>patchView({dismissedUpdate})}
      undo={!busy && previous.current.length ? ()=>travel(true) : undefined} redo={!busy && future.current.length ? ()=>travel(false) : undefined}
      maximizedAtStart={session.maximized}>
    {askUpdates && <UpdateConsent state={updates} choose={async autoCheck=>{
      const next={...workspace,prefs:{...workspace.prefs,updateChoice:true,autoCheck,autoDownload:false}}
      await api.save(next)
      setWorkspace(next)
    }}/>}
    {saveError && <div className="run-notice failed" role="alert"><CircleAlert size={16}/><div>{saveError}</div>
      <Button onClick={()=>save(workspace)}>Retry saving</Button></div>}
    {page === 'history' ? <HistoryView history={history} view={view} patchView={patchView} baselines={baselines} toggleBaseline={toggleBaseline} actions={{
      open:id=>go('report',id),remove:removeRun,exportFile,shareRun,
      compare:(id,baseline)=>go('compare',id,baseline)
    }}/> : page === 'compare' ? <CompareView history={history} initial={target} pair={view.comparison} patchView={patchView} reportFor={reportFor}
      baselines={baselines} toggleBaseline={toggleBaseline}
      share={comparison=>show({type:'share-comparison',comparison})}
      inspect={(run,spec,metric,sample)=>show({type:'inspect',run,spec,metric,sample})} open={id=>go('report',id)} goHistory={()=>go('history')}/> :
      visibleTask ? <Board key={isReport ? run?.id : undefined} task={visibleTask} run={run} opening={opening} revealProcess={revealProcess} history={isReport ? history.filter(h => h.taskId === visibleTask.id) : currentHistory}
        runShortcut={displayShortcut(workspace.prefs.shortcuts.run,session.platform === 'darwin')}
        active={active} pause={here ? pause : null} paths={session.bundledPaths}
        chart={view.chart} setChart={chart=>patchView({chart})} report={isReport} locked={here || starting} busy={busy} processes={processActions} native={session.machine.native}
        windows={isReport && run ? run.machine.platform.startsWith('Windows') : session.platform === 'win32'}
        actions={{
          edit:() => show({type:'task',task:visibleTask,fresh:false}),
          remove:() => isReport && run ? removeRun(run) : removeTask(visibleTask),
          duplicate:() => duplicateTask(visibleTask),pin:()=>pinTask(visibleTask.id),pinned:pinned.includes(visibleTask.id),
          exportTask:() => confirm('Export task?', 'The JSON includes command arguments, inputs, checks and environment overrides. Review it for sensitive values before sharing.', 'Choose location', () => {
            void api.exportTask(visibleTask).then(ok => { if (ok) toastMessage('Task exported') }).catch(notify)
          },false),
          history:()=>go('history',visibleTask.id),report:id=>go('report',id),compare:id=>go('compare',id),
          baseline:baselines.get(visibleTask.id),toggleBaseline,
          exportFile,shareRun,run:runTask,stop:stopping ? undefined : stopRun,label:()=>show({type:'label'}),review:changesFrom=>show({type:'plan',changesFrom}),
          trial:()=>show({type:'trial'}),
          setPaused:value=>{ if (here && !stopping) void api.setPaused(live.id,value).catch(notify) }
        }}/> : isReport ? opening :
      <div className="panel empty no-workspace"><Logo/><h2>Create a benchmark task</h2><p>Group implementations of the same task to compare their performance.</p>
        <Button icon={Plus} look="primary" onClick={nav.create}>New task</Button></div>}
    <Suspense fallback={<div className="overlay" role="status" aria-label="Opening dialog"/>}>
      {sharing && <ShareRun run={typeof sharing === 'string' ? run : sharing} error={record.error} close={close}/>}
      {overlay?.type==='share-comparison' && <ShareRun comparison={overlay.comparison} close={close}/>}
      {overlay?.type==='batch' && task && <BatchProcesses task={task} initial={overlay} recovered={overlay.recovered} windows={session.platform==='win32'} close={close}
        save={items=>{
          storeTask({...task,processes:[...task.processes,...items]})
          setRevealProcess(items[0].id)
        }}/>}
      {overlay?.type === 'task' && <TaskEditor defaults={workspace.prefs.defaults} initial={overlay.task} recovered={overlay.recovered} startTemplates={overlay.templates}
        paths={session.bundledPaths} windows={session.platform==='win32'} savedTasks={workspace.tasks}
        prepareTemplate={source=>copyTask(source,workspace.tasks.some(t=>t.name===source.name) ? copyName(source.name,workspace.tasks) : source.name)}
        importTask={overlay.fresh && !overlay.task.processes.length ? importTask : undefined} fresh={overlay.fresh} close={close} save={next => storeTask(next,overlay.fresh)}/>}
      {overlay?.type === 'process' && <ProcessEditor task={task} initial={overlay.spec} fresh={overlay.fresh} close={close} recovered={overlay.recovered}
        windows={session.platform==='win32'} paths={session.bundledPaths} initialCodes={overlay.codes} initialInput={overlay.taskInput} initialVariables={overlay.taskVariables}
        save={(spec,input,variables) => storeTask({...task,input,variables,processes:overlay.fresh ? [...task.processes,spec] : task.processes.map(p=>p.id===spec.id?spec:p)})}/>}
      {overlay?.type === 'inspect' && inspection && <Inspector run={inspection} spec={overlay.spec} initial={overlay.sample} initialMetric={overlay.metric} close={close} notify={notify}
        trial={!busy && inspection.state!=='running' ? {windows:session.platform==='win32',paths:session.bundledPaths,previews:workspace.prefs.savePreviews} : undefined}
        edit={editing ? ()=>processActions.edit(editing) : undefined}/>}
      {overlay?.type==='trial' && task && <RunOnce task={task} windows={session.platform==='win32'} paths={session.bundledPaths}
        disabled={busy || !selected(task).length} review={{close,previews:task.preview ?? workspace.prefs.savePreviews}} edit={processActions.edit}/>}
      {(overlay?.type === 'preferences' || overlay?.type === 'updates') && <Settings prefs={workspace.prefs} tasks={workspace.tasks} history={history} close={close} machine={session.machine}
        initialTab={overlay.type==='updates'?'updates':overlay.settingsTab ?? 'general'}
        pendingSave={saving ? 'saving' : saveError ? 'failed' : undefined}
        busy={busy} mac={session.platform==='darwin'} updates={updates} updated={toastMessage} previewAppearance={previewAppearance}
        imported={info=>{dispatch({type:'import',info});go('report',info.id)}}
        save={async prefs => {
          const next=applyPreferences(workspace,prefs)
          await api.save(next)
          setWorkspace(next)
          setSaveError('')
        }}/>}
      {overlay?.type === 'help' && <Help close={close} prefs={workspace.prefs} mac={session.platform === 'darwin'}
        customize={()=>show({type:'preferences',settingsTab:'keys'})} resume={!!feedback} support={()=>show({type:'support'})}/>}
      {overlay?.type === 'support' && <Feedback initial={feedback} close={text=>{keepFeedback(text);close()}} build={updates.running} platform={session.platform}/>}
      {overlay?.type === 'search' && <SearchTasks tasks={searchTasks} history={history} recent={view.recent} nav={nav}
        templates={()=>createTask(true)} settings={settingsTab=>show({type:'preferences',settingsTab})}
        review={page==='task' && task && !here && !starting ? ()=>show({type:'plan'}) : undefined}
        trial={page==='task' && task && !busy && selected(task).length ? ()=>show({type:'trial'}) : undefined}
        add={page==='task' && task && !here && !starting && !addProcessError ? processActions : undefined}
        configure={task && live?.taskId!==task.id && !starting ? {name:task.name,open:()=>show({type:'task',task,fresh:false})} : undefined}
        close={close} choose={(id,process) => { setRevealProcess(process); go('task',id) }}/>}
      {overlay?.type==='export' && <Modal title="Export report" width={420} close={cancelExport}
        footer={<Button onClick={cancelExport}>Cancel transfer</Button>}>
        <div className="modal-body prose" role="status">Exporting the {overlay.format.toUpperCase()} report…</div>
      </Modal>}
      {overlay?.type === 'confirm' && <Modal title={overlay.title} width={470} close={close}
        footer={<DialogActions close={close} confirm={() => { close(); overlay.action() }} title={overlay.accept} danger={overlay.danger}/>}>
        <div className="modal-body prose">{overlay.message}</div></Modal>}
      {(overlay?.type === 'import' || overlay?.type === 'rerun') && <CommandReview task={overlay.task}
        mode={overlay.type === 'import' ? 'import' : workspace.tasks.some(t=>t.id===overlay.task.id) ? 'rerun' : 'restore'}
        windows={session.platform==='win32'} paths={session.bundledPaths} close={closeRunReview}
        starting={starting} error={overlay.error}
        confirm={()=>overlay.type === 'import' ? storeTask(overlay.task,true) : launch(overlay.task)}/>}
      {overlay?.type==='plan' && task && <CommandReview task={task} mode="plan" paths={session.bundledPaths}
        machine={session.machine} latest={run} baseline={baselines.get(task.id)?.id} changesFrom={overlay.changesFrom}
        windows={session.platform==='win32'} previews={task.preview ?? workspace.prefs.savePreviews}
        starting={busy} error={overlay.error} close={closeRunReview} configure={()=>show({type:'task',task,fresh:false})}
        confirm={()=>launch(task,runLabel.current?.value)} labelRef={runLabel} history={currentHistory}/>}
      {overlay?.type === 'label' && <Modal title="Run with label" width={470} close={closeRunReview}
        footer={<DialogActions title="Run benchmark" close={closeRunReview} error={overlay.error} disabled={starting} confirm={()=>launch(task,runLabel.current?.value)}/>}>
        <div className="modal-body"><Field title="Run label"><RunLabel field={runLabel} history={currentHistory}
          disabled={starting} submit={label=>launch(task,label)}/></Field></div></Modal>}
    </Suspense>
    {toast && <div className={`toast ${toast.error ? 'error' : ''}`} role="status">
      {toast.error ? <CircleAlert size={17}/> : <CircleCheck size={17}/>}<span>{toast.text}</span>
      {toast.reportId && last?.id===toast.reportId && run?.id!==last.id &&
        <Button size="sm" onClick={()=>{ setToast(null); go('report',last.id) }}>Open report</Button>}
      <IconButton icon={X} size={15} label="Dismiss message" onClick={()=>setToast(null)}/></div>}
  </Shell>
}

export function App() {
  const [session, set] = useState<Session>()
  const [failure, fail] = useState('')
  useEffect(() => {
    if (!api) { fail('Open Benchline in Electron to use the local benchmark runner.'); return }
    void api.load().then(set).catch(e => fail(describeError(e)))
  },[])
  if (session) return <Main session={session}/>
  return <div className="splash"><Logo/>{failure ? <><h2>Could not open workspace</h2><p>{failure}</p><Button onClick={()=>location.reload()}>Retry</Button></> : 'Benchline'}</div>
}
