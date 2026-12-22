import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, ChevronRight, CircleAlert, Download, Ellipsis, FileJson, FolderClock, History, RotateCw, Search, Table, Trash2, X } from 'lucide-react'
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
    // A report handed over with show() for this id needs no second read.
    if (state.record?.id === id) return
    api.getRun(id).then(record => { if (!cancel) update({ id,record }) })
      .catch(e => { if (!cancel) update({ id, error:describeError(e) }) })
    return () => { cancel = true }
  }, [id])
  return { ...(state.id === id ? state : {}), show: (record: Run) => update({ id:record.id, record }) }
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
export const nameOf = (info: RunInfo) => (info.example ? 'Example run' : info.label ? info.label + ' · ' + dateTime(info.startedAt,true) : dateTime(info.startedAt,true))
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
export function HistoryView({ history, filter, changeFilter, actions, view, patchView }: {
  history: RunInfo[]; filter: string; changeFilter: (id: string) => void; actions: HistoryActions
  view:View; patchView:(v:Partial<View>)=>void
}) {
  const {historyQuery:query,historyStatus:state} = view
  const comparable = useMemo(() => comparableTasks(history), [history])
  const selection = view.historySelection ?? []
  const select = (historySelection:string[]) => patchView({historySelection})
  const pair = selection.map(id => history.find(r => r.id === id)).filter(r => r !== undefined)
  const [a, b] = pair
  const toggle = (run: RunInfo, checked: boolean) => {
    const ids = pair.map(r => r.id)
    select(checked ? [...ids, run.id] : ids.filter(id => id !== run.id))
  }
  const search = (historyQuery:string) => patchView({historyQuery})
  const status = (historyStatus:string) => patchView({historyStatus})
  const results = history.filter(r => (filter === 'all' || r.taskId === filter) &&
    (state === 'all' || (state === 'examples' ? r.example : state === 'passed' ? r.state === 'completed' && !r.failed : state === 'failed' ? r.failed || r.error : r.state === 'stopped')) &&
    [r.name, r.label, dateTime(r.startedAt,true)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <header className="page-head"><div><h1>Run history</h1><p>{label(history.filter(h => !h.example).length,'saved run')} · {label(history.filter(h => h.example).length,'example')}
      {comparable.size > 0 && !a && ' · Select two runs of the same task to compare.'}</p></div>
      <Button icon={ArrowLeftRight} look={b ? 'primary' : 'outline'} disabled={!comparable.size || !!a && !b}
        onClick={() => actions.compare(b?.id ?? results.find(r=>comparable.has(r.taskId))?.id, a?.id)}>{a ? 'Compare selected' : 'Compare runs'}</Button></header>
    <section className="panel history-panel">
      <div className="filters">
        <div className="search-field"><Search size={16}/><input aria-label="Search history" placeholder="Search runs…" value={query} onChange={e => search(e.target.value)}/>
          {query && <IconButton icon={X} size={15} label="Clear search" onClick={() => search('')}/>}</div>
        <Select label="Filter by task" value={filter} set={changeFilter} options={{all:'All tasks',...taskNames(history)}}/>
        <Select label="Filter by status" value={state} set={status} options={{all:'All statuses',passed:'Passed',failed:'With errors',stopped:'Stopped',examples:'Examples'}}/>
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
        {results.map(r => <tr key={r.id} className={pair.includes(r) ? 'chosen-run' : ''} onClick={() => actions.open(r.id)}>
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
  history: RunInfo[]; initial?: string; open: (id: string, record?: Run) => void; goHistory: () => void
  pair:View['comparison']; patchView:(v:Partial<View>)=>void
}) {
  // The view holds the pair, or as its target the single run whose task is shown, so restarts and report returns restore the picker.
  const {comparable, names} = useMemo(() => ({comparable:comparableTasks(history), names:taskNames(history)}), [history])
  const seed = history.find(r => r.id === (pair?.b || initial)) || history.find(r => comparable.has(r.taskId)) || history[0]
  const candidates = useMemo(() => history.filter(h => h.taskId === seed?.taskId), [history,seed?.taskId])
  const options = useMemo(() => Object.fromEntries(candidates.map(r => [r.id,nameOf(r)])), [candidates])
  const b = pair?.b ?? seed?.id ?? '', a = pair?.a ?? candidates.find(r => r.id !== b)?.id ?? ''
  const choice = (pair?.metric ?? 'time') as Metric
  const choose = (a: string, b: string, metric = choice) => patchView({comparison:{a,b,metric}})
  useEffect(() => { if (!pair && a) choose(a,b) })
  // Ordered ids keep both loaded reports when A and B swap.
  const [x, y] = a ? [a,b].sort() : [], first = useRecord(x), second = useRecord(y)
  const [before, after] = x === a ? [first, second] : [second, first]
  const choices = catalog([...(before.record?.task.measurements ?? []),...(after.record?.task.measurements ?? [])])
  const metric = Object.hasOwn(choices,choice) ? choice : 'time'
  function changeTask(id: string) {
    const [b, a] = history.filter(r => r.taskId === id)
    patchView({target:b?.id, comparison:a && {a:a.id,b:b.id,metric:choice}})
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
              <IconButton icon={ChevronRight} label={'Open run ' + name} onClick={() => open(current,record.record)}/>
            </div>
              {record.record && <div className="run-caption"><Status run={record.record}/><span>{label(record.record.iterations,'iteration')} · {label(record.record.processes,'process','processes')}</span>
                {record.record.endedAt !== null && <span>{elapsed(record.record.endedAt - record.record.startedAt)}</span>}</div>}
              {record.error && <div className="issue">{record.error}</div>}
            </div>)}
          <IconButton className="swap" icon={ArrowLeftRight} label="Swap runs" onClick={() => choose(b,a)}/>
        </div>
        <section className="panel"><div className="panel-heading"><h2>Performance change</h2><span className="grow"/><MetricMenu value={metric} set={m => choose(a,b,m)} choices={choices}/></div>
          {before.record && after.record && <Comparison a={before.record} b={after.record} metric={metric}/>}
        </section>
      </>}
  </>
}
