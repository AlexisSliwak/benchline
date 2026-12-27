import { useEffect, useState } from 'react'
import { ArrowUpRight, CircleAlert, Pause, Timer, Zap } from 'lucide-react'
import type { Active, PauseState, Run } from '../shared/model'
import { estimatedWork, type ProcessResults } from '../shared/stats'
import { Dot, elapsed, fmt, label } from './kit'
import type { ProcessActions } from './Processes'

type LiveProps = { run: Run; active: Active | null; pause: PauseState; stopping: boolean }

function estimateLabel(ms:number) {
  if (ms<1000) return '<1 s'
  const s=Math.round(ms/1000)
  if (s<60) return s+' s'
  if (s<3600) return Math.floor(s/60)+'m '+s%60+'s'
  return Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m'
}

function Progress({ run, active, pause, stopping, estimate }: LiveProps & {estimate?:number}) {
  const [, refresh] = useState(0)
  const paused=pause?.phase==='paused'
  useEffect(() => {
    if (paused) return
    const timer = setInterval(() => refresh(n => n + 1), 500)
    return () => clearInterval(timer)
  }, [paused])
  const activeTime=(paused ? pause.since : Date.now()) - run.startedAt - (run.pausedMs ?? 0)
  const process = run.task.processes.find(p => p.id === active?.processId)
  const remaining = run.total-run.completed
  const stage = stopping ? 'Stopping…' : !remaining ? 'Saving report…' :
    paused ? 'Ready to resume' : process?.name || (run.completed ? 'Between executions' : 'Starting')
  const detail = stopping ? 'Keeping completed samples' : !remaining ? '' : !active ? label(remaining,'execution')+' remaining' :
    active.warmup ? `Warmup ${active.iteration} of ${run.task.options.warmups}` : `Iteration ${active.iteration} of ${run.iterations}`
  return <section className="panel run-summary progress-box" aria-label="Active benchmark">
    <div className="summary-label" role="status">{paused ? <Pause size={15}/> : <i className="pulse"/>}
      {stopping || !remaining ? 'Finishing' : paused ? 'Paused' : pause ? 'Pausing after this execution' : 'Running'}</div>
    <div className="summary-main">
      <strong className="summary-value">{Math.floor(100 * run.completed / run.total)}<small>%</small></strong>
      <strong className="summary-name" title={stage}><span className="ellipsis">{stage}</span></strong>
      <span>{detail}</span>
    </div>
    <progress aria-label="Benchmark progress" value={run.completed} max={run.total}/>
    <div className="summary-stats">
      <span>Executions<b>{run.completed} / {run.total}</b></span>
      <span>{paused || run.pausedMs ? 'Active time' : 'Elapsed'}<b>{elapsed(Math.max(0,activeTime))}</b></span>
      {estimate!==undefined && <span title="Estimated from each process’s measured average and the delays between unfinished commands. Includes the current command in full. Excludes setup, checks, pauses and saving.">
        Est. work left<b>{estimateLabel(estimate)}</b>
      </span>}
      {run.failed > 0 && <span className="red">Failures<b>{run.failed}</b></span>}
    </div>
  </section>
}

export function RunSummary({ run, active, pause, stopping, results, inspect }: LiveProps & {
  results: ProcessResults; inspect: ProcessActions['inspect']
}) {
  if (run.state === 'running') return <Progress run={run} active={active} pause={pause} stopping={stopping}
    estimate={stopping ? undefined : estimatedWork(run,results)}/>
  const {ranking}=results
  const [first, second] = ranking
  if (!first) return <section className="panel run-summary unranked" aria-label="Run summary">
    <div className="summary-label"><CircleAlert size={16}/>No ranking</div>
    <div className="summary-main">
      <strong>{run.state === 'stopped' ? 'Run stopped' : run.error || run.state === 'interrupted' ? 'Run interrupted' : 'No complete timings'}</strong>
      <span>Rankings require a finished run and a full set of timings without errors.</span>
    </div>
    <div className="summary-stats">
      <span>Executions<b>{run.completed} / {run.total}</b></span>
      <span>Failures<b>{run.failed}</b></span>
    </div>
  </section>

  const { spec, time } = first
  const ties = ranking.filter(row => row.time.mean === time.mean)
  const tied = ties.length > 1
  const gap = second && !tied ? (1 - time.mean / second.time.mean) * 100 : 0
  const duration = time.mean >= 60000 ? [time.mean / 60000, 'min'] as const
    : time.mean >= 1000 ? [time.mean / 1000, 's'] as const : [time.mean, 'ms'] as const
  const mean = fmt(duration[0])
  const value = <strong className={'summary-value' + (mean.length > 5 ? ' long' : '')} title={fmt(time.mean) + ' ms'}>
    {mean}<small>{duration[1]}</small>
  </strong>
  if (tied) return <section className="panel run-summary" aria-label="Tied fastest average">
    <div className="summary-label"><Zap size={15}/>Fastest average</div>
    <div className="summary-main">{value}<strong>{label(ties.length,'process','processes')} tied</strong></div>
    <div className="summary-ties">{ties.map(({spec}) =>
      <button key={spec.id} onClick={() => inspect(spec)}><Dot color={spec.color}/><span className="ellipsis">{spec.name}</span><ArrowUpRight size={14}/></button>)}</div>
  </section>

  return <button type="button" className="panel run-summary timing" onClick={() => inspect(spec)}
    title={'Inspect ' + spec.name + ' samples'}>
    <span className="summary-label">{second ? <><Zap size={15} fill="currentColor"/>Fastest average</> : <><Timer size={15}/>Average time</>}
      <ArrowUpRight size={18}/></span>
    <span className="summary-main">
      {value}
      <strong className="summary-name"><Dot color={spec.color}/><span className="ellipsis">{spec.name}</span></strong>
      {second ? <span className="ellipsis" title={second.spec.name}>
        <em>{gap < .1 ? '<0.1' : fmt(gap, 1)}% less time</em> than {second.spec.name}
      </span> : <span>{run.processes === 1 ? label(time.count, 'measured iteration') : '1 of ' + run.processes + ' processes ranked'}</span>}
    </span>
    <span className="summary-stats">
      <span>Median<b>{fmt(time.median)} ms</b></span>
      <span>95th percentile<b>{fmt(time.p95)} ms</b></span>
      <span>Variation<b>{Number.isFinite(time.cv) ? fmt(time.cv) + '%' : '—'}</b></span>
    </span>
  </button>
}
