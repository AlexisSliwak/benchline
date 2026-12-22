import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, ChevronLeft, ChevronRight, CircleAlert, Download, Ellipsis, FileJson, FolderClock, History, RotateCw, Search, Table, Trash2, X } from 'lucide-react'
import type { View } from '../shared/preferences'
import { describeError, selected, type ProcessSpec, type Run, type RunInfo } from '../shared/model'
import { catalog, summarize, type Metric } from '../shared/stats'
import { api, Button, Checkbox, dateTime, Dot, elapsed, fmt, IconButton, label, Menu, Select, Status } from './kit'
import { MetricMenu, metricLabel } from './Chart'

export function useRecord(id?: string) {
  const [state, update] = useState<{ id?: string; record?: Run; error?: string }>({})
  useEffect(() => {
    let cancel = false
    if (!id) { update({}); return }
    api.getRun(id).then(record => { if (!cancel) update({ id,record }) })
      .catch(e => { if (!cancel) update({ id, error:describeError(e) }) })
    return () => { cancel = true }
  }, [id])
  return state.id === id ? state : {}
}
function taskNames(history: RunInfo[]) {
  const names: Record<string,string> = {}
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
export function ExportMenu({ id, onExport }: { id: string; onExport: (id: string, format: 'json'|'csv') => void }) {
  return <Menu label="Export run" className="button outline" trigger={<><Download size={16}/>Export</>}
    items={[{ name:'CSV · All samples', icon:Table, action:() => onExport(id,'csv') },
      { name:'JSON · Full report', icon:FileJson, action:() => onExport(id,'json') }]}/>
}
type HistoryActions = {
  open: (id: string) => void
  compare: (id?: string, baseline?: string) => void
  remove: (run: RunInfo) => void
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
          <span className="ellipsis">{r.name}</span>{r.label && <small className="ellipsis">{r.label}</small>}</button></td>
          <td>{dateTime(r.startedAt,true)}</td><td>{r.processes}</td><td>{r.iterations}</td>
          <td>{r.endedAt === null ? '—' : elapsed(r.endedAt - r.startedAt)}</td><td><Status run={r}/></td>
          <td><Menu className="icon-button" label={'Options for ' + nameOf(r)} trigger={<Ellipsis size={17}/>} items={[
            {name:'Open report',icon:History,action:()=>actions.open(r.id)},
            {name:'Compare runs',icon:ArrowLeftRight,action:()=>actions.compare(r.id)},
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
function comparisonRows(a: Run, b: Run, metric: Metric) {
  const left = catalog(a.task.measurements)[metric]
  const right = catalog(b.task.measurements)[metric]
  const differentUnits = !!left && !!right && left.unit !== right.unit
  const specs = new Map<string,ProcessSpec>()
  for (const p of [...selected(a.task), ...selected(b.task)]) specs.set(p.id,p)
  const rows = [...specs.values()].map(p => {
    function average(r: Run) { return summarize(r.samples.filter(s => s.processId === p.id),metric,r.task.options.units)?.mean }
    const before = average(a), after = average(b)
    const difference = differentUnits || before === undefined || after === undefined ? undefined : after - before
    const change = difference !== undefined && before ? difference / Math.abs(before) * 100 : undefined
    return { p, before, after, difference, change }
  })
  return { rows, left, right, differentUnits }
}
function Comparison({ a, b, metric }: { a: Run; b: Run; metric: Metric }) {
  const { rows, left, right, differentUnits } = useMemo(() => comparisonRows(a,b,metric), [a,b,metric])
  const max = Math.max(...rows.map(r => Math.abs(r.change ?? 0)), 1e-12)
  const format = (v: number | undefined, descriptor = left) => v === undefined || !descriptor ? '—' : metricLabel(v,descriptor)
  const differentTask = JSON.stringify(a.task) !== JSON.stringify(b.task)
  const differentMachine = JSON.stringify(a.machine) !== JSON.stringify(b.machine)
  return <div className="comparison">
    {(differentTask || differentMachine) && <div className="comparison-warning">
      <CircleAlert size={15}/>
      <span>{differentUnits ? 'The metric units differ. Changes are unavailable. ' : differentTask && 'The task configurations differ. '}
        {differentMachine && 'The recorded machine or app version differs.'}</span>
    </div>}
    <table aria-label="Performance change">
      <thead><tr>
        <th>Process</th><th>A · Baseline</th><th>B · Comparison</th><th>Difference</th><th>Change from A</th>
      </tr></thead>
      <tbody>{rows.map(({p,before,after,difference,change}) => {
        const color = !change || (metric !== 'time' && metric !== 'throughput') ? ''
          : (metric === 'time' ? change < 0 : change > 0) ? 'good' : 'red'
        return <tr key={p.id} className="compare-row">
          <td><b><Dot color={p.color}/><span className="ellipsis" title={p.name}>{p.name}</span></b></td>
          <td className="number">{format(before)}</td>
          <td className="number">{format(after,right)}</td>
          <td className="number">{difference !== undefined && difference > 0 ? '+' : ''}{format(difference)}</td>
          <td><div className={'delta ' + color}>
            {change !== undefined && <span className="delta-axis" aria-hidden>
              <i style={{width:Math.abs(change) / max * 50 + '%', [change < 0 ? 'right' : 'left']:'50%'}}/>
            </span>}
            <span className="number">{change === undefined ? '—' : (change > 0 ? '+' : '') + fmt(change,1) + '%'}</span>
          </div></td>
        </tr>
      })}</tbody>
    </table>
    <p className="note">B minus A, using the mean of successful measured iterations. Percentages require a nonzero baseline.</p>
  </div>
}
export function CompareView({ history, initial, open, goHistory, pair, patchView }: {
  history: RunInfo[]; initial?: string; open: (id: string) => void; goHistory: () => void
  pair:View['comparison']; patchView:(v:Partial<View>)=>void
}) {
  const comparable = useMemo(() => comparableTasks(history), [history])
  const seed = history.find(r => r.id === (pair?.b || initial)) || history.find(r => comparable.has(r.taskId)) || history[0]
  const [taskId, setTask] = useState(seed?.taskId ?? '')
  const candidates = history.filter(h => h.taskId === taskId)
  const [b, setB] = useState(seed?.id ?? '')
  const [a, setA] = useState(pair?.a ?? candidates.find(r => r.id !== b)?.id ?? '')
  const [choice, setMetric] = useState<Metric>((pair?.metric ?? 'time') as Metric)
  useEffect(()=>{ patchView({comparison:a && b ? {a,b,metric:choice} : undefined}) },[a,b,choice,patchView])
  const before = useRecord(a), after = useRecord(b)
  const choices = catalog([...(before.record?.task.measurements ?? []),...(after.record?.task.measurements ?? [])])
  const metric = Object.hasOwn(choices,choice) ? choice : 'time'
  function changeTask(id: string) {
    setTask(id)
    const items = history.filter(r => r.taskId === id)
    setB(items[0]?.id ?? '')
    setA(items[1]?.id ?? '')
  }
  return <>
    <header className="page-head"><div><h1>Compare runs</h1><p>Compare a second run of the same task against baseline A.</p></div>
      {history.length > 0 && <Select label="Comparison task" value={taskId} set={changeTask} options={taskNames(history)}/>}</header>
    {candidates.length < 2 ? <section className="panel empty compare-empty"><ArrowLeftRight size={32}/><h3>Two runs needed</h3>
      <p>Run {candidates[0]?.name || 'a task'} again or select another task with at least two saved runs.</p>
      <Button icon={candidates.length ? RotateCw : History} onClick={() => candidates.length ? open(candidates[0].id) : goHistory()}>{candidates.length ? 'Open existing run' : 'Run history'}</Button></section> :
      <>
        <div className="run-pair">
          {([['A',a, setA,before],['B',b,setB,after]] as const).map(([name,current,set,record]) =>
            <div className="panel" key={name}>
              <div className="run-kind"><span className="letter">{name}</span>{name === 'A' ? 'Baseline' : 'Comparison'}</div>
              <div className="row">
              <Select label={'Run ' + name} value={current} options={Object.fromEntries(candidates.map(r => [r.id,nameOf(r)]))} set={v => {
                if (name === 'A' && v === b) setB(a)
                if (name === 'B' && v === a) setA(b)
                set(v)
              }}/>
              <IconButton icon={ChevronRight} label={'Open run ' + name} onClick={() => open(current)}/>
            </div>
              {record.record && <div className="run-caption"><Status run={record.record}/><span>{label(record.record.iterations,'iteration')} · {label(record.record.processes,'process','processes')}</span>
                {record.record.endedAt !== null && <span>{elapsed(record.record.endedAt - record.record.startedAt)}</span>}</div>}
              {record.error && <div className="issue">{record.error}</div>}
            </div>)}
          <IconButton className="swap" icon={ArrowLeftRight} label="Swap runs" onClick={() => { setA(b); setB(a) }}/>
        </div>
        <section className="panel"><div className="panel-heading"><h2>Performance change</h2><span className="grow"/><MetricMenu value={metric} set={setMetric} choices={choices}/></div>
          {before.record && after.record && <Comparison a={before.record} b={after.record} metric={metric}/>}
        </section>
      </>}
  </>
}
