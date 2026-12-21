import { useMemo, useState } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronRight, CircleAlert, CircleCheck, Copy, Ellipsis, ListTree, LoaderCircle, Pencil, Plus, SquareTerminal, Trash2, Zap } from 'lucide-react'
import { selected, type Active, type ProcessSpec, type Run, type Sample, type Task } from '../shared/model'
import { previewCommand } from '../shared/command'
import { summarize } from '../shared/stats'
import { Button, Checkbox, Dot, Menu, fmt, label } from './kit'

export interface ProcessActions {
  edit(spec?: ProcessSpec): void
  duplicate(spec: ProcessSpec): void
  remove(spec: ProcessSpec): void
  toggle(ids: string[], value: boolean): void
  inspect(spec: ProcessSpec, sample?: Sample): void
  move(id: string, by: number): void
}
type Sort = 'name' | 'time' | 'memory' | 'cpu' | 'errors'
function overview(p: ProcessSpec, samples: Sample[]) {
  const time = summarize(samples, 'time')?.mean
  const cpu = summarize(samples, 'cpu')?.mean
  const memory = summarize(samples, 'memory')?.max
  const errors = samples.filter(s => s.errors.length)
  return { p, samples, name: p.name, time, cpu, memory, errors: errors.length, firstError: errors[0],
    measured: samples.filter(s => !s.warmup).length }
}
function value(n: number | undefined, unit: string, decimals = 1) {
  return n === undefined ? <span className="dim">—</span> : <>{fmt(n, decimals)}<span className="unit">{unit}</span></>
}
export function ProcessTable({ task, run, actions, locked, readOnly, active, windows }: {
  windows: boolean
  task: Task; run?: Run; actions: ProcessActions; locked?: boolean; readOnly?: boolean; active?: Active | null
}) {
  const [sort, order] = useState<{ key: Sort; desc: boolean } | null>(null)
  const commands = useMemo(() => new Map(task.processes.map(p => {
    const {command,words} = previewCommand(p,task,windows,{summary:true})
    // Keep the part that distinguishes one bundled implementation from another visible.
    const script = p.command === '{{node}}' && p.args[0]?.match(/^\{\{examples\}\}[/\\]([\w.-]+\.cjs)$/)
    const short = script ? [script[1],...words.slice(2).map(word=>word.text)].join(' ') : command
    return [p.id,{command,short}]
  })),[task,windows])
  const processes = readOnly ? selected(task) : task.processes
  const group = useMemo(() => {
    const map = new Map<string, Sample[]>()
    for (const s of run?.samples || []) {
      if (!map.has(s.processId)) map.set(s.processId, [])
      map.get(s.processId)!.push(s)
    }
    return map
  }, [run?.samples])
  const rows = processes.map(p => overview(p, group.get(p.id) || []))
  if (sort) rows.sort((a, b) => {
    const v = a[sort.key], w = b[sort.key]
    if (v === w) return 0
    if (v === undefined) return 1
    if (w === undefined) return -1
    return (v > w ? 1 : -1) * (sort.desc ? -1 : 1)
  })
  const fastest = Math.min(...rows.filter(row => !row.errors && row.measured === run?.iterations && row.time !== undefined).map(row => row.time!))
  const selectedCount = selected(task).length
  const all = selectedCount === processes.length
  const isLive = run?.state === 'running'
  const heading = (key: Sort, text: string) => {
    const Icon = sort?.key === key ? (sort.desc ? ArrowDown : ArrowUp) : ArrowDownUp
    return <button type="button" className={sort?.key === key ? 'sorted' : ''}
      title={'Sort by ' + text} onClick={() => order(sort?.key !== key ? {key,desc:false} : sort.desc ? null : {key,desc:true})}>
      {text}<Icon size={13}/></button>
  }
  return <section className="panel process-panel" aria-label="Processes">
    <div className="panel-heading process-heading">
      <h2>Processes</h2>
      <span className="selection-count">{readOnly ? label(processes.length, 'process', 'processes') : `${selectedCount} of ${processes.length} selected`}</span>
      <span className="grow"/>
      {!readOnly && <Button icon={Plus} size="sm" onClick={() => actions.edit()} disabled={locked}>Add process</Button>}
    </div>
    {!processes.length ? <div className="empty"><SquareTerminal size={30}/><h3>Add your first process</h3><p>Choose a program and its arguments, then add another implementation to compare.</p></div> :
    <table className={`process-table ${readOnly ? 'report-table' : ''}`}>
      <colgroup>{!readOnly && <col className="col-choose"/>}<col className="col-name"/><col className="col-time"/><col className="col-memory"/><col className="col-cpu"/><col className="col-state"/><col className="col-tools"/></colgroup>
      <thead><tr>
        {!readOnly && <th><Checkbox label="Select all processes" value={all} mixed={!all && selectedCount > 0} disabled={locked}
          onChange={v => actions.toggle(processes.map(p => p.id), v)}/></th>}
        <th>{heading('name', 'Process')}</th><th>{heading('time','Avg. time')}</th>
        <th>{heading('memory','Peak memory')}</th><th>{heading('cpu','Avg. CPU')}</th>
        <th>{heading('errors','Status')}</th><th/>
      </tr></thead>
      <tbody>{rows.map(({ p, time, memory, cpu, firstError, errors, samples, measured }) => {
        const running = isLive && active?.processId === p.id
        const first = processes.indexOf(p) === 0
        const last = processes.at(-1) === p
        const fastestRow = !isLive && !errors && time !== undefined && time === fastest && measured === run?.iterations && rows.filter(r => r.time !== undefined && !r.errors).length > 1
        const snapshot = run?.task.processes.find(r => r.id === p.id)
        const open = () => samples.length ? actions.inspect(snapshot || p, firstError) : !readOnly && !locked && actions.edit(p)
        return <tr key={p.id} className={`${!p.selected ? 'muted-row' : ''} ${running ? 'running' : ''} ${errors ? 'has-errors' : ''}`}
          onClick={open}>
          {!readOnly && <td onClick={e => e.stopPropagation()}><Checkbox value={p.selected} label={'Select ' + p.name} disabled={locked} onChange={v => actions.toggle([p.id],v)}/></td>}
          <td><button type="button" className="process-name" aria-label={(samples.length ? 'Inspect ' : 'Edit ') + p.name} onClick={e => { e.stopPropagation(); open() }}>
            <Dot color={p.color}/><span><b className="ellipsis">{p.name}</b>
              <code className="ellipsis" title={'First iteration · '+commands.get(p.id)?.command}>{commands.get(p.id)?.short}</code></span></button></td>
          <td className="number"><div className="time-cell"><span>{value(time,' ms',2)}</span>
            {fastestRow && <span className="fastest" title="Lowest mean time with no errors"><Zap size={12} fill="currentColor"/><span>Fastest</span></span>}</div></td>
          <td className="number">{value(memory,' MiB')}</td>
          <td className="number">{value(cpu,'%')}</td>
          <td>{errors ? <span className="status red" title={firstError?.errors.join('\n')}><CircleAlert size={15}/>{label(errors,'error')}</span>
            : running ? <span className="status live"><LoaderCircle className="spin" size={15}/>{active?.warmup ? 'Warming up' : 'Running'}</span>
            : measured === run?.iterations ? <span className="status good"><CircleCheck size={15}/>Passed</span>
            : <span className="status muted">{isLive && p.selected ? measured ? `${measured} / ${run.iterations}` : 'Queued' : samples.length ? 'Partial' : !p.selected || run ? 'Not run' : 'Ready'}</span>}</td>
          <td onClick={e => e.stopPropagation()}>{readOnly ? <button className="icon-button" onClick={open} aria-label={'Details for ' + p.name}><ChevronRight size={16}/></button> :
            <div className="process-actions">
            <Button icon={Pencil} look="quiet" size="sm" disabled={locked} aria-label={'Edit '+p.name+' setup'}
              title={'Edit '+p.name+' setup'} onClick={()=>actions.edit(p)}><span>Edit</span></Button>
            <Menu label={p.name + ' options'} className="icon-button" trigger={<Ellipsis size={18}/>} items={[
              {name:'Edit process',icon:Pencil,action:()=>actions.edit(p),disabled:locked},
              {name:'View samples',icon:ListTree,action:open,disabled:!samples.length},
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
