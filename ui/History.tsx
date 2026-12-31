import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowDownUp, ArrowLeftRight, ArrowUp, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Download, Ellipsis, FileJson, FileText, FolderClock, History, Pin, PinOff, RotateCw, Search, Table, Trash2, X } from 'lucide-react'
import { historyQueryLimit, historySorts, historyTaskFilter, type View } from '../shared/preferences'
import { describeError, type ProcessSpec, type Run, type RunInfo, type RunSetup, type Sample } from '../shared/model'
import { catalog, metrics, statistics, type Descriptor, type Metric, type Statistic } from '../shared/stats'
import { prepareComparison, type ComparisonSummary } from '../shared/runMarkdown'
import { comparisonResults, comparisonRows, type ComparisonFilter, type ComparisonSort } from '../shared/comparison'
import { comparableTask, comparisonPair, configurationChanges, matchesHistoryStatus, previousRuns, runsOnDay, sortHistory } from '../shared/history'
import { api, Button, Checkbox, dateTime, Disclosure, Dot, elapsed, fmt, IconButton, label, Menu, Select, Status } from './kit'
import { MetricMenu, metricLabel } from './Chart'
import { same } from '../shared/taskChanges'
import { SavedOutputs } from './SavedOutputs'
import './history.css'

type ReportState = {record?: Run; error?: string; retry?: () => void}

