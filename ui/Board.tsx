import { memo, useMemo, type ReactNode } from 'react'
import { ArrowLeftRight, ChevronDown, CircleAlert, Copy, Download, Ellipsis, FileText, Flame, History, ListChecks, Pause, Pin, PinOff, Play, Plus, Repeat2, RotateCw, SlidersHorizontal, Square, SquareTerminal, Tag, Timer, Trash2, X } from 'lucide-react'
import { processResults } from '../shared/stats'
import type { View } from '../shared/preferences'
import { checks, selected, type Active, type BundledPaths, type PauseState, type Run, type RunInfo, type Task } from '../shared/model'
import { previewCommand } from '../shared/command'
import { executionLimitError } from '../shared/validate'
import { amount, Button, dateTime, Disclosure, Dot, elapsed, IconButton, Json, label, Menu, Status } from './kit'
import { RunNotice } from './RunNotice'
import { RunSummary } from './RunSummary'
import { RunOnce } from './RunOnce'
import { Chart } from './Chart'
import { InputBreakdown } from './InputBreakdown'
import { baselineItem, ExportMenu, nameOf } from './History'
import { ProcessTable, type ProcessActions } from './Processes'

type BoardActions = {
  edit: () => void
  run: () => void
  label: () => void
  review: (changesFrom?: string) => void
  trial: () => void
  stop?: () => void
  setPaused: (value: boolean) => void
  duplicate: () => void
  pin: () => void
  pinned: boolean
  remove: () => void
  history: () => void
  report: (id: string) => void
  compare: (id: string) => void
  baseline?: RunInfo
  toggleBaseline: (run: RunInfo) => void
  exportTask: () => void
  shareRun: (run: Run) => void
  exportFile: (id: string, format: 'csv' | 'json') => void
}
function Metadata({ task, edit }: { task: Task; edit?: () => void }) {
  const { iterations, warmups, timeoutMs } = task.options
  const count = task.checks.length + selected(task).reduce((n,p) => p.checks.length + n,0)
  const timeout = timeoutMs % 3600000 === 0 ? timeoutMs / 3600000 + 'h' :
    timeoutMs % 60000 === 0 ? timeoutMs / 60000 + 'm' : timeoutMs >= 1000 ? timeoutMs / 1000 + 's' : timeoutMs + 'ms'
  const Tag = edit ? 'button' : 'div'
  return <Tag className="metadata" onClick={edit} title={edit ? 'Configure this benchmark' : undefined}>
    <span><Repeat2/>{label(iterations,'iteration')}</span><i/>
    <span><Flame/>{label(warmups,'warmup')}</span><i/>
    <span><Timer/>{timeout} timeout</span>
    {count > 0 && <><i/><span><ListChecks/>{label(count,'check')}</span></>}
  </Tag>
}

const RunFacts = memo(function RunFacts({ run }: {run: Run}) {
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
          ['Task checks',task.checks.map(c=>checks[c.kind]).join(', ') || 'Exit codes only'],
          ...(run.pausedMs ? [['Time paused',elapsed(run.pausedMs)]] : [])].map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </div>
    </div>
    <div className="facts-programs"><h3>Selected commands · First iteration</h3>
      {selected(task).map(p=><div key={p.id}><b><Dot color={p.color}/>{p.name}</b>
        <code>{previewCommand(p,task,machine.platform.startsWith('Windows'),{summary:true}).command}</code></div>)}
    </div>
    <Disclosure title="Full configuration as JSON">{() => <Json value={{ machine,task }}/>}</Disclosure>
  </details>
})

