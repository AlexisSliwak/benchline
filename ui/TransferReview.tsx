import { memo } from 'react'
import type { RunInfo } from '../shared/model'
import { channels, type BackupReview, type Channel, type ReportReview } from '../shared/services'
import { reportState, reviewName } from '../shared/transfer'
import { amount, label } from './kit'
import './transfer-review.css'

function started(at:number|null) {
  if (at===null) return 'None'
  const date=new Date(at)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  return <time dateTime={date.toISOString()}>{date.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'})}</time>
}

export const WorkspaceOverview=memo(function WorkspaceOverview({history,tasks}:{history:RunInfo[]; tasks:number}) {
  const examples=history.reduce((count,run)=>count+Number(!!run.example),0)
  return <p className="hint"><strong>{label(tasks,'task')} · {label(history.length-examples,'saved run')} · {label(examples,'example')}</strong><br/>
    Backups include saved tasks, preferences, history, session layout and retained output files. Commands, environment values and results are stored in plain text. Keep backups private.</p>
})

type RestoreProps={review:BackupReview; history:RunInfo[]; tasks:number; channel:Channel}

function Change({title,tasks=0,runs=0,names=[]}:{title:'Removed'|'Replaced'|'Added'; tasks?:number; runs?:number; names?:string[]}) {
  if (!tasks && !runs) return null
  const counts=[tasks && label(tasks,'task'),runs && label(runs,'history entry','history entries')].filter(Boolean).join(' · ')
  const more=tasks+runs-names.length
  return <div><dt className={title==='Added'?undefined:'red'}>{title}</dt><dd>
    {names.length>0 && tasks+runs>1 ? <details>
      <summary tabIndex={0}>{counts}</summary>
      <ul>{names.map((name,i)=><li key={i}><bdi>{name}</bdi></li>)}{more>0 && <li>and {more} more</li>}</ul>
    </details> : <>{counts}{names.length>0 && <div className="hint"><bdi>{names[0]}</bdi></div>}</>}
  </dd></div>
}

function RestoreImpact({review,history}:Pick<RestoreProps,'review'|'history'>) {
  const {taskImpact:tasks,runImpact:runs}=review
  const names=(taskNames:string[]=[],ids:string[]=[])=>{
    const items=taskNames.map(name=>ids.length ? 'Task · '+name : name)
    for (const id of ids) {
      const run=history.find(item=>item.id===id)
      if (run) {
        const prefix=run.example ? 'Example · ' : taskNames.length ? 'Run · ' : ''
        items.push(prefix+(reviewName(run.name) || 'Untitled run')+' · '+new Date(run.startedAt).toLocaleString())
      }
    }
    return items
  }
  const changes=tasks?.missing || tasks?.changed || tasks?.added || runs?.missing || runs?.changed || runs?.added
  return <div className="transfer-impact">
    {changes ? <dl className="transfer-summary">
      <Change title="Removed" tasks={tasks?.missing} runs={runs?.missing} names={names(tasks?.missingNames,runs?.missingIds)}/>
      <Change title="Replaced" tasks={tasks?.changed} runs={runs?.changed} names={names(tasks?.changedNames,runs?.changedIds)}/>
      <Change title="Added" tasks={tasks?.added} runs={runs?.added}/>
    </dl> : tasks && runs && !runs.unavailable && <p>Saved tasks and history files match.</p>}
    {!tasks && <p className="red">Could not compare your current tasks.</p>}
    {!runs && <p className="red">Could not compare your current history.</p>}
    {!!runs?.unavailable && <p className="red">Could not compare {label(runs.unavailable,'history entry','history entries')}.</p>}
    <p className="hint">History includes examples. Output files are replaced without comparison.</p>
  </div>
}

export function RestoreReview({review,history,tasks,channel}:RestoreProps) {
  let examples=0, newer=0, latest:number|null=null
  for (const run of history) {
    if (run.example) { examples++; continue }
    if (latest===null || run.startedAt>latest) latest=run.startedAt
    if (review.latestSavedAt===null || run.startedAt>review.latestSavedAt) newer++
  }
  return <div className="transfer-review">
    <RestoreImpact review={review} history={history}/>
    {newer>0 && <p className="red">{review.latestSavedAt===null ? 'This backup contains no saved runs.' :
      review.runImpact && !review.runImpact.unavailable && !review.runImpact.changed && review.runImpact.missing>=newer ?
        label(newer,'newer saved run is','newer saved runs are')+' missing from this backup.' :
        label(newer,'saved run','saved runs')+' started after the latest saved run in this backup.'}</p>}
    <table aria-label="Workspace comparison">
      <thead><tr><th scope="col">Workspace</th><th scope="col">Current</th><th scope="col">Backup</th></tr></thead>
      <tbody>
        <tr><th scope="row">Tasks</th><td>{tasks}</td><td>{review.tasks}</td></tr>
        <tr><th scope="row">Saved runs</th><td>{history.length-examples}</td><td>{review.runs-review.examples}</td></tr>
        <tr><th scope="row">Examples</th><td>{examples}</td><td>{review.examples}</td></tr>
        <tr><th scope="row">Latest saved run</th><td>{started(latest)}</td><td>{started(review.latestSavedAt)}</td></tr>
        <tr><th scope="row">Selected channel</th><td>{channels[channel]}</td><td>{channels[review.channel]}</td></tr>
      </tbody>
    </table>
    <p className="hint">Backup size {amount(review.bytes)} · {label(review.outputs,'output file')}</p>
    <p>Benchline will replace your tasks, history, output files, preferences and layout, then reopen. A recovery copy will stay beside your data folder. Your automatic check and download choices will stay in effect.</p>
    <p className="hint">Only restore backups you trust. Review commands before running them.</p>
  </div>
}

export function ImportReview({review,history}:{review:ReportReview; history:RunInfo[]}) {
  // Imported runs receive new IDs, so the same export can appear under several IDs.
  let copies=0, different=0
  for (const run of history) {
    if (run.taskId!==review.taskId || run.startedAt!==review.startedAt) continue
    copies++
    if (reportState(run)!==review.state || run.failed!==review.failures ||
        run.completed!==review.samples || run.total!==review.total) different++
  }
  const outcome=review.state==='stopped' ? 'Stopped' : review.state==='interrupted' ? 'Interrupted' :
    review.failures ? 'Completed with errors' : 'Passed'
  return <div className="transfer-review">
    <div>
      <div className="transfer-title"><strong><bdi>{review.name}</bdi></strong>
        <span>{review.example && 'Example run · '}{started(review.startedAt)}</span></div>
      <p>{outcome} · {review.samples} of {label(review.total,'sample')} · {label(review.failures,'failure')}</p>
    </div>
    {copies>0 && <p className="transfer-duplicate"><strong>Possible duplicate</strong><br/>
      {label(copies,'run in history has','runs in history have')} the same task and start time.{' '}
      {different ? label(different,'has','have')+' a different outcome or sample count.' : 'The outcome and sample counts match.'}
    </p>}
    <dl className="transfer-summary">
      <div><dt>Plan</dt><dd>{label(review.processes,'process','processes')} · {label(review.iterations,'iteration')}{review.processes>1 && ' each'}</dd></div>
      <div><dt>Measurements</dt><dd>{review.samples-review.warmupSamples} recorded · {review.failures-review.failedWarmups} failed</dd></div>
      <div><dt>Warmups</dt><dd>{review.warmupSamples} recorded · {review.failedWarmups} failed</dd></div>
      <div><dt>Output previews</dt><dd>{review.previewSamples ? label(review.previewSamples,'sample') : 'None saved'}</dd></div>
    </dl>
    {review.retainedSamples>0 && <p className="hint">Retained files for {label(review.retainedSamples,'sample')} require the original workspace or its backup.</p>}
    <p>Benchline adds a copy without running commands or changing your tasks. Review commands before rerunning.</p>
  </div>
}
