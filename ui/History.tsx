import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, ChevronLeft, ChevronRight, CircleAlert, Download, Ellipsis, FileJson, FileText, FolderClock, History, RotateCw, Search, Table, Trash2, X } from 'lucide-react'
import type { View } from '../shared/preferences'
import { describeError, type Run, type RunInfo } from '../shared/model'
import { catalog, statistics, type Descriptor, type Metric, type Statistic } from '../shared/stats'
import { comparisonRows } from '../shared/comparison'
import { api, Button, Checkbox, dateTime, Dot, elapsed, fmt, IconButton, label, Menu, Select, Status } from './kit'
import { MetricMenu, metricLabel } from './Chart'
import { same } from '../shared/taskChanges'

type ReportState = {record?: Run; error?: string}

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
      api.getRun(id,'compact').then(({samples,...run}) => {
        if (!active) return
        const rows: Run['samples'] = typeof samples === 'string' ? JSON.parse(samples) : samples
        add({record:{...run,samples:rows}})
      }).catch(e=>add({error:describeError(e)}))
    }
    return () => { active=false }
  }, [page,a,b,current,target])
  // Successful reads are reusable. A retry on another page starts without the old error.
  return (id?: string): ReportState => reports.find(r => r.id===id && (r.record || r.page===page)) ?? {}
}
function taskNames(history: RunInfo[]) {
  const names: Record<string,string> = Object.create(null)
  for (const h of history) names[h.taskId] ??= h.name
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
export function HistoryView({ history, actions, view, patchView }: {
  history: RunInfo[]; actions: HistoryActions
  view:View; patchView:(v:Partial<View>)=>void
}) {
  const {filter,historyQuery:query,historyStatus:state,historyAnchor:anchor} = view
  const comparable = useMemo(() => comparableTasks(history), [history])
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
  const index = useMemo(() => searching ? history.map(r =>
    [r.name,r.label,dateTime(r.startedAt,true)].join(' ').toLowerCase()) : null, [history,searching])
  const results = history.filter((r,i) => (filter === 'all' || r.taskId === filter) &&
    (state === 'all' || (state === 'examples' ? r.example : state === 'passed' ? r.state === 'completed' && !r.failed : state === 'failed' ? r.failed || r.error : r.state === 'stopped')) &&
    (!index || index[i].includes(term)))
  // Restore by run, then keep the current page even if that run is deleted.
  const [page, setPage] = useState(() => Math.floor(Math.max(0,results.findIndex(r => r.id === anchor)) / pageSize))
  const pages = Math.ceil(results.length / pageSize)
  const current = Math.max(0,Math.min(page,pages - 1))
  if (page!==current) setPage(current)
  const start = current * pageSize
  const end = Math.min(start + pageSize,results.length)
  const examples = history.filter(h => h.example).length
  function refine(patch:Partial<View>) {
    setPage(0)
    patchView({...patch,historyAnchor:undefined})
  }
  function turn(next:number) {
    setPage(next)
    patchView({historyAnchor:results[next * pageSize].id})
    document.querySelector<HTMLSelectElement>('[aria-label="History page"]')?.focus()
    document.querySelector('main')?.scrollTo(0,0)
  }
  return <>
    <header className="page-head"><div><h1>Run history</h1><p>{label(history.length - examples,'saved run')} · {label(examples,'example')}
      {comparable.size > 0 && !a && ' · Select two runs of the same task to compare.'}</p></div>
      <Button icon={ArrowLeftRight} look={b ? 'primary' : 'outline'} disabled={!comparable.size || !!a && !b}
        onClick={() => actions.compare(b?.id ?? results.find(r=>comparable.has(r.taskId))?.id, a?.id)}>{a ? 'Compare selected' : 'Compare runs'}</Button></header>
    <section className="panel history-panel">
      <div className={pages > 1 ? 'filters paged' : 'filters'}>
        <div className="search-field"><Search size={16}/><input aria-label="Search history" placeholder="Search runs…" value={query} onChange={e => refine({historyQuery:e.target.value})}/>
          {query && <IconButton icon={X} size={15} label="Clear search" onClick={() => refine({historyQuery:''})}/>}</div>
        <Select label="Filter by task" value={filter} set={filter => refine({filter})} options={{all:'All tasks',...taskNames(history)}}/>
        <Select label="Filter by status" value={state} set={historyStatus => refine({historyStatus})} options={{all:'All statuses',passed:'Passed',failed:'With errors',stopped:'Stopped',examples:'Examples'}}/>
        {pages > 1 && <Select label="History page" value={String(current)} set={n => turn(Number(n))}
          options={Object.fromEntries(Array.from({length:pages},(_,i) => [i,`Page ${i+1}/${pages}`]))}/>}
      </div>
      {a && <div className="history-selection">
        <b className="ellipsis" title={a.name}>{a.name}</b>
        <span className="letter">A</span><span className="ellipsis" title={nameOf(a)}>{nameOf(a)}</span>
        <span className="letter">B</span><span className="ellipsis" title={b && nameOf(b)}>{b ? nameOf(b) : 'Select another run of this task'}</span>
        <Button size="sm" look="quiet" icon={X} onClick={() => select([])}>Clear selection</Button>
      </div>}
      {results.length > 0 ? <table className="history-table"><thead><tr>
        <th aria-label="Select for comparison"/><th>Task</th><th>Started</th><th>Processes</th><th>Iterations</th><th>Duration</th><th>Status</th><th/>
      </tr></thead><tbody>
        {results.slice(start,end).map(r => <tr key={r.id} className={pair.includes(r) ? 'chosen-run' : ''} onClick={() => actions.open(r.id)}>
          <td onClick={event => event.stopPropagation()} title={!comparable.has(r.taskId) ? 'A second run of this task is needed' : undefined}>
            <Checkbox label={'Compare ' + r.name + ' · ' + nameOf(r)} value={pair.includes(r)}
              disabled={!comparable.has(r.taskId) || !!a && (r.taskId !== a.taskId || (!!b && !pair.includes(r)))} onChange={checked => toggle(r,checked)}/>
          </td>
          <td><button type="button" className="history-name" data-run={r.id} title={r.name}>
          <span className="ellipsis">{r.name}</span>{r.label && <small className="ellipsis">{r.label}</small>}</button>
          <span className="history-process-count">{label(r.processes,'process','processes')}</span></td>
          <td>{dateTime(r.startedAt,true)}</td><td>{r.processes}</td><td>{r.iterations}</td>
          <td>{r.endedAt === null ? '—' : elapsed(r.endedAt - r.startedAt)}</td><td><Status run={r}/></td>
          <td><Menu className="icon-button" label={'Options for ' + nameOf(r)} trigger={<Ellipsis size={17}/>} items={[
            {name:'Open report',icon:History,action:()=>actions.open(r.id)},
            {name:'Compare runs',icon:ArrowLeftRight,action:()=>actions.compare(r.id)},
            {name:'Share Markdown summary',icon:FileText,action:()=>actions.shareRun(r.id)},
            {name:'Export CSV',icon:Table,action:()=>actions.exportFile(r.id,'csv')},
            {name:'Export JSON',icon:FileJson,action:()=>actions.exportFile(r.id,'json')},
            {name:'Delete run',icon:Trash2,danger:true,divider:true,action:()=>actions.remove(r)}
          ]}/></td></tr>)}
      </tbody></table> : <div className="empty"><FolderClock size={32}/><h3>{history.length ? 'No matching runs' : 'No saved runs'}</h3>
        <p>{history.length ? 'Try another task, status or search term.' : 'Completed and stopped benchmarks will appear here.'}</p></div>}
      {pages > 1 && <div className="row input-footer">
        <span aria-live="polite">{start + 1}–{end} of {label(results.length,'run')}</span><span className="grow"/>
        <IconButton icon={ChevronLeft} label="Previous runs" disabled={!current} onClick={() => turn(current - 1)}/>
        <IconButton icon={ChevronRight} label="Next runs" disabled={end === results.length} onClick={() => turn(current + 1)}/>
      </div>}
    </section>
  </>
}
function Comparison({ a, b, metric, statistic }: { a: Run; b: Run; metric: Metric; statistic: Statistic }) {
  const { rows, left, right, differentUnits } = useMemo(() => comparisonRows(a,b,metric,statistic), [a,b,metric,statistic])
  const max = Math.max(...rows.map(r => Math.abs(r.change ?? 0)), 1e-12)
  const format = (v: number | undefined, descriptor: Descriptor | undefined) => v === undefined || !descriptor ? '—' : metricLabel(v,descriptor)
  const differentTask = !same(a.task,b.task)
  const differentMachine = !same(a.machine,b.machine)
  return <div className="comparison">
    {(differentTask || differentMachine) && <div className="comparison-warning">
      <CircleAlert size={15}/>
      <span>{differentUnits ? 'The metric units differ. Changes are unavailable. ' : differentTask && 'The task configurations differ. '}
        {differentMachine && 'The recorded machine or app version differs.'}</span>
    </div>}
    <table aria-label={'Performance change · ' + statistics[statistic]}>
      <thead><tr>
        <th>Process</th><th>A · Baseline</th><th>B · Comparison</th><th>Difference</th><th>Change from A</th>
      </tr></thead>
      <tbody>{rows.map(({p,before,after,difference,change,reason}) => {
        const color = !change || (metric !== 'time' && metric !== 'throughput') ? ''
          : (metric === 'time' ? change < 0 : change > 0) ? 'good' : 'red'
        return <tr key={p.id} className="compare-row">
          <td><b><Dot color={p.color}/><span className="ellipsis" title={p.name}>{p.name}</span></b></td>
          {[before,after].map((side,i) => <td key={i}>
            <span className="number">{format(side?.reading,i ? right : left)}</span>
            <small>{side ? side.count + '/' + label(side.expected,'sample') : 'Not selected'}</small>
          </td>)}
          <td className="number">{difference !== undefined && difference > 0 ? '+' : ''}{format(difference,left)}</td>
          <td><div className={'delta ' + color}>
            {change === undefined ? <span className="compare-reason">{reason}</span> : <span className="delta-axis" aria-hidden>
              <i style={{width:Math.abs(change) / max * 50 + '%', [change < 0 ? 'right' : 'left']:'50%'}}/>
            </span>}
            <span className="number">{change === undefined ? '—' : (change > 0 ? '+' : '') + fmt(change,1) + '%'}</span>
          </div></td>
        </tr>
      })}</tbody>
    </table>
    <p className="note">{statistics[statistic]}s use successful measured samples.{' '}
      {statistic === 'p95' && metric === 'throughput' && 'Higher throughput means faster samples, so this percentile shows the fast end. '}
      B minus A requires complete, error-free data for the process in both runs.</p>
  </div>
}
export function CompareView({ history, initial, open, goHistory, pair, patchView, reportFor }: {
  history: RunInfo[]; initial?: string; open: (id: string) => void; reportFor: (id: string) => ReportState; goHistory: () => void
  pair:View['comparison']; patchView:(v:Partial<View>)=>void
}) {
  // The view holds the pair, or as its target the single run whose task is shown, so restarts and report returns restore the picker.
  const {comparable, names} = useMemo(() => ({comparable:comparableTasks(history), names:taskNames(history)}), [history])
  const seed = history.find(r => r.id === (pair?.b || initial)) || history.find(r => comparable.has(r.taskId)) || history[0]
  const candidates = useMemo(() => history.filter(h => h.taskId === seed?.taskId), [history,seed?.taskId])
  const options = useMemo(() => Object.fromEntries(candidates.map(r => [r.id,nameOf(r)])), [candidates])
  const b = pair?.b ?? seed?.id ?? '', a = pair?.a ?? candidates.find(r => r.id !== b)?.id ?? ''
  const choice = (pair?.metric ?? 'time') as Metric
  const statistic = pair?.statistic ?? 'mean'
  const choose = (a: string, b: string, change: {metric?: Metric; statistic?: Statistic} = {}) =>
    patchView({comparison:{a,b,metric:choice,statistic,...change}})
  useEffect(() => { if (!pair && a) choose(a,b) })
  const before = reportFor(a), after = reportFor(b)
  const choices = catalog([...(before.record?.task.measurements ?? []),...(after.record?.task.measurements ?? [])])
  const metric = Object.hasOwn(choices,choice) ? choice : 'time'
  function changeTask(id: string) {
    const [b, a] = history.filter(r => r.taskId === id)
    patchView({target:b?.id, comparison:a && {a:a.id,b:b.id,metric:choice,statistic}})
  }
  return <>
    <header className="page-head"><div><h1>Compare runs</h1><p>Compare a second run of the same task against baseline A.</p></div>
      {history.length > 0 && <Select label="Comparison task" value={seed?.taskId ?? ''} set={changeTask} options={names}/>}</header>
    {candidates.length < 2 ? <section className="panel empty compare-empty"><ArrowLeftRight size={32}/><h3>Two runs needed</h3>
      <p>Run {candidates[0]?.name || 'a task'} again or select another task with at least two saved runs.</p>
      <Button icon={candidates.length ? RotateCw : History} onClick={() => candidates.length ? open(candidates[0].id) : goHistory()}>{candidates.length ? 'Open existing run' : 'Run history'}</Button></section> :
      <>
        <div className="run-pair">
          {([['A',a,before],['B',b,after]] as const).map(([name,current,record]) =>
            <div className="panel" key={name}>
              <div className="run-kind"><span className="letter">{name}</span>{name === 'A' ? 'Baseline' : 'Comparison'}</div>
              <div className="row">
              <Select label={'Run ' + name} value={current} options={options}
                set={v => name === 'A' ? choose(v,v === b ? a : b) : choose(v === a ? b : a,v)}/>
              <IconButton icon={ChevronRight} label={'Open run ' + name} onClick={() => open(current)}/>
            </div>
              {record.record && <div className="run-caption"><Status run={record.record}/><span>{label(record.record.iterations,'iteration')} · {label(record.record.processes,'process','processes')}</span>
                {record.record.endedAt !== null && <span>{elapsed(record.record.endedAt - record.record.startedAt)}</span>}</div>}
              {record.error && <div className="issue">{record.error}</div>}
            </div>)}
          <IconButton className="swap" icon={ArrowLeftRight} label="Swap runs" onClick={() => choose(b,a)}/>
        </div>
        <section className="panel comparison-panel"><div className="panel-heading"><h2>Performance change</h2><span className="grow"/>
          <Select label="Statistic" value={statistic} set={statistic => choose(a,b,{statistic})} options={statistics}/>
          <MetricMenu value={metric} set={metric => choose(a,b,{metric})} choices={choices}/></div>
          {before.record && after.record && <Comparison a={before.record} b={after.record} metric={metric} statistic={statistic}/>}
        </section>
      </>}
  </>
}