export function Board({ task, run, history, actions: a, processes, locked, busy, report = false, active, pause, native, chart, setChart, runShortcut, windows, paths, opening, revealProcess }: {
  pause: PauseState; paths: BundledPaths
  opening: ReactNode; revealProcess?: string
  runShortcut: string
  windows: boolean
  chart?:View['chart']; setChart:(chart:View['chart'])=>void
  task: Task; run?: Run; history: RunInfo[]; actions: BoardActions; processes: ProcessActions
  locked: boolean; busy: boolean; report?: boolean; active: Active | null; native: boolean
}) {
  const results = useMemo(() => run && processResults(run), [run])
  const running = run?.state === 'running'
  const count = selected(task).length
  const total = count*(task.options.iterations+task.options.warmups)
  const limit = executionLimitError(total)
  const canRun = !!count && !busy && !limit
  const options = [
    {name:'Run with label',icon:Tag,action:a.label,disabled:!canRun},
    {name:'Task history',icon:History,action:a.history},
    {name:a.pinned ? 'Unpin task' : 'Pin task',icon:a.pinned ? PinOff : Pin,action:a.pin},
    {name:'Export task',icon:Download,action:a.exportTask},
    {name:'Duplicate task',icon:Copy,action:a.duplicate,divider:true},
    {name:'Delete task',icon:Trash2,danger:true,action:a.remove,disabled:locked}
  ]
  const paused=pause?.phase==='paused'
  const saved = a.baseline
  const against = saved && saved.id!==run?.id
  const compareTitle = against ? 'Compare with saved baseline · '+nameOf(saved) : 'Compare runs'
  const picker = !run || running ? <span className="live-pill">{paused ? <><Pause size={13}/>Paused</> : <><i className="pulse"/>Live</>}</span> :
    <div className="run-access"><Menu label="Choose a saved run" align="left" className="run-picker"
      description={saved?.id===run.id ? 'Saved baseline' : undefined}
      trigger={<>{saved?.id===run.id ? <Pin size={14}/> : <History size={14}/>}<span className="ellipsis">
      {report ? 'Saved run' : run.example ? 'Example run' : run.label || 'Latest run'}</span><ChevronDown size={13}/></>}
      items={[
        ...history.slice(0,8).map(r => ({name:nameOf(r),action:()=>a.report(r.id),active:r.id===run.id,icon:r.id===saved?.id ? Pin : undefined,
          note:r.failed ? label(r.failed,'failure') : undefined})),
        {name:'View all runs',icon:History,divider:true,action:a.history},
        {name:against ? 'Compare with saved baseline' : 'Compare runs',icon:ArrowLeftRight,note:against ? 'A · '+nameOf(saved) : undefined,action:()=>a.compare(run.id)},
        baselineItem(run,saved,a.toggleBaseline),
        {name:'Share Markdown summary',icon:FileText,action:()=>a.shareRun(run)},
        {name:'Export CSV',icon:Download,action:()=>a.exportFile(run.id,'csv')},
        {name:'Export JSON',icon:Download,action:()=>a.exportFile(run.id,'json')}
      ]}/>
      {against && !report && <IconButton label="Compare with saved baseline" icon={ArrowLeftRight} size={15} title={compareTitle} onClick={()=>a.compare(run.id)}/>}
    </div>
  return <>
    <header className="page-head">
      <div>
        <div className="name-line"><h1 title={task.name}>{task.name}</h1>
          {!report && <Menu className="icon-button more-task" label="Task options" align="left" trigger={<Ellipsis size={20}/>} items={options}/>}
        </div>
        <Metadata task={task} edit={!report && !locked ? a.edit : undefined}/>
      </div>
      <div className="head-actions">{report && run ? <>
        <Button icon={ArrowLeftRight} title={compareTitle} onClick={() => a.compare(run.id)}>Compare</Button>
        <ExportMenu id={run.id} onExport={a.exportFile} onShare={()=>a.shareRun(run)}/>
        <Button icon={RotateCw} look="primary" disabled={!canRun} title={limit} onClick={a.run}>Run again</Button>
      </> : <>
        {running ? <Button icon={paused ? Play : pause ? X : Pause} size="lg" onClick={()=>a.setPaused(!pause)}
          aria-label={paused ? 'Resume benchmark' : pause ? 'Cancel pause' : 'Pause benchmark'}
          title={paused ? 'Continue with the next execution' : pause ? 'Keep running after this execution' : 'Pause before the next execution'}
          disabled={!a.stop || run.completed+Number(!!active)>=run.total}>{paused ? 'Resume' : pause ? 'Cancel pause' : 'Pause'}</Button> :
          <Button icon={SlidersHorizontal} size="lg" onClick={a.edit} disabled={locked}>Configure</Button>}
        {!running && <RunOnce key={task.id} task={task} windows={windows} paths={paths} disabled={busy || !count} edit={spec=>processes.edit(spec)}/>}
        {running ? <Button className="stop" size="lg" disabled={!a.stop || run.completed===run.total} onClick={a.stop}>
          <Square fill="currentColor" size={13}/>{!a.stop ? 'Stopping…' : run.completed===run.total ? 'Finishing…' : 'Stop benchmark'}</Button>
          : <div className="run-controls"><Button className="run-button" look="primary" size="lg" disabled={!canRun}
              title={canRun ? 'Run selected processes' : busy ? 'Another benchmark is running' : limit || 'Select processes to run'} onClick={a.run}>
            <Play fill="currentColor" size={15}/>Run benchmark<kbd aria-hidden>{runShortcut}</kbd></Button>
            <Menu className="button primary lg run-options" label="Run options" trigger={<ChevronDown size={16}/>} disabled={locked}
              items={[{name:'Review run plan',icon:ListChecks,action:a.review},
                {name:'Run one iteration',icon:Repeat2,action:a.trial,disabled:busy || !count},
                {name:'Run with label',icon:Tag,action:a.label,disabled:!canRun}]}/>
          </div>}
      </>}</div>
    </header>
    {report && run && <div className="report-strip">
      <Status run={run}/><i/><span>{dateTime(run.startedAt, true)}</span>{run.label && <><i/><span className="ellipsis">{run.label}</span></>}
      <i/><span>{run.completed} / {run.total} executions</span><span className="grow"/>
      <Button look="quiet" size="sm" icon={Copy} onClick={a.duplicate} title="Review a new task with the recorded settings">Create task from run</Button>
      <Button look="quiet" size="sm" icon={Trash2} onClick={a.remove}>Delete run</Button>
    </div>}
    {!native && !report && <div className="info-box"><CircleAlert size={17}/>Native measurements unavailable. New runs will record elapsed time, exit codes and output only.</div>}
    {!report && !locked && limit && <div className="run-notice" role="alert">
      <CircleAlert size={17}/><div>This selection needs {total.toLocaleString('en-US')} executions. {limit}</div>
      <Button size="sm" onClick={a.edit}>Adjust run plan</Button>
    </div>}

    {run && <RunNotice key={'notice-'+run.id} run={run} inspect={processes.inspect} paused={paused}/>}
    {run && results ? <div className="results-grid">
      <Chart key={run.id} run={run} inspect={processes.inspect} picker={picker} chart={chart} setChart={setChart}/>
      <RunSummary run={run} active={active} pause={pause} stopping={!a.stop} results={results} inspect={processes.inspect}/>
    </div> : opening ||
      <section className="panel empty first-run"><SquareTerminal size={32}/>
        <h2>{task.processes.length ? 'Ready for a benchmark' : 'Set up your first process'}</h2>
        <p>{task.processes.length ? 'Select the implementations to run. Their measurements will appear here.' : 'Add an executable, configure its arguments, and choose what to verify.'}</p>
        {!task.processes.length && <div className="button-row">
          <Button icon={Plus} look="primary" onClick={() => processes.edit()}>Add process</Button>
          <Button onClick={processes.paste}>Paste commands</Button>
        </div>}
      </section>}
    {(!!task.processes.length || !!run) && <ProcessTable key={'processes-'+task.id} task={task} run={run} results={results} viewSavedRun={a.report} reviewChanges={a.review}
      locked={locked} readOnly={report} actions={processes} active={active} windows={windows} revealProcess={revealProcess}/>}
    {run && !running && run.task.variables.some(v => v.cycle) &&
      <InputBreakdown key={'inputs-'+run.id} run={run} inspect={processes.inspect}/>}
    {report && run && <RunFacts run={run}/>}
  </>
}