// Keep small snapshots during sidebar navigation. Leaving the task view
// releases them. An open comparison retains its partner on a report visit.
export function useRecords({page,comparison,reportFrom,target}: View, current?: string) {
  const [reports, setReports] = useState<(ReportState & {id:string; page:View['page']})[]>([])
  const returning = page==='report' && reportFrom?.page==='compare' &&
    (target===comparison?.a || target===comparison?.b)
  const [a,b] = comparison && (page==='compare' || returning)
    ? [comparison.a,comparison.b].sort() : [current]
  useEffect(() => {
    // Compare selects its initial pair on mount.
    if (page==='compare' && !a && !target) return
    let active = true
    const keep = reports.filter(r => r.record && (r.id===a || r.id===b))
    if (page==='task' && current) keep.push(...reports.filter(r=>
      r.page==='task' && r.id!==current && r.record && r.record.samples.length<=256 &&
      r.record.task.input.value.length<=65536).slice(-3))
    if (keep.length!==reports.length) setReports(keep)
    for (const id of page==='compare' ? [a,b] : [current]) {
      if (!id || keep.some(r=>r.id===id)) continue
      const add = (result: ReportState) => { if (active) setReports(list => [...list, {id,page,...result}]) }
      const read = async () => {
        try {
          const rows:Sample[]=[]
          function append(batch:string | Sample[]) {
            if (!active) return
            const items:Sample[]=typeof batch==='string' ? JSON.parse(batch) : batch
            for (const sample of items) rows.push(sample)
          }
          const {samples,...run} = await api.getRun(id,'compact',append)
          if (!active) return
          append(samples)
          if (rows.length!==run.completed) throw Error('The report did not finish loading. Try opening it again.')
          add({record:{...run,samples:rows}})
        } catch (e) {
          // Retry this report alone. Its partner may still be loading.
          let retried = false
          add({error:describeError(e),retry:() => {
            if (!active || retried) return
            retried = true
            setReports(list => list.filter(r => r.id !== id))
            void read()
          }})
        }
      }
      void read()
    }
    return () => { active=false }
  }, [page,a,b,current,target])
  // Successful reads are reusable. A retry on another page starts without the old error.
  return (id?: string): ReportState => reports.find(r => r.id===id && (r.record || r.page===page)) ?? {}
}
function taskNames(history: RunInfo[], forFilter=false) {
  const names: Record<string,string> = Object.create(null)
  for (const h of history) names[forFilter ? historyTaskFilter(h.taskId) : h.taskId] ??= h.name
  return names
}
function comparableTasks(history: RunInfo[]) {
  const seen = new Set<string>(), pairs = new Set<string>()
  for (const {taskId} of history) {
    if (seen.has(taskId)) pairs.add(taskId)
    seen.add(taskId)
  }
  return pairs
}
export const nameOf = (r: RunInfo) => r.example ? 'Example run' : (r.label ? r.label + ' · ' : '') + dateTime(r.startedAt,true)
type BaselineProps = {
  baselines: ReadonlyMap<string,RunInfo>
  toggleBaseline: (run: RunInfo) => void
}
export function baselineItem(run: RunInfo, saved: RunInfo | undefined, toggle: BaselineProps['toggleBaseline']) {
  const current = saved?.id===run.id
  return {name:current ? 'Clear saved baseline' : saved ? 'Replace saved baseline' : 'Save as baseline',
    icon:current ? PinOff : Pin, note:saved && !current ? 'Current · ' + nameOf(saved) : undefined, action:()=>toggle(run)}
}
function localDay(date: Date) {
  return [String(date.getFullYear()).padStart(4,'0'),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
}
export function runOptions(runs: RunInfo[]) {
  const names = runs.map(nameOf)
  const seen = new Set<string>(), repeated = new Set<string>()
  for (const name of names) {
    if (seen.has(name)) repeated.add(name)
    seen.add(name)
  }
  // Number from the oldest so a newly finished run won't renumber the visible pair.
  return Object.fromEntries(runs.map((r,i) => [r.id,repeated.has(names[i])
    ? '#' + (runs.length-i) + ' · ' + new Date(r.startedAt).getFullYear() + ' · ' + names[i] : names[i]]))
}
export function ExportMenu({ id, onExport, onShare }: { id: string; onExport: (id: string, format: 'json'|'csv') => void; onShare: () => void }) {
  return <Menu label="Export run" className="button outline" trigger={<><Download size={16}/>Export</>}
    items={[{ name:'Markdown · Summary', icon:FileText, action:onShare },
      { name:'CSV · All samples', icon:Table, action:() => onExport(id,'csv') },
      { name:'JSON · Full report', icon:FileJson, action:() => onExport(id,'json') }]}/>
}
type HistoryActions = {
  open: (id: string) => void
  compare: (id?: string, baseline?: string) => void
  remove: (run: RunInfo) => void
  shareRun: (id: string) => void
  exportFile: (id: string, format: 'json'|'csv') => void
}
const pageSize = 20
function usePageSearch() {
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => {
    function find(e:KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return
      if (document.querySelector('.menu,[role="dialog"]') || (e.target !== search.current && e.target instanceof HTMLElement &&
          e.target.closest('input,textarea,select,[contenteditable]'))) return
      e.preventDefault()
      search.current?.focus()
      search.current?.select()
    }
    // Give the user's configured workspace shortcuts first refusal.
    window.addEventListener('keydown',find)
    return () => window.removeEventListener('keydown',find)
  },[])
  return search
}
export function HistoryView({ history, actions, view, patchView, baselines, toggleBaseline }: BaselineProps & {
  history: RunInfo[]; actions: HistoryActions
  view:View; patchView:(v:Partial<View>)=>void
}) {
  const {filter,historyQuery:query,historyStatus:state,historyAnchor:anchor,historyDay:day} = view
  const search = usePageSearch()
  const table = useRef<HTMLTableElement>(null)
  const pendingRow = useRef<number>(undefined)
  const [dateOpen,setDateOpen] = useState(!!day)
  const {comparable,previous,tasks,examples} = useMemo(() => ({
    comparable:comparableTasks(history), previous:previousRuns(history),
    tasks:{all:'All tasks',...taskNames(history,true)}, examples:history.filter(h => h.example).length
  }), [history])
  const selection = view.historySelection ?? []
  const select = (historySelection:string[]) => patchView({historySelection})
  const pair = selection.map(id => history.find(r => r.id === id)).filter(r => r !== undefined)
  const [a, b] = pair
  const toggle = (run: RunInfo, checked: boolean) => {
    const ids = pair.map(r => r.id)
    select(checked ? [...ids, run.id] : ids.filter(id => id !== run.id))
  }
  const term = query.trim().toLowerCase()
  const searching = !!term
  const otherFilters = searching || filter !== 'all' || state !== 'all'
  const filtered = otherFilters || !!day
  const ordered = useMemo(() => sortHistory(runsOnDay(history,day),view.historySort),[history,day,view.historySort])
  // Reuse search text across sorts and repeated searches. Format dates only
  // for candidates whose task name and label did not already match.
  const index = useMemo(()=>new WeakMap<RunInfo,{names:string; all?:string}>(),[])
  const results = useMemo(() => {
    if (!otherFilters) return ordered
    const words = term.split(/\s+/)
    return ordered.filter(r => {
      if (filter!=='all' && historyTaskFilter(r.taskId)!==filter || !matchesHistoryStatus(r,state,baselines)) return false
      if (!term) return true
      let entry=index.get(r)
      if (!entry) index.set(r,entry={names:[r.name,r.label].join(' ').toLowerCase()})
      const {names}=entry
      if (names.includes(term) || (words.length>1 && words.every(word=>names.includes(word)))) return true
      entry.all ??= names+' '+dateTime(r.startedAt,true).toLowerCase()
      return entry.all.includes(term)
    })
  }, [ordered,otherFilters,filter,state,index,term,baselines])
  const compareTarget = a ? b : results.find(r => comparable.has(r.taskId))
  // Restore by run, then keep the current page even if that run is deleted.
  const [page, setPage] = useState(() => Math.floor(Math.max(0,results.findIndex(r => r.id === anchor)) / pageSize))
  const pages = Math.ceil(results.length / pageSize)
  const current = Math.max(0,Math.min(page,pages - 1))
  if (page!==current) setPage(current)
  const start = current * pageSize
  const end = Math.min(start + pageSize,results.length)
  function refine(patch:Partial<View>) {
    setPage(0)
    patchView({...patch,historyAnchor:undefined})
  }
  function showRuns(filter:string) {
    setDateOpen(false)
    refine({filter,historyStatus:'all',historyQuery:'',historyDay:undefined})
    search.current?.focus()
  }
  function showDay(historyDay?:string) {
    setDateOpen(!!historyDay)
    refine({historyDay})
    search.current?.focus()
  }
  function comparisonItems(run: RunInfo) {
    const saved = baselines.get(run.taskId)
    const baseline = previous.get(run.id)
    const custom = saved && saved.id!==run.id
    return [
      ...(custom ? [{name:'Compare with saved baseline',icon:ArrowLeftRight,
        note:'A · ' + nameOf(saved),action:()=>actions.compare(run.id,saved.id)}] : []),
      ...(!custom || baseline && saved.id!==baseline.id ? [{name:baseline ? 'Compare with previous' : 'Compare runs',icon:ArrowLeftRight,
        note:baseline && 'A · ' + nameOf(baseline),action:()=>actions.compare(run.id,baseline?.id)}] : []),
      baselineItem(run,saved,r=>{
        if (state==='baselines') search.current?.focus()
        toggleBaseline(r)
      })
    ]
  }
  function dateItem(run: RunInfo) {
    const date = localDay(new Date(run.startedAt))
    return {name:'Show runs on ' + date,icon:CalendarDays,action:()=>showDay(date)}
  }
  function turn(next:number) {
    setPage(next)
    patchView({historyAnchor:results[next * pageSize].id})
    if (pendingRow.current === undefined) {
      document.querySelector<HTMLSelectElement>('[aria-label="History page"]')?.focus()
      document.querySelector('main')?.scrollTo(0,0)
    }
  }
  function focusRun(index:number) {
    if (index < 0) return search.current?.focus()
    if (index >= results.length) return
    const next = Math.floor(index/pageSize)
    if (next === current) table.current?.querySelectorAll<HTMLButtonElement>('.history-name')[index-start]?.focus()
    else {
      pendingRow.current = index
      turn(next)
    }
  }
  useLayoutEffect(() => {
    const index = pendingRow.current
    pendingRow.current = undefined
    if (index !== undefined) focusRun(index)
  },[current])
  return <>
    <header className="page-head"><div><h1>Run history</h1><p>
      <span aria-live="polite">{filtered ? label(results.length,'matching run') : label(history.length - examples,'saved run') + ' · ' + label(examples,'example')}</span>
      {filtered ? <> · <button type="button" className="history-action" onClick={() => showRuns('all')}>Clear filters</button></> :
        comparable.size > 0 && !a && ' · Select two runs of the same task to compare.'}</p></div>
      <Button icon={ArrowLeftRight} look={b ? 'primary' : 'outline'} disabled={!compareTarget}
        onClick={() => actions.compare(compareTarget?.id,a?.id)}>{a ? 'Compare selected' : 'Compare runs'}</Button></header>
    <section className="panel history-panel">
      <div className={pages > 1 ? 'filters paged' : 'filters'}>
        <div className="history-search"><div className="search-field"><Search size={16}/><input ref={search} aria-label="Search history" placeholder="Search runs…" value={query} maxLength={historyQueryLimit}
          aria-keyshortcuts="Control+F Meta+F" title="Find a task or label. Enter opens the first visible report. Down arrow focuses its row."
          onChange={e => refine({historyQuery:e.target.value})} onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
            if (query && e.key === 'Escape') refine({historyQuery:''})
            if (results[start] && (e.key === 'Enter' || e.key === 'ArrowDown')) {
              e.preventDefault()
              if (e.key === 'Enter') actions.open(results[start].id)
              else focusRun(start)
            }
          }}/>
          {query && <IconButton icon={X} size={15} label="Clear search" onClick={() => {refine({historyQuery:''}); search.current?.focus()}}/>}</div>
          <IconButton label={day ? 'Clear date filter' : 'Filter by date'} icon={CalendarDays} aria-expanded={dateOpen}
            onClick={() => day ? showDay() : setDateOpen(!dateOpen)}/></div>
        <Select label="Filter by task" value={filter} set={filter => refine({filter})} options={tasks}/>
        <Select label="Filter by status" value={state} set={historyStatus => refine({historyStatus})} options={{all:'All statuses',passed:'Passed',failed:'With errors',stopped:'Stopped',interrupted:'Interrupted',baselines:'Baselines',examples:'Examples'}}/>
        <Select label="Sort runs" value={view.historySort ?? 'newest'} set={historySort => refine({historySort})} options={historySorts}/>
        {pages > 1 && <Select label="History page" value={String(current)} set={n => turn(Number(n))}
          options={Object.fromEntries(Array.from({length:pages},(_,i) => [i,`Page ${i+1}/${pages}`]))}/>}
      </div>
      {dateOpen && <div className="history-date">
        <label>Started on <input type="date" aria-label="Run date" autoFocus={!day} value={day ?? ''} min="0001-01-01" max="9999-12-31"
          onChange={e => refine({historyDay:e.target.validity.valid && e.target.value || undefined})}/></label>
        <button type="button" className="history-action" onClick={() => showDay(localDay(new Date()))}>Today</button>
        <button type="button" className="history-action" onClick={() => {
          const yesterday = new Date()
          yesterday.setDate(yesterday.getDate()-1)
          showDay(localDay(yesterday))
        }}>Yesterday</button>
        <IconButton icon={X} label="Close date filter" size={15} onClick={() => showDay()}/>
      </div>}
      {a && <div className="history-selection">
        <b className="ellipsis" title={a.name}>{a.name}</b>
        <span className="letter">A</span><span className="ellipsis" title={nameOf(a)}>{nameOf(a)}</span>
        <span className="letter">B</span>
        {b ? <span className="ellipsis" title={nameOf(b)}>{nameOf(b)}</span> :
          filter !== historyTaskFilter(a.taskId) || searching || state !== 'all' || day ?
            <button type="button" className="history-action" onClick={() => showRuns(historyTaskFilter(a.taskId))}>Show task runs</button> :
            <span className="muted">Select another run</span>}
        <Button size="sm" look="quiet" icon={X} onClick={() => select([])}>Clear selection</Button>
      </div>}
      {results.length > 0 ? <table ref={table} className="history-table"><thead><tr>
        <th aria-label="Select for comparison"/><th>Task</th><th>Started</th><th>Processes</th><th>Iterations</th><th>Duration</th><th>Status</th><th/>
      </tr></thead><tbody>
        {results.slice(start,end).map((r,i) => <tr key={r.id} className={pair.includes(r) ? 'chosen-run' : ''} onClick={() => actions.open(r.id)}>
          <td onClick={event => event.stopPropagation()} title={!comparable.has(r.taskId) ? 'A second run of this task is needed' : undefined}>
            <Checkbox label={'Compare ' + r.name + ' · ' + nameOf(r)} value={pair.includes(r)}
              disabled={!comparable.has(r.taskId) || !!a && (r.taskId !== a.taskId || (!!b && !pair.includes(r)))} onChange={checked => toggle(r,checked)}/>
          </td>
          <td><button type="button" className="history-name" data-run={r.id} aria-description={baselines.get(r.taskId)===r ? 'Saved baseline' : undefined}
            title={r.label ? r.name + ' · ' + r.label : r.name} onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
            if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return
            e.preventDefault()
            focusRun(e.key === 'Home' ? 0 : e.key === 'End' ? results.length-1 : start+i+(e.key === 'ArrowUp' ? -1 : 1))
          }}>
          <span className="ellipsis">{baselines.get(r.taskId)===r && <Pin aria-hidden size={13}/>}{r.name}</span>{r.label && <small className="ellipsis">{r.label}</small>}</button>
          {view.historySort === 'iterations' ? <span className="history-iteration-count">{label(r.iterations,'iteration')}</span> :
            <span className="history-process-count">{label(r.processes,'process','processes')}</span>}</td>
          <td title={new Date(r.startedAt).toLocaleString()}>{dateTime(r.startedAt,true)}</td><td>{r.processes}</td><td>{r.iterations}</td>
          <td>{r.endedAt === null ? '—' : elapsed(r.endedAt - r.startedAt)}</td><td><Status run={r}/></td>
          <td><Menu className="icon-button" label={'Options for ' + nameOf(r)} trigger={<Ellipsis size={17}/>} items={[
            {name:'Open report',icon:History,action:()=>actions.open(r.id)},
            ...comparisonItems(r),
            dateItem(r),
            {name:'Share Markdown summary',icon:FileText,action:()=>actions.shareRun(r.id)},
            {name:'Export CSV',icon:Table,action:()=>actions.exportFile(r.id,'csv')},
            {name:'Export JSON',icon:FileJson,action:()=>actions.exportFile(r.id,'json')},
            {name:'Delete run',icon:Trash2,danger:true,divider:true,action:()=>actions.remove(r)}
          ]}/></td></tr>)}
      </tbody></table> : <div className="empty"><FolderClock size={32}/><h3>{history.length ? 'No matching runs' : 'No saved runs'}</h3>
        <p>{state==='baselines' && !baselines.size ? 'Choose “Save as baseline” in a run’s options to find it here.' :
          history.length ? 'Try another date, task, status or search term.' : 'Completed and stopped benchmarks will appear here.'}</p></div>}
      {pages > 1 && <div className="row input-footer">
        <span aria-live="polite">{start + 1}–{end} of {label(results.length,'run')}</span><span className="grow"/>
        <IconButton icon={ChevronLeft} label="Previous runs" disabled={!current} onClick={() => turn(current - 1)}/>
        <IconButton icon={ChevronRight} label="Next runs" disabled={end === results.length} onClick={() => turn(current + 1)}/>
      </div>}
    </section>
  </>
}
export function ConfigurationChanges({a,b,planning=false}:{a:RunSetup; b:RunSetup; planning?:boolean}) {
  const changes = useMemo(() => configurationChanges(a,b),[a,b])
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (!planning) body.current?.closest('details')?.scrollIntoView({block:'nearest'}) }, [planning])
  if (planning && !changes.length) return <p role="status">The saved setup matches this plan and machine.</p>
  return <div ref={body} className="comparison-details">
    <dl aria-label="Changes from A to B">{changes.map(([title,detail]) =>
      <div key={title}><dt>{title}</dt><dd>{detail}</dd></div>)}</dl>
    <p>Process numbers follow each list, including unselected processes.
      {planning ? ' Argument, path and environment values are hidden here.' : ' Open A or B to review the full configuration.'}</p>
  </div>
}
type InspectComparison = (run:Run, spec:ProcessSpec, metric:Metric, sample?:Sample) => void
type ShareComparison = (summary:ComparisonSummary) => void
const columns = [
  ['process','Process',''],['before','A',' · Baseline'],['after','B',' · Comparison'],['difference','Difference',''],['change','Change',' from A']
] as const
function Comparison({ a, b, metric, statistic, inspect, share }: {
  a: Run; b: Run; metric: Metric; statistic: Statistic; inspect?:InspectComparison; share:ShareComparison
}) {
  const data = useMemo(() => comparisonRows(a,b,metric,statistic), [a,b,metric,statistic])
  const { rows, left, right, differentUnits } = data
  const [filter,setFilter] = useState<ComparisonFilter>('All')
  const [query,setQuery] = useState('')
  const [threshold,setThreshold] = useState('')
  const valid = !threshold || /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(threshold)
  const minimum = valid ? Number(threshold.replace(',','.')) : 0
  const [sort,setSort] = useState<ComparisonSort>()
  const search = usePageSearch()
  const { visible, counts, groups, noPercent } = useMemo(() => comparisonResults(rows,metric,query,filter,sort,minimum),[rows,metric,query,filter,sort,minimum])
  if (!groups.includes(filter)) setFilter('All')
  function clear() {
    setQuery('')
    search.current?.focus()
  }
  const max = Math.max(...rows.map(r => Math.abs(r.change ?? 0)), 1e-12)
  const format = (v: number | undefined, descriptor: Descriptor | undefined) => v === undefined || !descriptor ? '—' : metricLabel(v,descriptor)
  const differentTask = useMemo(() => !same(comparableTask(a.task),comparableTask(b.task)),[a.task,b.task])
  const differentMachine = useMemo(() => !same(a.machine,b.machine),[a.machine,b.machine])
  const custom = !Object.hasOwn(metrics,metric)
  function shareVisible() {
    const summary = prepareComparison(data,visible,{minimum,filter,nameFilter:!!query.trim(),noPercent,exampleA:a.example,exampleB:b.example,
      differentTask:differentTask || a.previews!==b.previews,differentMachine})
    if (summary) share(summary)
  }
  return <div className="comparison">
    {(differentTask || differentMachine || a.previews !== b.previews) && <Disclosure className="comparison-changes" title={<>
      <span className="comparison-warning"><CircleAlert size={15}/>
        <span>{differentUnits ? 'The metric units differ. Performance changes are unavailable. ' : differentTask && 'The task configurations differ. '}
          {differentMachine && 'The recorded machine or app version differs.'}
          {!differentTask && !differentMachine && 'The output preview settings differ.'}</span>
      </span>
      <span>What changed? <ChevronDown size={15}/></span>
    </>}>{() => <ConfigurationChanges a={a} b={b}/>}</Disclosure>}
    <div className="comparison-filters">
      <div className="search-field"><Search size={15}/><input ref={search} aria-label="Search compared processes"
        placeholder="Find process…" aria-keyshortcuts="Control+F Meta+F" value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (query && e.key === 'Escape' && !e.nativeEvent.isComposing) clear() }}/>
        {query && <IconButton icon={X} size={15} label="Clear process search" onClick={clear}/>}
      </div>
      <label className="comparison-minimum" title="Minimum absolute percentage change from A, in either direction">
        Min. change <input aria-label="Minimum change (%)" inputMode="decimal" value={threshold} maxLength={16} placeholder="0"
          aria-invalid={!valid} onChange={e=>setThreshold(e.target.value)}
          onKeyDown={e=>{ if (e.key==='Escape' && !e.nativeEvent.isComposing) setThreshold('') }}/>%
      </label>
      <div className="comparison-actions">
        <div className="comparison-groups" role="group" aria-label="Filter changes from A to B">
          {groups.map(group => <button key={group} type="button" aria-pressed={filter === group} onClick={() => setFilter(group)}>
            {group} <span>{counts[group]}</span>
          </button>)}
        </div>
        <Button size="sm" icon={FileText} aria-haspopup="dialog" onClick={shareVisible}
          disabled={!valid || !visible.length || custom} title={custom ? 'Custom metrics stay private' : 'Preview visible rows as Markdown or TSV'}>
          Share comparison
        </Button>
      </div>
    </div>
    {(!valid || minimum>0 || custom) && <div className="comparison-none" role="status">
      {!valid ? 'Enter a percentage of 0 or more.' : minimum>0 && <>
        Absolute change of {minimum}% or more.{noPercent>0 && ' '+label(noPercent,'process','processes')+' hidden because no percentage is available.'}
      </>}
      {threshold && <button type="button" className="history-action" onClick={()=>setThreshold('')}>Clear minimum</button>}
      {custom && <span>Pick a built-in metric to share. Custom readings stay private.</span>}
    </div>}
    <table aria-label={'Performance change · ' + statistics[statistic]}>
      <thead><tr>
        {columns.map(([column,title,detail]) => {
          const active = sort?.column === column ? sort : undefined
          const Icon = !active ? ArrowDownUp : active.descending ? ArrowDown : ArrowUp
          const next = !active ? {column,descending:column !== 'process'} :
            active.descending === (column !== 'process') ? {column,descending:!active.descending} : undefined
          return <th key={column} scope="col" aria-sort={!active ? undefined : active.descending ? 'descending' : 'ascending'}>
            <button type="button" className={active ? 'sorted' : undefined} aria-label={title + detail}
              title={next ? 'Sort ' + (next.descending ? 'descending' : 'ascending') : 'Restore process order'}
              onClick={() => setSort(next)}>{title}<span>{detail}</span><Icon size={13} aria-hidden/></button>
          </th>
        })}
      </tr></thead>
      <tbody>{visible.map(({p,before,after,difference,change,reason}) => {
        const color = !change || (metric !== 'time' && metric !== 'throughput') ? ''
          : (metric === 'time' ? change < 0 : change > 0) ? 'good' : 'red'
        return <tr key={p.id} className="compare-row">
          <td><b><Dot color={p.color}/><span className="ellipsis" title={p.name}>{p.name}</span></b>
            {before && before.spec.name !== p.name &&
              <span className="comparison-former ellipsis" title={before.spec.name}>A · {before.spec.name}</span>}
          </td>
          {[before,after].map((side,i) => {
            const descriptor = i ? right : left
            const value = format(side?.reading,descriptor)
            const samples = side ? side.count + '/' + label(side.expected,'sample') : 'Not selected'
            const reading = <><span className="number">{value}</span><small>{samples}</small></>
            const title = 'Inspect ' + (i ? 'B' : 'A') + ' · ' + side?.spec.name
            return <td key={i}>{inspect && side?.hasSamples && descriptor ?
              <button type="button" className="comparison-reading" title={title} aria-label={title + ', ' + value + ', ' + samples}
                onClick={() => inspect(i ? b : a,side.spec,metric)}>{reading}</button> : reading}</td>
          })}
          <td className="number">{difference !== undefined && difference > 0 ? '+' : ''}{format(difference,left)}</td>
          <td><div className={'delta ' + color}>
            {change === undefined ? <span className="compare-reason">{reason}</span> : <span className="delta-axis" aria-hidden>
              <i style={{width:Math.abs(change) / max * 50 + '%', [change < 0 ? 'right' : 'left']:'50%'}}/>
            </span>}
            <span className="number">{change === undefined ? '—' : (change > 0 ? '+' : '') + fmt(change,change && Math.abs(change)<.1 ? 2 : 1) + '%'}</span>
          </div></td>
        </tr>
      })}</tbody>
    </table>
    {!visible.length && <div className="comparison-none" role="status">No matching processes.
      <button type="button" className="history-action" onClick={() => {setFilter('All'); setThreshold(''); clear()}}>Clear filters</button>
    </div>}
    <p className="note">{statistics[statistic]}s use successful measured samples.{' '}
      {statistic === 'p95' && metric === 'throughput' && 'Higher throughput means faster samples, so this percentile shows the fast end. '}
      B minus A requires complete, error-free data for the process in both runs.</p>
  </div>
}
export function CompareView({ history, initial, open, goHistory, pair, patchView, reportFor, inspect, baselines, toggleBaseline, share }: BaselineProps & {
  history: RunInfo[]; initial?: string; open: (id: string) => void; reportFor: (id: string) => ReportState; goHistory: () => void
  pair:View['comparison']; patchView:(v:Partial<View>)=>void; inspect?:InspectComparison; share:ShareComparison
}) {
  // The view holds the pair, or as its target the single run whose task is shown, so restarts and report returns restore the picker.
  const {comparable, names} = useMemo(() => ({comparable:comparableTasks(history), names:taskNames(history)}), [history])
  const [outputs,showOutputs] = useState(false)
  const seed = history.find(r => r.id === (pair?.b || initial)) || history.find(r => comparable.has(r.taskId)) || history[0]
  const candidates = useMemo(() => history.filter(h => h.taskId === seed?.taskId), [history,seed?.taskId])
  const options = useMemo(() => runOptions(candidates), [candidates])
  const saved = seed && baselines.get(seed.taskId)
  const {a,b} = pair ?? comparisonPair(candidates,seed?.id,saved?.id)
  const baseline = candidates.find(r=>r.id===a)
  const pin = baseline && baselineItem(baseline,saved,toggleBaseline)
  const choice = (pair?.metric ?? 'time') as Metric
  const statistic = pair?.statistic ?? 'mean'
  const choose = (a: string, b: string, change: {metric?: Metric; statistic?: Statistic} = {}) =>
    patchView({comparison:{a,b,metric:choice,statistic,...change}})
  useEffect(() => { if (!pair && a) choose(a,b) })
  const before = reportFor(a), after = reportFor(b)
  const choices = catalog([...(before.record?.task.measurements ?? []),...(after.record?.task.measurements ?? [])])
  const metric = Object.hasOwn(choices,choice) ? choice : 'time'
  function changeTask(id: string) {
    const {a,b} = comparisonPair(history.filter(r => r.taskId === id),undefined,baselines.get(id)?.id)
    patchView({target:b, comparison:a ? {a,b,metric:choice,statistic} : undefined})
  }
  return <>
    <header className="page-head"><div><h1>Compare runs</h1><p>Compare B against baseline A
      {before.record && after.record && <> · <button type="button" className="history-action" aria-haspopup="dialog"
        onClick={() => showOutputs(true)}>Compare outputs</button></>}</p></div>
      {history.length > 0 && <Select label="Comparison task" value={seed?.taskId ?? ''} set={changeTask} options={names}/>}</header>
    {outputs && before.record && after.record && <SavedOutputs a={before.record} b={after.record}
      nameA={options[a]} nameB={options[b]} close={() => showOutputs(false)} inspect={inspect}/>}
    {candidates.length < 2 ? <section className="panel empty compare-empty"><ArrowLeftRight size={32}/><h3>Two runs needed</h3>
      <p>Run {candidates[0]?.name || 'a task'} again or select another task with at least two saved runs.</p>
      <Button icon={candidates.length ? RotateCw : History} onClick={() => candidates.length ? open(candidates[0].id) : goHistory()}>{candidates.length ? 'Open existing run' : 'Run history'}</Button></section> :
      <>
        <div className="run-pair">
          {([['A',a,before],['B',b,after]] as const).map(([name,current,record]) =>
            <div className="panel" key={name}>
              <div className="run-kind"><span className="letter">{name}</span>{name === 'A' ? 'Baseline' : 'Comparison'}
                {name==='A' && pin && <>
                  <span className="grow"/>
                  {saved && saved.id!==a && <button type="button" className="history-action" title={'Use '+nameOf(saved)+' as A'}
                    onClick={()=>choose(saved.id,saved.id===b ? a : b)}>Use saved</button>}
                  <IconButton label={pin.name} icon={pin.icon} size={15} aria-pressed={saved?.id===a}
                    title={pin.note ? pin.name+' · '+pin.note : pin.name} onClick={pin.action}/>
                </>}</div>
              <div className="row">
              <Select label={'Run ' + name} value={current} options={options}
                set={v => name === 'A' ? choose(v,v === b ? a : b) : choose(v === a ? b : a,v)}/>
              <IconButton icon={ChevronRight} label={'Open run ' + name} onClick={() => open(current)}/>
            </div>
              {record.record && <div className="run-caption"><Status run={record.record}/><span>{label(record.record.iterations,'iteration')} · {label(record.record.processes,'process','processes')}</span>
                {record.record.endedAt !== null && <span>{elapsed(record.record.endedAt - record.record.startedAt)}</span>}</div>}
              {record.error && <div className="comparison-error">
                <div className="issue" role="alert">{record.error}</div>
                <Button size="sm" icon={RotateCw} onClick={e=>{
                  e.currentTarget.closest('.panel')?.querySelector('select')?.focus()
                  record.retry?.()
                }}>Retry opening run {name}</Button>
              </div>}
              {!record.record && !record.error && <div className="run-caption" role="status">Opening report…</div>}
            </div>)}
          <IconButton className="swap" icon={ArrowLeftRight} label="Swap runs" onClick={() => choose(b,a)}/>
        </div>
        <section className="panel comparison-panel"><div className="panel-heading"><h2>Performance change</h2><span className="grow"/>
          <Select label="Statistic" value={statistic} set={statistic => choose(a,b,{statistic})} options={statistics}/>
          <MetricMenu value={metric} set={metric => choose(a,b,{metric})} choices={choices}/></div>
          {before.record && after.record && <Comparison a={before.record} b={after.record} metric={metric} statistic={statistic} inspect={inspect} share={share}/>}
        </section>
      </>}
  </>
}
