import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, ChevronRight, Download, Ellipsis, FileJson, FolderClock, History, RotateCw, Search, Table, Trash2, X } from 'lucide-react'
import type { View } from '../shared/preferences'
import { describeError, selected, type ProcessSpec, type Run, type RunInfo } from '../shared/model'
import { catalog, summarize, type Metric } from '../shared/stats'
import { api, Button, dateTime, Dot, elapsed, fmt, IconButton, label, Menu, Select, Status } from './kit'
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
export const nameOf = (info: RunInfo) => (info.example ? 'Example run' : info.label ? info.label + ' · ' + dateTime(info.startedAt,true) : dateTime(info.startedAt,true))
export function ExportMenu({ id, onExport }: { id: string; onExport: (id: string, format: 'json'|'csv') => void }) {
  return <Menu label="Export run" className="button outline" trigger={<><Download size={16}/>Export</>}
    items={[{ name:'CSV · All samples', icon:Table, action:() => onExport(id,'csv') },
      { name:'JSON · Full report', icon:FileJson, action:() => onExport(id,'json') }]}/>
}
type HistoryActions = {
  open: (id: string) => void
  compare: (id?: string) => void
  remove: (run: RunInfo) => void
  exportFile: (id: string, format: 'json'|'csv') => void
}
export function HistoryView({ history, filter, changeFilter, actions, view, patchView }: {
  history: RunInfo[]; filter: string; changeFilter: (id: string) => void; actions: HistoryActions
  view:View; patchView:(v:Partial<View>)=>void
}) {
  const {historyQuery:query,historyStatus:state} = view
  const search = (historyQuery:string) => patchView({historyQuery})
  const status = (historyStatus:string) => patchView({historyStatus})
  const results = history.filter(r => (filter === 'all' || r.taskId === filter) &&
    (state === 'all' || (state === 'examples' ? r.example : state === 'passed' ? r.state === 'completed' && !r.failed : state === 'failed' ? r.failed || r.error : r.state === 'stopped')) &&
    [r.name, r.label, dateTime(r.startedAt,true)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <header className="page-head"><div><h1>Run history</h1><p>{label(history.filter(h => !h.example).length,'saved run')} · {label(history.filter(h => h.example).length,'example')}</p></div>
      <Button icon={ArrowLeftRight} disabled={!history.length} onClick={() => actions.compare(results[0]?.id)}>Compare runs</Button></header>
    <section className="panel history-panel">
      <div className="filters">
        <div className="search-field"><Search size={16}/><input aria-label="Search history" placeholder="Search runs…" value={query} onChange={e => search(e.target.value)}/>
          {query && <IconButton icon={X} size={15} label="Clear search" onClick={() => search('')}/>}</div>
        <Select label="Filter by task" value={filter} set={changeFilter} options={{all:'All tasks',...taskNames(history)}}/>
        <Select label="Filter by status" value={state} set={status} options={{all:'All statuses',passed:'Passed',failed:'With errors',stopped:'Stopped',examples:'Examples'}}/>
      </div>
      {results.length > 0 ? <table className="history-table"><thead><tr>
        <th>Task</th><th>Started</th><th>Processes</th><th>Iterations</th><th>Duration</th><th>Status</th><th/>
      </tr></thead><tbody>
        {results.map(r => <tr key={r.id} onClick={() => actions.open(r.id)}><td><button type="button" className="history-name" title={r.name}>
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
    </section>
  </>
}
function comparisonRows(a: Run, b: Run, metric: Metric) {
  const specs = new Map<string,ProcessSpec>()
  for (const p of [...selected(a.task), ...selected(b.task)]) specs.set(p.id,p)
  return [...specs.values()].map(p => {
    function average(r: Run) { return summarize(r.samples.filter(s => s.processId === p.id),metric,r.task.options.units)?.mean }
    return { p, before: average(a), after: average(b) }
  })
}
function Comparison({ a, b, metric }: { a: Run; b: Run; metric: Metric }) {
  const rows = useMemo(() => comparisonRows(a,b,metric), [a,b,metric])
  const max = Math.max(...rows.flatMap(row => [Math.abs(row.before ?? 0),Math.abs(row.after ?? 0)]), 1e-12)
  const descriptor = catalog([...(a.task.measurements ?? []),...(b.task.measurements ?? [])])[metric]
  const same = JSON.stringify(a.task) === JSON.stringify(b.task)
  return <div className="comparison">
    {rows.map(({p,before,after}) => {
      const delta = before && after !== undefined ? 100 * (after - before) / Math.abs(before) : null
      const faster = !!delta && (metric === 'time' ? delta < 0 : metric === 'throughput' && delta > 0)
      const colored = delta && ['time','throughput'].includes(metric)
      return <div key={p.id} className="compare-row">
        <b><Dot color={p.color}/><span className="ellipsis">{p.name}</span></b>
        <div className="compare-bars">{[before, after].map((v,i) => <div key={i}><span>{i === 0 ? 'A' : 'B'}</span>
          <div className="track"><span style={{backgroundColor:p.color,width:Math.abs(v ?? 0) / max * 100 + '%',opacity:i === 0 ? .38 : 1}}/></div>
          <code>{v === undefined ? '—' : metricLabel(v,descriptor)}</code></div>)}</div>
        <span className={`delta ${colored ? faster ? 'good' : 'red' : ''}`}>{delta === null ? '—' : (delta > 0 ? '+' : '') + fmt(delta,1) + '%'}</span>
      </div>
    })}
    <p className="note">B compared with A, using successful measured means. {!same && 'The task configurations differ. '}
      {JSON.stringify(a.machine) !== JSON.stringify(b.machine) && 'The recorded machine or app version differs.'}</p>
  </div>
}
export function CompareView({ history, initial, open, goHistory, pair, patchView }: {
  history: RunInfo[]; initial?: string; open: (id: string) => void; goHistory: () => void
  pair:View['comparison']; patchView:(v:Partial<View>)=>void
}) {
  const seed = history.find(r => r.id === (pair?.b || initial)) || history.find(r => history.some(other => other.taskId === r.taskId && other.id !== r.id)) || history[0]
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
    <header className="page-head"><div><h1>Compare runs</h1><p>Compare two saved runs of the same task.</p></div>
      {history.length > 0 && <Select label="Comparison task" value={taskId} set={changeTask} options={taskNames(history)}/>}</header>
    {candidates.length < 2 ? <section className="panel empty compare-empty"><ArrowLeftRight size={32}/><h3>Two runs needed</h3>
      <p>Run {candidates[0]?.name || 'a task'} again or select another task with at least two saved runs.</p>
      <Button icon={candidates.length ? RotateCw : History} onClick={() => candidates.length ? open(candidates[0].id) : goHistory()}>{candidates.length ? 'Open existing run' : 'Run history'}</Button></section> :
      <>
        <div className="run-pair">
          {([['A',a, setA,before],['B',b,setB,after]] as const).map(([name,current,set,record]) =>
            <div className="panel" key={name}><div className="row">
              <span className="letter">{name}</span>
              <Select label={'Run ' + name} value={current} options={Object.fromEntries(candidates.map(r => [r.id,nameOf(r)]))} set={v => {
                if (name === 'A' && v === b) setB(a)
                if (name === 'B' && v === a) setA(b)
                set(v)
              }}/>
              <IconButton icon={ChevronRight} label={'Open run ' + name} onClick={() => open(current)}/>
            </div>
              {record.record && <div className="run-caption"><Status run={record.record}/><span>{label(record.record.iterations,'iteration')} · {label(record.record.processes,'process','processes')}</span></div>}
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
