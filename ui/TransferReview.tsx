import { memo } from 'react'
import type { RunInfo } from '../shared/model'
import { channels, type BackupReview, type Channel, type ReportReview } from '../shared/services'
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

export function RestoreReview({review,history,tasks,channel}:RestoreProps) {
  let examples=0, newer=0, latest:number|null=null
  for (const run of history) {
    if (run.example) { examples++; continue }
    if (latest===null || run.startedAt>latest) latest=run.startedAt
    if (review.latestSavedAt===null || run.startedAt>review.latestSavedAt) newer++
  }
  return <div className="transfer-review">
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
    {newer>0 && <p className="red">{review.latestSavedAt===null ? 'This backup contains no saved runs.' :
      label(newer,'newer saved run is','newer saved runs are')+' missing from this backup.'}</p>}
    <p>Benchline will replace your tasks, history, output files, preferences and layout, then reopen. A recovery copy will stay beside your data folder. Your automatic check and download choices will stay in effect.</p>
    <p className="hint">Only restore backups you trust. Review commands before running them.</p>
  </div>
}

export function ImportReview({review,history}:{review:ReportReview; history:RunInfo[]}) {
  // Imported runs receive new IDs, so the same export can appear under several IDs.
  const duplicate=history.some(run=>run.taskId===review.taskId && run.startedAt===review.startedAt)
  const outcome=review.state==='stopped' ? 'Stopped' : review.state==='interrupted' ? 'Interrupted' :
    review.failures ? 'Completed with errors' : 'Passed'
  return <div className="transfer-review">
    <div><strong>{review.name}</strong>
      <p>{review.example && 'Example run · '}{started(review.startedAt)}</p>
      <p>{outcome} · {review.samples} of {label(review.total,'sample')} · {label(review.failures,'failure')}</p>
    </div>
    {duplicate && <p className="transfer-duplicate"><strong>Possible duplicate</strong><br/>
      History already has a run of this task with the same start time. Adding this report keeps both copies.</p>}
    <p>Benchline will add this run without executing its commands. Review them before rerunning.</p>
    {review.retained && <p className="hint">Retained files are separate from this report. Saved previews and hashes are included.</p>}
  </div>
}
