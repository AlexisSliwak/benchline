import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDot, Copy, Ellipsis, History, ListTree, LoaderCircle, Pencil, Plus, SquareTerminal, Trash2, Zap } from 'lucide-react'
import { selected, type Active, type ProcessSpec, type Run, type Sample, type Task } from '../shared/model'
import { previewCommand } from '../shared/command'
import { taskChanges } from '../shared/taskChanges'
import type { ProcessResults } from '../shared/stats'
import { relativeTime } from '../shared/relativeTime'
import { Button, Checkbox, Dot, Menu, fmt, label, lineColor } from './kit'

export interface ProcessActions {
  edit(spec?: ProcessSpec): void
  duplicate(spec: ProcessSpec): void
  remove(spec: ProcessSpec): void
  toggle(ids: string[], value: boolean): void
  inspect(spec: ProcessSpec, sample?: Sample): void
  move(id: string, by: number): void
}
type Sort = 'name' | 'time' | 'memory' | 'cpu' | 'errors'
function multiple(mean: number, baseline: number, name: string) {
  const relative = relativeTime(mean,baseline)
  const text = relative ? relative.bound + fmt(relative.ratio) + '×' : '—'
  const order = mean === baseline ? 'Tied with ' : mean < baseline ? 'Faster than ' : 'Slower than '
  return <span className={mean < baseline ? 'good' : undefined}
    title={order + name + (relative ? ` · ${text} its average time` : ' · Ratio unavailable')}>{text}</span>
}
function value(n: number | undefined, unit: string, decimals = 1) {
  if (n === undefined) return <span className="dim">—</span>
  const text = fmt(n, decimals)
  return <span title={text + unit}>{text}<span className="unit">{unit}</span></span>
}
export function ProcessTable({ task, run, results, viewSavedRun, actions, locked, readOnly, active, windows }: {
  results?: ProcessResults
  viewSavedRun: (id: string) => void
  windows: boolean
  task: Task; run?: Run; actions: ProcessActions; locked?: boolean; readOnly?: boolean; active?: Active | null
}) {
  const [sort, order] = useState<{ key: Sort; desc: boolean } | null>(null)
  const [choice, choose] = useState<{ run: string; process: string }>()
  const relativeHead = useRef<HTMLTableCellElement>(null)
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
    // The focused menu item is about to unmount.
    relativeHead.current?.querySelector('button')?.focus()
  }
  const selectedCount = selected(task).length
  const all = selectedCount === processes.length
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
      <span className="selection-count">{readOnly ? label(processes.length, 'process', 'processes') :
        `${selectedCount} of ${processes.length} selected${isLive ? '' : ' for next run'}`}</span>
      {changes?.changed && run ? <span className="command-note">Configuration changed. Showing the{' '}
        <button className="link" onClick={()=>viewSavedRun(run.id)} aria-label="View saved run">saved run<ChevronRight size={13}/></button>
      </span> : !!processes.length && task.options.iterations>1 && <span className="command-note">Commands show iteration 1</span>}
      <span className="grow"/>
      {!readOnly && <Button icon={Plus} size="sm" onClick={() => actions.edit()} disabled={locked}>Add process</Button>}
    </div>
    {!processes.length ? <div className="empty"><SquareTerminal size={30}/><h3>Add your first process</h3><p>Choose a program and its arguments, then add another implementation to compare.</p></div> :
    <table className={`process-table ${readOnly ? 'report-table' : ''}`}>
      <colgroup>{!readOnly && <col className="col-choose"/>}<col className="col-name"/><col className="col-time"/>{fastest !== undefined && <col className="col-relative"/>}<col className="col-memory"/><col className="col-cpu"/><col className="col-state"/><col className="col-tools"/></colgroup>
      <thead><tr>
        {!readOnly && <th><Checkbox label="Select all processes" value={all} mixed={!all && selectedCount > 0} disabled={locked}
          onChange={v => actions.toggle(processes.map(p => p.id), v)}/></th>}
        {heading('name','Process')}{heading('time','Avg. time')}
        {fastest !== undefined && <th scope="col" ref={relativeHead} aria-label={versus}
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
      <tbody>{rows.map(({ p, time, memory, cpu, errors, measured, saved, changed, ranked }) => {
        const running = isLive && active?.processId === p.id
        const first = processes[0] === p
        const last = processes.at(-1) === p
        const hasSamples = !!saved?.samples.length
        const inspect = () => hasSamples && actions.inspect(saved.spec, saved.firstError)
        const inspectRow = hasSamples && !changed
        const open = () => inspectRow ? inspect() : !readOnly && !locked && actions.edit(p)
        return <tr key={p.id} className={`${!p.selected ? 'muted-row' : ''} ${running ? 'running' : ''} ${errors ? 'has-errors' : ''}`}
          onClick={open}>
          {!readOnly && <td onClick={e => e.stopPropagation()}><Checkbox value={p.selected} label={'Select ' + p.name} disabled={locked} onChange={v => actions.toggle([p.id],v)}/></td>}
          <td><button type="button" className="process-name" aria-label={(inspectRow ? 'Inspect ' : 'Edit ') + p.name} onClick={e => { e.stopPropagation(); open() }}>
            <Dot color={p.color}/><span><b className="ellipsis">{p.name}</b>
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
          <td onClick={e => e.stopPropagation()}>{readOnly ? <button className="icon-button" onClick={open} aria-label={'Details for ' + p.name}><ChevronRight size={16}/></button> :
            <div className="process-actions">
            <Button icon={Pencil} look="quiet" size="sm" disabled={locked} aria-label={'Edit '+p.name+' setup'}
              title={'Edit '+p.name+' setup'} onClick={()=>actions.edit(p)}><span>Edit</span></Button>
            <Menu label={p.name + ' options'} className="icon-button" trigger={<Ellipsis size={18}/>} items={[
              {name:'Edit process',icon:Pencil,action:()=>actions.edit(p),disabled:locked},
              {name:changed ? 'View saved samples' : 'View samples',icon:ListTree,action:inspect,disabled:!hasSamples,
                note:saved && saved.spec.name !== p.name ? saved.spec.name : undefined},
              {name:'Duplicate process',icon:Copy,action:()=>actions.duplicate(p),disabled:locked},
              {name:'Move up',icon:ArrowUp,action:()=>actions.move(p.id,-1),disabled:locked || first,divider:true},
              {name:'Move down',icon:ArrowDown,action:()=>actions.move(p.id,1),disabled:locked || last},
              {name:'Delete process',icon:Trash2,action:()=>actions.remove(p),danger:true,divider:true,disabled:locked}
            ]}/></div>}</td>
        </tr>
      })}</tbody>
    </table>}
  </section>
}
