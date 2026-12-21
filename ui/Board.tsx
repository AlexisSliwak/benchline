import { useEffect, useState } from 'react'
import { ArrowLeftRight, ChevronDown, ChevronRight, CircleAlert, CircleDot, Copy, Download, Ellipsis, Flame, History, ListChecks, Play, Plus, Repeat2, RotateCw, SlidersHorizontal, Square, SquareTerminal, Tag, Timer, Trash2, X } from 'lucide-react'
import type { View } from '../shared/preferences'
import { checks, selected, type Active, type Run, type RunInfo, type Task } from '../shared/model'
import { previewCommand } from '../shared/command'
import { amount, Button, dateTime, Dot, elapsed, IconButton, label, Menu, Status } from './kit'
import { Chart } from './Chart'
import { InputBreakdown } from './InputBreakdown'
import { ExportMenu, nameOf } from './History'
import { ProcessTable, type ProcessActions } from './Processes'

type BoardActions = {
  edit: () => void
  run: () => void
  label: () => void
  stop: () => void
  duplicate: () => void
  remove: () => void
  history: () => void
  report: (id: string) => void
  compare: (id: string) => void
  exportTask: () => void
  exportFile: (id: string, format: 'csv' | 'json') => void
}
function Metadata({ task, edit }: { task: Task; edit?: () => void }) {
  const { iterations, warmups, timeoutMs } = task.options
  const count = task.checks.length + selected(task).reduce((n,p) => p.checks.length + n,0)
  const timeout = timeoutMs >= 1000 ? timeoutMs / 1000 + 's' : timeoutMs + 'ms'
  return <div className="metadata" onClick={edit} title={edit ? 'Configure this benchmark' : undefined}>
    <span><Repeat2/>{label(iterations,'iteration')}</span><i/>
    <span><Flame/>{label(warmups,'warmup')}</span><i/>
    <span><Timer/>{timeout} timeout</span>
    {count > 0 && <><i/><span><ListChecks/>{label(count,'check')}</span></>}
  </div>
}
function ProgressBar({ run, active }: { run: Run; active: Active | null }) {
  const [,refresh] = useState(0)
  useEffect(() => { const t = setInterval(() => refresh(n => n+1),500); return () => clearInterval(t) },[])
  const p = run.task.processes.find(p => p.id === active?.processId)
  return <div className="progress-box">
    <div className="row"><span className="pulse"/><strong className="ellipsis">{p?.name || 'Starting'}</strong>
      {active && <span>{active.warmup ? 'Warmup' : 'Iteration'} {active.iteration} of {active.warmup ? run.task.options.warmups : run.iterations}</span>}
      <span className="grow"/><span>{elapsed(Date.now() - run.startedAt)}</span><b>{run.completed} / {run.total}</b></div>
    <progress aria-label="Benchmark progress" value={run.completed} max={run.total}/>
  </div>
}
function RunNotice({ run, inspect }: { run: Run; inspect: ProcessActions['inspect'] }) {
  const [hidden, set] = useState('')
  const error = run.samples.findLast(s => s.errors.length > 0)
  const spec = run.task.processes.find(p => p.id === error?.processId)
  const key = run.id + '-' + run.failed
  if (hidden === key || (!error && !run.error && run.state !== 'stopped')) return null
  return <div className={`run-notice ${error || run.error ? 'failed' : ''}`} role="alert">
    <CircleAlert size={18}/>
    <div><strong>{run.error || (run.state === 'stopped' ? 'Benchmark stopped' : run.state === 'running' ? 'Benchmark continuing' : 'Completed') + (run.failed ? ' · ' + label(run.failed,'failed execution') : '')}</strong>
      {error && spec ? <p>{spec.name} · {error.warmup ? 'Warmup' : 'Iteration'} {error.iteration} · {error.errors[0]}</p>
        : !run.error && <p>{run.completed} of {run.total} executions saved in history.</p>}</div>
    {error && spec && <Button look="quiet" size="sm" onClick={() => inspect(spec,error)}>Inspect error <ChevronRight size={14}/></Button>}
    <IconButton label="Dismiss notice" icon={X} size={15} onClick={() => set(key)}/>
  </div>
}

