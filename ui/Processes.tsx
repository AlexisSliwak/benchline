import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, ArrowUpToLine, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDot, ClipboardPaste, Copy, Ellipsis, History, ListFilter, ListTree, LoaderCircle, Pencil, Plus, Rows3, Search, SquareCheck, SquareTerminal, Trash2, X, Zap } from 'lucide-react'
import { selected, type Active, type ProcessSpec, type Run, type Sample, type Task } from '../shared/model'
import { previewCommand, previewValues } from '../shared/command'
import { taskChanges } from '../shared/taskChanges'
import type { Metric, ProcessResults } from '../shared/stats'
import { relativeTime } from '../shared/relativeTime'
import { Button, Checkbox, DialogActions, Dot, IconButton, Menu, Modal, Select, fmt, label, lineColor } from './kit'
import './process-table.css'

export interface ProcessActions {
  edit(spec?: ProcessSpec): void
  paste(): void
  duplicate(spec: ProcessSpec): void
  variants(spec: ProcessSpec): void
  remove(spec: ProcessSpec): void
  select(ids: Set<string>): void
  inspect(spec: ProcessSpec, sample?: Sample, metric?: Metric): void
  move(id: string, by: number, select?: boolean): void
}
type Sort = 'name' | 'time' | 'memory' | 'cpu' | 'errors'
const resultFilters = {failed:'With errors',passed:'Passed',partial:'Partial',unrun:'Not run'}
const processFilters = {
  all:'All processes',selected:'Selected',unselected:'Unselected',changed:'Changed',...resultFilters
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
function MoveProcess({processes,item,reference,resetView,close,move}:{
  processes:ProcessSpec[]; item:ProcessSpec; reference?:ProcessSpec; resetView:boolean
  close:()=>void; move:(index:number)=>void
}) {
  const current = processes.indexOf(item)
  const [position,setPosition] = useState(String(current+1))
  const index = Number(position)-1
  const valid = /^\d+$/.test(position) && index>=0 && index<processes.length
  const preview = valid ? processes.toSpliced(current,1).toSpliced(index,0,item) : []
  const next = reference && preview.find(p=>p.selected)
  const confirm = ()=>{ if (valid && index!==current) move(index) }
  return <Modal title="Move process" width={440} close={close} subtitle={item.name}
    footer={<DialogActions title="Move process" close={close} confirm={confirm} disabled={!valid || index===current}/>}>
    <div className="modal-body process-move">
      <p>Position {current+1} of {processes.length} in task order</p>
      <div className="row">
        <label>New position<input type="number" min={1} max={processes.length} autoFocus value={position}
          aria-invalid={!valid} onFocus={e=>e.currentTarget.select()} onChange={e=>setPosition(e.target.value)}
          onKeyDown={e=>{
            if (e.key==='Enter' && !e.nativeEvent.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey) {
              e.preventDefault()
              confirm()
            }
          }}/></label>
        <Button size="sm" onClick={()=>setPosition('1')}>First</Button>
        <Button size="sm" onClick={()=>setPosition(String(processes.length))}>Last</Button>
      </div>
      <div aria-live="polite">
        {valid ? <div className="process-order">{preview.map((p,i)=>Math.abs(i-index)<=1 &&
          <div key={p.id} className={p===item ? 'destination' : ''}>
            <span>{i+1}</span><Dot color={p.color}/><span className="ellipsis" title={p.name}>{p.name}</span>
          </div>)}</div> : <p className="form-error">Enter a whole number from 1 to {processes.length}.</p>}
        {reference && next && next!==reference && <p className="reference-change">Output reference changes from <strong>{reference.name}</strong> to <strong>{next.name}</strong>.</p>}
      </div>
      {resetView && <p className="hint">Moving shows the full task in its new order and clears filters and sorting.</p>}
    </div>
  </Modal>
}

export function ProcessTable({ task, run, results, viewSavedRun, reviewChanges, actions, locked, readOnly, active, windows, revealProcess }: {
  revealProcess?:string
  results?: ProcessResults
  viewSavedRun: (id: string) => void
  reviewChanges: (id: string) => void
  windows: boolean
  task: Task; run?: Run; actions: ProcessActions; locked?: boolean; readOnly?: boolean; active?: Active | null
}) {
  const [sort, order] = useState<{ key: Sort; desc: boolean } | null>(null)
  const [choice, choose] = useState<{ run: string; process: string }>()
  const [filter, setFilter] = useState<Filter>()
  const [moving,setMoving] = useState<ProcessSpec>()
  const movedControl = useRef<HTMLElement | null>(null)
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTableSectionElement>(null)
  const anchor = useRef<{index:number; before:Pick<ProcessSpec,'id'|'selected'>[]; after:Set<string>}>(undefined)
  useEffect(()=>{ anchor.current=undefined },[filter,sort,locked,run?.id])
  useEffect(()=>{
    // App shortcuts run on document first. A custom binding takes precedence over local find.
    function find(e:KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase()!=='f' || !filterTrigger.current || document.querySelector('[role="dialog"],.overlay,.menu,.chart-overlay')) return
      if (e.target!==search.current && e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]')) return
      e.preventDefault()
      if (search.current) {
        search.current.focus()
        search.current.select()
      } else setFilter(emptyFilter)
    }
    window.addEventListener('keydown',find)
    return ()=>window.removeEventListener('keydown',find)
  },[])
  useLayoutEffect(()=>{
    const control = movedControl.current
    if (!control) return
    movedControl.current=null
    control.focus({preventScroll:true})
    control.scrollIntoView({block:'nearest',inline:'nearest'})
  },[task.processes])
  const values = useMemo(()=>previewValues(task),[task.variables,task.input,task.name])
  const commands = useMemo(() => new Map(task.processes.map(p => {
    const {command,words} = previewCommand(p,task,windows,{summary:true,values})
    // Keep the part that distinguishes one bundled implementation from another visible.
    const script = p.command === '{{node}}' && p.args[0]?.match(/^\{\{examples\}\}[/\\]([\w.-]+\.cjs)$/)
    const short = script ? [script[1],...words.slice(2).map(word=>word.text)].join(' ') : command
    return [p.id,{command,short,text:(p.name+' '+short).toLowerCase()}]
  })),[task.processes,values,windows])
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
  const words = filter?.query.toLowerCase().match(/\S+/g)
  const filtered = !!filter && (!!words || filter.status!=='all')
  const visible = filtered ? rows.filter(({p,saved,changed,errors})=>{
    if (words && !words.every(word=>commands.get(p.id)?.text.includes(word))) return false
    switch (filter.status) {
      case 'selected': return p.selected
      case 'unselected': return !p.selected
      case 'changed': return changed
      case 'failed': return errors>0
      case 'passed': return !changed && saved?.complete
      case 'partial': return !isLive && !changed && !errors && !!saved?.samples.length && !saved.complete
      case 'unrun': return !saved?.samples.length && !(isLive && p.selected)
      case 'all': return true
    }
  }) : rows
  // A search jump must not leave its destination hidden behind a local filter.
  if (filtered && revealProcess && !visible.some(row=>row.p.id===revealProcess)) setFilter(undefined)
  const checked = visible.filter(row=>row.p.selected).length
  const hidden = selectedCount-checked
  const all = checked===visible.length
  function selectOnly(list:ProcessSpec[]) {
    anchor.current=undefined
    actions.select(new Set(list.map(p=>p.id)))
  }
  function focusRow(index:number,check:boolean) {
    body.current?.rows[index]?.querySelector<HTMLButtonElement>(check ? '.check' : '.process-name')?.focus()
  }
  function selectVisible(include:(p:ProcessSpec,i:number)=>boolean) {
    anchor.current=undefined
    const ids = new Set(selectedProcesses.map(p=>p.id))
    visible.forEach(({p},i)=>{
      if (include(p,i)) ids.add(p.id)
      else ids.delete(p.id)
    })
    if (filter?.status==='selected' || filter?.status==='unselected') {
      // A range can remove several neighbors, or the entire filtered table.
      const index=document.activeElement?.closest('tr')?.sectionRowIndex ?? 0
      const remains=({p}:typeof visible[number])=>ids.has(p.id)===p.selected
      const next=visible.findIndex((row,i)=>i>=index && remains(row))
      const neighbor=next<0 ? visible.findLastIndex(remains) : next
      if (neighbor>=0) focusRow(neighbor,true)
      else search.current?.focus()
    }
    actions.select(ids)
    return ids
  }
  function setRange(end:number,start=end) {
    // Restore the original checkmarks when shortening a range. Undo or a different
    // set of visible rows starts a new range instead of applying stale choices.
    const prior=anchor.current
    const extend=prior && prior.before.length===visible.length &&
      visible.every(({p},i)=>p.id===prior.before[i].id && p.selected===prior.after.has(p.id))
    const index=extend ? prior.index : start
    const before=extend ? prior.before : visible.map(({p})=>({id:p.id,selected:p.selected}))
    const low=Math.min(index,end), high=Math.max(index,end)
    const after=selectVisible((_,i)=>i>=low && i<=high ? !before[index].selected : before[i].selected)
    anchor.current={index,before,after}
  }
  function move(p:ProcessSpec,index:number,select=false) {
    if (readOnly || locked || index<0 || index>=processes.length) return
    if (!moving && document.activeElement instanceof HTMLElement) movedControl.current=document.activeElement
    setMoving(undefined)
    anchor.current=undefined
    if (filtered) setFilter(undefined)
    order(null)
    actions.move(p.id,index-processes.indexOf(p),select)
  }
  function rowKeys(e:ReactKeyboardEvent<HTMLTableRowElement>,i:number) {
    if (e.defaultPrevented || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey ||
      !(e.target instanceof HTMLElement) || !e.target.matches('.check,.process-name')) return
    const check=e.target.matches('.check')
    if (check && (readOnly || locked)) return
    const step=e.key==='ArrowUp' ? -1 : e.key==='ArrowDown' ? 1 : 0
    if (e.altKey) {
      if (!step || e.shiftKey || readOnly || locked || filtered || sort) return
      e.preventDefault()
      move(visible[i].p,i+step)
      return
    }
    if (e.key==='Escape' && filter) {
      e.preventDefault()
      search.current?.focus()
      return
    }
    if (check && e.shiftKey && (e.key===' ' || e.key==='Enter')) {
      e.preventDefault()
      if (!e.repeat) setRange(i)
      return
    }
    const next=e.key==='Home' ? 0 : e.key==='End' ? visible.length-1 : step ? i+step : undefined
    if (next===undefined) return
    e.preventDefault()
    if (next===i || !visible[next]) return
    focusRow(next,check)
    if (check && e.shiftKey) setRange(next,i)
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
            ...(filtered ? [{name:'Invert shown selection',action:()=>selectVisible(p=>!p.selected),disabled:!visible.length}] : []),
            {name:'Select all processes',action:()=>selectOnly(processes),disabled:selectedCount===processes.length,divider:filtered},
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
      {changes?.changed && run ? <span className="command-note">
        <button type="button" className="link" onClick={()=>reviewChanges(run.id)} aria-label="Review setup changes"
          title="Review changes since this run" disabled={locked}>Configuration changed</button>. Showing the{' '}
        <button className="link" onClick={()=>viewSavedRun(run.id)} aria-label="View saved run">saved run<ChevronRight size={13}/></button>
      </span> : !!processes.length && task.options.iterations>1 && <span className="command-note">Commands show iteration 1</span>}
      <span className="grow"/>
      {!!processes.length && <button type="button" className="icon-button process-filter-toggle" ref={filterTrigger}
        aria-label="Filter processes" title="Filter by name, command or status" aria-expanded={!!filter} onClick={()=>setFilter(filter ? undefined : emptyFilter)}>
        <ListFilter size={17}/>
      </button>}
      {!readOnly && !!processes.length && <IconButton icon={ClipboardPaste} label="Paste commands" onClick={actions.paste} disabled={locked}/>}
      {!readOnly && <Button icon={Plus} size="sm" onClick={() => actions.edit()} disabled={locked}>Add process</Button>}
    </div>
    {!readOnly && !locked && reference && (selectedCount===1 || (previous.length>0 && previous[0].id!==reference.id) ||
      visible.find(row=>row.p.selected)?.p!==reference) &&
      <p className="selection-note" role="status">Output reference · <strong>{reference.name}</strong>
        {selectedCount===1 && ' · Select another process to compare output.'}</p>}
    {filter && <div className="process-filters" onKeyDown={e=>{
      if (e.key!=='Escape' || e.nativeEvent.isComposing) return
      e.preventDefault()
      setFilter(undefined)
      filterTrigger.current?.focus()
    }}>
      <div className="search-field"><Search size={16}/><input autoFocus ref={search} aria-label="Find processes" placeholder="Name or command…"
        aria-description="Find words in names and command previews. Enter focuses the first match." spellCheck={false}
        value={filter.query} onChange={e=>setFilter({...filter,query:e.target.value})} onKeyDown={e=>{
          if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || !visible.length) return
          if (e.key!=='Enter' && (e.shiftKey || (e.key!=='ArrowDown' && e.key!=='ArrowUp'))) return
          e.preventDefault()
          focusRow(e.key==='ArrowUp' || e.shiftKey ? visible.length-1 : 0,false)
        }}/></div>
      {readOnly ? <Select label="Process status" value={filter.status==='selected' || filter.status==='unselected' || filter.status==='changed' ? 'all' : filter.status}
        set={status=>setFilter({...filter,status})} options={{all:'All processes',...resultFilters}}/> :
        <Select label="Process status" value={filter.status} set={status=>setFilter({...filter,status})} options={processFilters}/>}
      <div className="filter-actions">
        <span className="muted" aria-live="polite">{visible.length} shown{!readOnly && hidden>0 && <> · <button type="button" className="link"
          title="Show all selected processes" onClick={()=>{ setFilter({...emptyFilter,status:'selected'}); search.current?.focus() }}>
          {hidden} selected outside filters</button></>}</span>
        {!readOnly && <Button size="sm" disabled={locked || !visible.length || (all && !hidden)}
          onClick={()=>{ search.current?.focus(); selectOnly(visible.map(r=>r.p)) }}>Select only matches</Button>}
        <IconButton icon={X} label="Clear process filters" disabled={!filtered} onClick={()=>{ setFilter(emptyFilter); search.current?.focus() }}/>
      </div>
    </div>}
    {!processes.length ? <div className="empty"><SquareTerminal size={30}/><h3>Add your first process</h3><p>Choose a program and its arguments, then add another implementation to compare.</p></div> :
    !visible.length ? <div className="empty"><h3>No matching processes</h3><p>Try another name, command or status, or clear the filters.</p></div> :
    <table className={`process-table ${readOnly ? 'report-table' : ''}`}
      aria-description={readOnly || locked ? 'Use arrow keys, Home or End to focus a process.' :
        'Use arrows, Home or End to move focus. Shift-click or Shift+Space extends the last checkbox change.'}>
      <colgroup>{!readOnly && <col className="col-choose"/>}<col className="col-name"/><col className="col-time"/>{fastest !== undefined && <col className="col-relative"/>}<col className="col-memory"/><col className="col-cpu"/><col className="col-state"/><col className="col-tools"/></colgroup>
      <thead><tr>
        {!readOnly && <th><Checkbox label={filtered ? 'Select shown processes' : 'Select all processes'} value={all} mixed={!all && checked > 0} disabled={locked}
          onChange={v => selectVisible(()=>v)}/></th>}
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
      <tbody ref={body}>{visible.map(({ p, time, memory, cpu, errors, measured, saved, changed, ranked },i) => {
        const running = isLive && active?.processId === p.id
        const first = processes[0] === p
        const last = processes.at(-1) === p
        const hasSamples = !!saved?.samples.length
        const inspect = () => hasSamples && actions.inspect(saved.spec, saved.firstError)
        const inspectRow = hasSamples && !changed
        const open = () => inspectRow ? inspect() : !readOnly && !locked && actions.edit(p)
        return <tr key={p.id} className={`${!p.selected ? 'muted-row' : ''} ${running ? 'running' : ''} ${errors ? 'has-errors' : ''}`}
          onClick={open} onKeyDown={e=>rowKeys(e,i)}>
          {!readOnly && <td onClick={e=>e.stopPropagation()} title="Shift-click or press Shift+Space to extend the last checkbox change"
            onClickCapture={e=>{
              if (!e.shiftKey || locked || !(e.target instanceof Element) || !e.target.closest('.check')) return
              e.stopPropagation()
              setRange(i)
            }}>
            <Checkbox value={p.selected} label={'Select ' + p.name} disabled={locked} onChange={()=>{
              anchor.current=undefined
              setRange(i)
            }}/>
          </td>}
          <td><button type="button" className="process-name" data-process={p.id} aria-label={(inspectRow ? 'Inspect ' : 'Edit ') + p.name}
            aria-description={reference===p ? 'Output reference' : undefined} aria-disabled={!inspectRow && (readOnly || locked) || undefined}
            onClick={e => { e.stopPropagation(); open() }}>
            {p===reference ? <span className="output-reference" title="Output reference for Matches first process"><Dot color={p.color}/></span> : <Dot color={p.color}/>}
            <span><b className="ellipsis" title={p.name}>{p.name}</b>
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
              {name:'Create variants',icon:Rows3,action:()=>actions.variants(p),disabled:locked},
              {name:'Select only this process',icon:SquareCheck,action:()=>{
                if (filter?.status==='unselected') search.current?.focus()
                selectOnly([p])
              },disabled:locked || (p.selected && selectedCount===1),divider:true},
              reference || comparesOutput(task) || comparesOutput(p) ?
                {name:'Set as output reference',icon:ArrowUpToLine,action:()=>move(p,0,true),
                  disabled:locked || p===reference,note:'Select and move to the top'} :
                {name:'Move to top',icon:ArrowUpToLine,action:()=>move(p,0),disabled:locked || first},
              {name:'Move to position…',icon:ArrowDownUp,action:()=>setMoving(p),disabled:locked || processes.length<2,divider:true},
              ...(!filtered && !sort ? [
                {name:'Move up',icon:ArrowUp,action:()=>move(p,i-1),disabled:locked || first},
                {name:'Move down',icon:ArrowDown,action:()=>move(p,i+1),disabled:locked || last}
              ] : []),
              {name:'Delete process',icon:Trash2,action:()=>actions.remove(p),danger:true,divider:true,disabled:locked}
            ]}/></div>}</td>
        </tr>
      })}</tbody>
    </table>}
    {moving && !readOnly && !locked && processes.includes(moving) && <MoveProcess item={moving} processes={processes}
      reference={reference} resetView={filtered || !!sort} close={()=>setMoving(undefined)} move={index=>move(moving,index)}/>}
  </section>
}
