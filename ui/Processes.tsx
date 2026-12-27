import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, ArrowUpToLine, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDot, ClipboardPaste, Copy, Ellipsis, History, ListFilter, ListTree, LoaderCircle, Pencil, Plus, Search, SquareCheck, SquareTerminal, Trash2, X, Zap } from 'lucide-react'
import { selected, type Active, type ProcessSpec, type Run, type Sample, type Task } from '../shared/model'
import { previewCommand } from '../shared/command'
import { taskChanges } from '../shared/taskChanges'
import type { Metric, ProcessResults } from '../shared/stats'
import { relativeTime } from '../shared/relativeTime'
import { Button, Checkbox, Dot, IconButton, Menu, Select, fmt, label, lineColor } from './kit'

export interface ProcessActions {
  edit(spec?: ProcessSpec): void
  paste(): void
  duplicate(spec: ProcessSpec): void
  remove(spec: ProcessSpec): void
  select(ids: Set<string>): void
  inspect(spec: ProcessSpec, sample?: Sample, metric?: Metric): void
  move(id: string, by: number, select?: boolean): void
}
type Sort = 'name' | 'time' | 'memory' | 'cpu' | 'errors'
const processFilters = {
  all:'All processes',selected:'Selected',unselected:'Unselected',changed:'Changed',
  failed:'With errors',passed:'Passed',unrun:'Not run'
}
type Filter = { query:string; status:keyof typeof processFilters }
const emptyFilter:Filter={query:'',status:'all'}
const comparesOutput = (item:Task | ProcessSpec) => item.checks.some(c=>c.kind==='same')
function multiple(mean: number, baseline: number, name: string) {
  const relative = relativeTime(mean,baseline)
  const text = relative ? relative.bound + fmt(relative.ratio) + '×' : '—'
  const order = mean === baseline ? 'Tied with ' : mean < baseline ? 'Faster than ' : 'Slower than '
  return <span className={mean < baseline ? 'good' : undefined}
    title={order + name + (relative ? ` · ${text} its average time` : ' · Ratio unavailable')}>{text}</span>
}
function value(n: number | undefined, unit: string, decimals = 1) {
  if (!Number.isFinite(n)) return <span className="dim">—</span>
  const text = fmt(n, decimals)
  return <span title={text + unit}>{text}<span className="unit">{unit}</span></span>
}
export function ProcessTable({ task, run, results, viewSavedRun, actions, locked, readOnly, active, windows, revealProcess }: {
  revealProcess?:string
  results?: ProcessResults
  viewSavedRun: (id: string) => void
  windows: boolean
  task: Task; run?: Run; actions: ProcessActions; locked?: boolean; readOnly?: boolean; active?: Active | null
}) {
  const [sort, order] = useState<{ key: Sort; desc: boolean } | null>(null)
  const [choice, choose] = useState<{ run: string; process: string }>()
  const [filter, setFilter] = useState<Filter>()
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const commands = useMemo(() => new Map(task.processes.map(p => {
    const {command,words} = previewCommand(p,task,windows,{summary:true})
    // Keep the part that distinguishes one bundled implementation from another visible.
    const script = p.command === '{{node}}' && p.args[0]?.match(/^\{\{examples\}\}[/\\]([\w.-]+\.cjs)$/)
    const short = script ? [script[1],...words.slice(2).map(word=>word.text)].join(' ') : command
    return [p.id,{command,short}]
  })),[task,windows])
  const processes = readOnly ? selected(task) : task.processes
  const isLive = run?.state === 'running'
  const snapshot = !readOnly && !isLive ? run?.task : undefined
  const changes = useMemo(() => snapshot && taskChanges(task,snapshot,windows), [task,snapshot,windows])
  const ranking = results?.ranking ?? []
  const rankedById = new Map(ranking.map(row => [row.spec.id,row]))
  const fastest = ranking.length > 1 ? ranking[0].time.mean : undefined
  const slowest = ranking.at(-1)?.time.mean
  const rows = processes.map(p => {
    const saved = results?.byId.get(p.id)
    const changed = !!saved?.samples.length && changes?.edited.has(p.id)
    const result = changed ? undefined : saved
    return {
      p, name: p.name, time: result?.time?.mean, cpu: result?.cpu, memory: result?.memory,
      errors: result?.errors ?? 0, measured: result?.measured ?? 0, saved, changed,
      ranked: changed ? undefined : rankedById.get(p.id)
    }
  })
  if (sort) rows.sort((a, b) => {
    const v = a[sort.key], w = b[sort.key]
    if (v === w) return 0
    if (v === undefined) return 1
    if (w === undefined) return -1
    return (v > w ? 1 : -1) * (sort.desc ? -1 : 1)
  })
  // A baseline belongs to one run and needs a ranked row that still matches it. Otherwise compare with the fastest.
  const nameCounts = new Map<string,number>()
  const choices = rows.flatMap(({p, ranked},i) => {
    if (!ranked?.time.mean) return []
    nameCounts.set(p.name,(nameCounts.get(p.name) ?? 0) + 1)
    return [{p, mean:ranked.time.mean, row:i+1}]
  })
  const baseline = choice?.run === run?.id ? choices.find(({p}) => p.id === choice?.process) : undefined
  const versus = 'vs. ' + (baseline ? baseline.p.name : 'fastest')
  const compareWith = (process?: string) => {
    choose(run && process ? {run:run.id, process} : undefined)
  }
  const selectedProcesses = selected(task)
  const selectedCount = selectedProcesses.length
  const reference = comparesOutput(task) || selectedProcesses.some(comparesOutput)
    ? selectedProcesses[0] : undefined
  const query = filter?.query.trim().toLowerCase()
  const filtered = !!filter && (!!query || filter.status!=='all')
  const visible = filtered ? rows.filter(({p,saved,changed,errors})=>{
    if (query && !p.name.toLowerCase().includes(query)) return false
    switch (filter.status) {
      case 'selected': return p.selected
      case 'unselected': return !p.selected
      case 'changed': return changed
      case 'failed': return errors>0
      case 'passed': return !changed && saved?.complete
      case 'unrun': return !saved?.samples.length && !(isLive && p.selected)
      case 'all': return true
    }
  }) : rows
  // A search jump must not leave its destination hidden behind a local filter.
  if (filtered && revealProcess && !visible.some(row=>row.p.id===revealProcess)) setFilter(undefined)
  const checked = visible.filter(row=>row.p.selected).length
  const hidden = selectedCount-checked
  const all = checked===visible.length
  const selectOnly = (list:ProcessSpec[])=>actions.select(new Set(list.map(p=>p.id)))
  function toggle(list:ProcessSpec[], value:boolean) {
    if (filter?.status==='selected' || filter?.status==='unselected') {
      // Checking a row removes it from this view. Keep keyboard focus in the table if possible.
      const row=document.activeElement?.closest('tr')
      const neighbor=row?.nextElementSibling ?? row?.previousElementSibling
      const next=neighbor?.querySelector<HTMLButtonElement>('.check')
      if (next) next.focus()
      else search.current?.focus()
    }
    const ids = new Set(selectedProcesses.map(p=>p.id))
    for (const p of list) {
      if (value) ids.add(p.id)
      else ids.delete(p.id)
    }
    actions.select(ids)
  }
  const previous = snapshot ? selected(snapshot) : []
  const lastSelection = new Set(previous.map(p=>p.id))
  const savedProcesses = processes.filter(p=>lastSelection.has(p.id))
  const failed = snapshot ? processes.filter(p=>results?.byId.get(p.id)?.errors) : []
  // A failing candidate could pass against itself if a retry drops the output reference.
  const compareFailures = failed.length>0 && (comparesOutput(task) || failed.some(comparesOutput))
  const savedReference = compareFailures ? processes.find(p=>p.id===previous[0]?.id) : undefined
  const retryIssue = !compareFailures ? undefined : !savedReference ? 'Original reference missing' :
    processes.indexOf(savedReference)>processes.indexOf(failed[0]) ? 'Move the original reference to the top first' : undefined
  const count = `${selectedCount} of ${processes.length} selected${isLive ? '' : ' for next run'}`
  const heading = (key: Sort, text: string) => {
    const Icon = sort?.key === key ? (sort.desc ? ArrowDown : ArrowUp) : ArrowDownUp
    return <th scope="col" aria-sort={sort?.key !== key ? undefined : sort.desc ? 'descending' : 'ascending'}>
      <button type="button" className={sort?.key === key ? 'sorted' : ''}
      title={'Sort by ' + text} onClick={() => order(sort?.key !== key ? {key,desc:false} : sort.desc ? null : {key,desc:true})}>
      {text}<Icon size={13}/></button></th>
  }
  return <section className="panel process-panel" aria-label="Processes">
    <div className="panel-heading process-heading">
      <h2>Processes</h2>
      {readOnly || locked || !processes.length ? <span className="selection-count">{readOnly ? label(processes.length,'process','processes') : count}</span> :
        <Menu label="Process selection" description={count} className="selection-count" align="left" trigger={<><span>{count}</span><ChevronDown size={14}/></>}
          items={[
            {name:'Select all processes',action:()=>selectOnly(processes),disabled:selectedCount===processes.length},
            {name:'Clear selection',action:()=>selectOnly([]),disabled:!selectedCount},
            {name:'Invert selection',action:()=>selectOnly(processes.filter(p=>!p.selected))},
            ...(snapshot ? [
              {name:'Match saved selection',icon:History,action:()=>selectOnly(savedProcesses),divider:true,disabled:!savedProcesses.length,
                note:previous.length!==savedProcesses.length ? savedProcesses.length+' of '+previous.length+' still in task' : undefined},
              {name:compareFailures ? 'Select failures and reference' : 'Select failures from saved run',icon:CircleAlert,
                action:()=>selectOnly(savedReference ? [savedReference,...failed] : failed),disabled:!failed.length || !!retryIssue,
                note:retryIssue ?? savedReference?.name}
            ] : [])
          ]}/>}
      {changes?.changed && run ? <span className="command-note">Configuration changed. Showing the{' '}
        <button className="link" onClick={()=>viewSavedRun(run.id)} aria-label="View saved run">saved run<ChevronRight size={13}/></button>
      </span> : !!processes.length && task.options.iterations>1 && <span className="command-note">Commands show iteration 1</span>}
      <span className="grow"/>
      {!!processes.length && <button type="button" className="icon-button process-filter-toggle" ref={filterTrigger}
        aria-label="Filter processes" title="Filter processes" aria-expanded={!!filter} onClick={()=>setFilter(filter ? undefined : emptyFilter)}>
        <ListFilter size={17}/>
      </button>}
      {!readOnly && !!processes.length && <IconButton icon={ClipboardPaste} label="Paste commands" onClick={actions.paste} disabled={locked}/>}
      {!readOnly && <Button icon={Plus} size="sm" onClick={() => actions.edit()} disabled={locked}>Add process</Button>}
    </div>
    {!readOnly && !locked && reference && (selectedCount===1 || (previous.length>0 && previous[0].id!==reference.id)) &&
      <p className="selection-note" role="status">Output reference · <strong>{reference.name}</strong>
        {selectedCount===1 && ' · Select another process to compare output.'}</p>}
    {filter && <div className="process-filters" onKeyDown={e=>{
      if (e.key!=='Escape' || e.nativeEvent.isComposing) return
      e.preventDefault()
      setFilter(undefined)
      filterTrigger.current?.focus()
    }}>
      <div className="search-field"><Search size={16}/><input autoFocus ref={search} aria-label="Find processes" placeholder="Find by name…"
        value={filter.query} onChange={e=>setFilter({...filter,query:e.target.value})}/></div>
      {readOnly ? <Select label="Process status" value={filter.status==='passed' || filter.status==='failed' || filter.status==='unrun' ? filter.status : 'all'}
        set={status=>setFilter({...filter,status})} options={{all:'All processes',failed:'With errors',passed:'Passed',unrun:'Not run'}}/> :
        <Select label="Process status" value={filter.status} set={status=>setFilter({...filter,status})} options={processFilters}/>}
      <div className="filter-actions">
        <span className="muted" aria-live="polite">{visible.length} shown{!readOnly && hidden>0 && <> · <span>{hidden} selected outside filters</span></>}</span>
        {!readOnly && <Button size="sm" disabled={locked || !visible.length || (all && !hidden)}
          onClick={()=>{ search.current?.focus(); selectOnly(visible.map(r=>r.p)) }}>Select only matches</Button>}
        <IconButton icon={X} label="Clear process filters" disabled={!filtered} onClick={()=>{ setFilter(emptyFilter); search.current?.focus() }}/>
      </div>
    </div>}
    {!processes.length ? <div className="empty"><SquareTerminal size={30}/><h3>Add your first process</h3><p>Choose a program and its arguments, then add another implementation to compare.</p></div> :
    !visible.length ? <div className="empty"><h3>No matching processes</h3><p>Try another name or status, or clear the filters.</p></div> :
    <table className={`process-table ${readOnly ? 'report-table' : ''}`}>
      <colgroup>{!readOnly && <col className="col-choose"/>}<col className="col-name"/><col className="col-time"/>{fastest !== undefined && <col className="col-relative"/>}<col className="col-memory"/><col className="col-cpu"/><col className="col-state"/><col className="col-tools"/></colgroup>
      <thead><tr>
        {!readOnly && <th><Checkbox label={filtered ? 'Select shown processes' : 'Select all processes'} value={all} mixed={!all && checked > 0} disabled={locked}
          onChange={v => toggle(visible.map(r=>r.p), v)}/></th>}
        {heading('name','Process')}{heading('time','Avg. time')}
        {fastest !== undefined && <th scope="col" aria-label={versus}
          title={`Mean time divided by the ${baseline ? baseline.p.name : 'fastest'} mean. Shorter bars are faster.`}>
          {choices.length ? <Menu label={versus + ' · Choose a baseline'} align="left" className={'baseline-menu' + (baseline ? ' chosen' : '')}
            trigger={<><span className="ellipsis">{versus}</span><ChevronDown size={13}/></>} items={[
              {name:'Fastest average',icon:Zap,active:!baseline,action:()=>compareWith()},
              ...choices.map(({p,mean,row},i) => ({name:p.name,color:p.color,active:p.id===baseline?.p.id,
                note:fmt(mean) + ' ms' + (nameCounts.get(p.name) === 1 ? '' : ' · Row ' + row),
                divider:!i,action:()=>compareWith(p.id)}))
            ]}/> : versus}</th>}
        {heading('memory','Peak memory')}{heading('cpu','Avg. CPU')}{heading('errors','Status')}<th/>
      </tr></thead>
      <tbody>{visible.map(({ p, time, memory, cpu, errors, measured, saved, changed, ranked }) => {
        const running = isLive && active?.processId === p.id
        const first = processes[0] === p
        const last = processes.at(-1) === p
        const hasSamples = !!saved?.samples.length
        const inspect = () => hasSamples && actions.inspect(saved.spec, saved.firstError)
        const inspectRow = hasSamples && !changed
        const open = () => inspectRow ? inspect() : !readOnly && !locked && actions.edit(p)
        return <tr key={p.id} className={`${!p.selected ? 'muted-row' : ''} ${running ? 'running' : ''} ${errors ? 'has-errors' : ''}`}
          onClick={open}>
          {!readOnly && <td onClick={e => e.stopPropagation()}><Checkbox value={p.selected} label={'Select ' + p.name} disabled={locked} onChange={v => toggle([p],v)}/></td>}
          <td><button type="button" className="process-name" data-process={p.id} aria-label={(inspectRow ? 'Inspect ' : 'Edit ') + p.name}
            aria-description={reference===p ? 'Output reference' : undefined} aria-disabled={!inspectRow && (readOnly || locked) || undefined}
            onClick={e => { e.stopPropagation(); open() }}>
            {p===reference ? <span className="output-reference" title="Output reference for Matches first process"><Dot color={p.color}/></span> : <Dot color={p.color}/>}
            <span><b className="ellipsis">{p.name}</b>
              <code className="ellipsis" title={'First iteration · '+commands.get(p.id)?.command}>{commands.get(p.id)?.short}</code></span></button></td>
          {changed && saved ? <td colSpan={fastest !== undefined ? 4 : 3}>
            <Button className="saved-samples" size="sm" icon={History} aria-label={'Inspect '+saved.spec.name}
              title={'Inspect saved samples for '+saved.spec.name} onClick={e=>{ e.stopPropagation(); inspect() }}>
              <span className="ellipsis">Saved samples · {saved.spec.name}</span><ChevronRight size={14}/>
            </Button>
          </td> : <>
            <td className="number mean-time">{value(time,' ms',2)}</td>
            {fastest !== undefined && <td className="number">
              {ranked ? <div className="relative-time" style={lineColor(ranked.spec.color)}>
                <span className="track"><span style={{width: (slowest ? ranked.time.mean / slowest * 100 : 0) + '%'}}/>
                  {baseline && slowest && <i style={{left: `calc((100% - 2px) * ${baseline.mean / slowest})`}}/>}</span>
                {baseline ? p.id === baseline.p.id ? <span className="baseline" title="Other averages are divided by this one">Baseline</span>
                  : multiple(ranked.time.mean, baseline.mean, baseline.p.name)
                  : ranked.time.mean === fastest ? <span className="fastest" title="Lowest complete average time"><Zap size={12} fill="currentColor"/>Fastest</span>
                  : multiple(ranked.time.mean, fastest, 'the fastest')}
              </div> : <span className="dim">—</span>}
            </td>}
            <td className="number">{value(memory,' MiB')}</td>
            <td className="number">{value(cpu,'%')}</td>
          </>}
          <td>{changed ? <span className="status changed" title="This setup was not measured in the saved run."><CircleDot size={15}/>Changed</span>
            : errors ? <span className="status red" title={saved?.firstError?.errors.join('\n')}><CircleAlert size={15}/>{label(errors,'error')}</span>
            : running ? <span className="status live"><LoaderCircle className="spin" size={15}/>{active?.warmup ? 'Warming up' : 'Running'}</span>
            : results?.byId.get(p.id)?.complete ? <span className="status good"><CircleCheck size={15}/>Passed</span>
            : <span className="status muted">{isLive && p.selected ? measured ? `${measured} / ${run.iterations}` : 'Queued' : hasSamples ? 'Partial' : !p.selected || run ? 'Not run' : 'Ready'}</span>}</td>
          <td onClick={e => e.stopPropagation()}>{readOnly ? <button className="icon-button" disabled={!hasSamples} onClick={open} aria-label={'Details for ' + p.name}><ChevronRight size={16}/></button> :
            <div className="process-actions">
            <Button icon={Pencil} look="quiet" size="sm" disabled={locked} aria-label={'Edit '+p.name+' setup'}
              title={'Edit '+p.name+' setup'} onClick={()=>actions.edit(p)}><span>Edit</span></Button>
            <Menu label={p.name + ' options'} className="icon-button" trigger={<Ellipsis size={18}/>} items={[
              {name:'Edit process',icon:Pencil,action:()=>actions.edit(p),disabled:locked},
              {name:changed ? 'View saved samples' : 'View samples',icon:ListTree,action:inspect,disabled:!hasSamples,
                note:saved && saved.spec.name !== p.name ? saved.spec.name : undefined},
              {name:'Duplicate process',icon:Copy,action:()=>actions.duplicate(p),disabled:locked},
              {name:'Select only this process',icon:SquareCheck,action:()=>{
                if (filter?.status==='unselected') search.current?.focus()
                selectOnly([p])
              },disabled:locked || (p.selected && selectedCount===1),divider:true},
              reference || comparesOutput(task) || comparesOutput(p) ?
                {name:'Set as output reference',icon:ArrowUpToLine,action:()=>actions.move(p.id,-processes.indexOf(p),true),
                  disabled:locked || p===reference,note:'Select and move to the top'} :
                {name:'Move to top',icon:ArrowUpToLine,action:()=>actions.move(p.id,-processes.indexOf(p)),disabled:locked || first},
              {name:'Move up',icon:ArrowUp,action:()=>actions.move(p.id,-1),disabled:locked || first,divider:true},
              {name:'Move down',icon:ArrowDown,action:()=>actions.move(p.id,1),disabled:locked || last},
              {name:'Delete process',icon:Trash2,action:()=>actions.remove(p),danger:true,divider:true,disabled:locked}
            ]}/></div>}</td>
        </tr>
      })}</tbody>
    </table>}
  </section>
}