function RunFacts({ run }: {run: Run}) {
  const { task, machine } = run
  const order = { rotate:'Round robin', grouped:'Grouped by process',random:'Shuffled each iteration' }[task.options.order]
  const input = task.input.type === 'none' ? 'None' : task.input.type === 'text' ? 'Shared text' : task.input.value
  const cpu = machine.cpu + ' · ' + machine.cores + ' logical cores'
  return <details className="panel snapshot facts">
    <summary>Run configuration &amp; machine</summary>
    <div className="facts-body">
      <div><h3>Recorded environment</h3>
        <dl>{[['Operating system',machine.platform + ' · ' + machine.arch],['Processor',cpu],['Memory',amount(machine.ram)],
          ['Benchline',machine.version],['Run ID',run.id]].map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </div>
      <div><h3>Benchmark plan</h3>
        <dl>{[['Order',order],['Delay',task.options.delayMs + ' ms'],['Work units',String(task.options.units)],['Input',input],['Working directory',task.cwd || 'Home folder'],
          ['Task checks',task.checks.map(c=>checks[c.kind]).join(', ') || 'Exit codes only']].map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </div>
    </div>
    <div className="facts-programs"><h3>Selected commands · First iteration</h3>
      {selected(task).map(p=><div key={p.id}><b><Dot color={p.color}/>{p.name}</b>
        <code>{previewCommand(p,task,machine.platform.startsWith('Windows'),{summary:true}).command}</code></div>)}
    </div>
    <details><summary>Full configuration as JSON</summary><pre>{JSON.stringify({ machine,task },null,2)}</pre></details>
  </details>
}

export function Board({ task, run, history, actions: a, processes, locked, busy, report = false, active, native, chart, setChart, windows }: {
  windows: boolean
  chart?:View['chart']; setChart:(chart:View['chart'])=>void
  task: Task; run?: Run; history: RunInfo[]; actions: BoardActions; processes: ProcessActions
  locked: boolean; busy: boolean; report?: boolean; active: Active | null; native: boolean
}) {
  const running = run?.state === 'running'
  const canRun = !!selected(task).length && !busy
  const options = [
    {name:'Run with label',icon:Tag,action:a.label,disabled:!canRun},
    {name:'Task history',icon:History,action:a.history},
    {name:'Export task',icon:Download,action:a.exportTask},
    {name:'Duplicate task',icon:Copy,action:a.duplicate,divider:true},
    {name:'Delete task',icon:Trash2,danger:true,action:a.remove,disabled:locked}
  ]
  const picker = !run || running ? <span className="live-pill"><i className="pulse"/>Live</span> :
    <Menu label="Choose a saved run" align="left" className="run-picker" trigger={<><History size={14}/><span className="ellipsis">
      {report ? 'Saved run' : run.example ? 'Example run' : run.label || 'Latest run'}</span><ChevronDown size={13}/></>}
      items={[
        ...history.slice(0,8).map(r => ({name:nameOf(r),action:()=>a.report(r.id),active:r.id===run.id,note:r.failed ? label(r.failed,'failure') : undefined})),
        {name:'View all runs',icon:History,divider:true,action:a.history},
        {name:'Compare runs',icon:ArrowLeftRight,action:()=>a.compare(run.id)},
        {name:'Export CSV',icon:Download,action:()=>a.exportFile(run.id,'csv')},
        {name:'Export JSON',icon:Download,action:()=>a.exportFile(run.id,'json')}
      ]}/>
  const changed = run && !report && !running && JSON.stringify({...task,processes:task.processes.map(({selected:_selected,...p})=>p)}) !==
    JSON.stringify({...run.task,processes:run.task.processes.map(({selected:_selected,...p})=>p)})
  return <>
    <header className="page-head">
      <div>
        <div className="name-line"><h1 title={task.name}>{task.name}</h1>
          {!report && <Menu className="icon-button more-task" label="Task options" align="left" trigger={<Ellipsis size={20}/>} items={options}/>}
        </div>
        <Metadata task={task} edit={!report && !locked ? a.edit : undefined}/>
      </div>
      <div className="head-actions">{report && run ? <>
        <Button icon={ArrowLeftRight} onClick={() => a.compare(run.id)}>Compare</Button>
        <ExportMenu id={run.id} onExport={a.exportFile}/>
        <Button icon={RotateCw} look="primary" disabled={busy} onClick={a.run}>Run again</Button>
      </> : <>
        <Button icon={SlidersHorizontal} size="lg" onClick={a.edit} disabled={locked}>Configure</Button>
        {running ? <Button className="stop" size="lg" onClick={a.stop}><Square fill="currentColor" size={13}/>Stop benchmark</Button>
          : <Button className="run-button" look="primary" size="lg" disabled={!canRun}
              title={canRun ? 'Run selected processes' : busy ? 'Another benchmark is running' : 'Select processes to run'} onClick={a.run}>
            <Play fill="currentColor" size={15}/>Run benchmark</Button>}
      </>}</div>
    </header>
    {report && run && <div className="report-strip">
      <Status run={run}/><i/><span>{dateTime(run.startedAt, true)}</span>{run.label && <><i/><span className="ellipsis">{run.label}</span></>}
      <i/><span>{run.completed} / {run.total} executions</span><span className="grow"/>
      <Button look="quiet" size="sm" icon={Trash2} onClick={a.remove}>Delete run</Button>
    </div>}
    {!native && !report && <div className="info-box"><CircleAlert size={17}/>Native measurements unavailable. New runs will record elapsed time, exit codes and output only.</div>}
    {changed && <div className="info-box"><CircleDot size={16}/>Configuration changed. Charts and measurements refer to the saved run.</div>}
    {running && run && <ProgressBar run={run} active={active}/>}
    {run && <RunNotice run={run} inspect={processes.inspect}/>}
    {run ? <Chart run={run} inspect={processes.inspect} picker={picker} chart={chart} setChart={setChart}/> :
      <section className="panel empty first-run"><SquareTerminal size={32}/>
        <h2>{task.processes.length ? 'Ready for a benchmark' : 'Set up your first process'}</h2>
        <p>{task.processes.length ? 'Select the implementations to run. Their measurements will appear here.' : 'Add an executable, configure its arguments, and choose what to verify.'}</p>
        {!task.processes.length && <Button icon={Plus} look="primary" onClick={() => processes.edit()}>Add process</Button>}
      </section>}
    {(!!task.processes.length || !!run) && <ProcessTable task={task} run={run} locked={locked} readOnly={report} actions={processes} active={active} windows={windows}/>}
    {run && !running && run.task.variables.some(v => v.cycle) &&
      <InputBreakdown key={run.id} run={run} inspect={processes.inspect}/>}
    {report && run && <RunFacts run={run}/>}
  </>
}
