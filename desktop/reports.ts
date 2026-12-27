import { randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { selected, type Run, type Sample } from '../shared/model'
import type { ReportReview } from '../shared/services'
import { reportState, reviewName } from '../shared/transfer'
import { safeId, taskError } from '../shared/validate'
import type { Storage } from './storage'

const finite = (v:unknown) => typeof v==='number' && Number.isFinite(v) && v>=0
const count = (v:unknown) => finite(v) && Number.isSafeInteger(v)
const time = (v:number) => count(v) && v<8640000000000000
const text = (v:unknown) => typeof v==='string'
function validSample(sample:Sample, run:Run, ids:Set<string>) {
  if (!sample || !ids.has(sample.processId) || typeof sample.warmup!=='boolean' ||
      !time(sample.startedAt) || !count(sample.iteration) || sample.iteration<1 ||
      sample.iteration>(sample.warmup ? run.task.options.warmups : run.iterations) ||
      !Array.isArray(sample.errors) || sample.errors.some(e=>!text(e)) || typeof sample.artifact!=='boolean' ||
      (sample.signal!==null && !text(sample.signal)) ||
      [sample.wallMs,sample.rss,sample.userMs,sample.systemMs,sample.switches,sample.faults,
        sample.code,sample.resultBytes].some(n=>n!==null && !finite(n))) return false
  if (sample.reported!==undefined && (!sample.reported || typeof sample.reported!=='object' ||
    Array.isArray(sample.reported) || Object.values(sample.reported).some(v=>!Number.isFinite(v)))) return false
  return [sample.stdout,sample.stderr,sample.file].every(c=>c===null || (c && count(c.bytes) &&
    typeof c.text==='string' && typeof c.binary==='boolean' && typeof c.truncated==='boolean' &&
    typeof c.sha256==='string' && /^[a-f0-9]{64}$/.test(c.sha256)))
}

export function validateReport(run:Run) {
  const invalid = () => { throw Error('This report is incomplete or invalid. Select an unedited Benchline JSON report.') }
  if (!run || taskError(run.task,true) || !safeId(run.id) || run.taskId!==run.task.id || !text(run.name) ||
      !['completed','stopped','interrupted'].includes(run.state) || !Array.isArray(run.samples) ||
      !time(run.startedAt) || run.endedAt===null || !time(run.endedAt) || (run.pausedMs!==undefined && !count(run.pausedMs)) ||
      typeof run.previews!=='boolean' || !text(run.label) || run.label.length>150 ||
      (run.error!==undefined && !text(run.error)) || (run.example!==undefined && typeof run.example!=='boolean') ||
      (run.filesUnavailable!==undefined && typeof run.filesUnavailable!=='boolean')) return invalid()
  const m=run.machine
  if (!m || ![m.platform,m.cpu,m.version,m.arch].every(text) || !count(m.cores) || !count(m.ram) || typeof m.native!=='boolean') return invalid()
  const ids = new Set(selected(run.task).map(p=>p.id))
  if (ids.size!==run.processes || run.iterations!==run.task.options.iterations ||
      run.total!==ids.size*(run.iterations+run.task.options.warmups) ||
      run.completed!==run.samples.length || run.completed>run.total ||
      (run.state==='completed' && run.completed!==run.total)) return invalid()
  const keys = new Set<string>()
  let failed = 0
  for (const sample of run.samples) {
    if (!validSample(sample,run,ids)) return invalid()
    const key = [sample.processId,sample.warmup,sample.iteration].join('/')
    if (keys.has(key)) return invalid()
    keys.add(key)
    if (sample.errors.length) failed++
  }
  if (run.failed!==failed) invalid()
}

export async function loadReport(path:string,signal?:AbortSignal) {
  const info = await lstat(path)
  if (!info.isFile() || info.size>384*1024*1024) throw Error('Select a JSON report up to 384 MiB. Use a workspace backup for larger reports.')
  const text=await readFile(path,{encoding:'utf8',signal})
  signal?.throwIfAborted()
  const run:Run=JSON.parse(text)
  validateReport(run)
  return run
}

export function reportReview(token:string,run:Run):ReportReview {
  // Keep the selected report in the main process, including any failure details.
  let warmupSamples=0, failedWarmups=0, previewSamples=0, retainedSamples=0
  for (const sample of run.samples) {
    if (sample.warmup) {
      warmupSamples++
      if (sample.errors.length) failedWarmups++
    }
    if (sample.stdout?.text || sample.stderr?.text || sample.file?.text) previewSamples++
    if (sample.artifact) retainedSamples++
  }
  return {
    token,name:reviewName(run.name) || reviewName(run.task.name) || 'Untitled run',
    taskId:run.taskId,startedAt:run.startedAt,example:!!run.example,
    state:reportState(run),samples:run.samples.length,total:run.total,failures:run.failed,
    processes:run.processes,iterations:run.iterations,warmupSamples,failedWarmups,previewSamples,retainedSamples
  }
}

export async function importReport(store:Storage, report:Run) {
  validateReport(report)
  // Fresh IDs prevent collision with an existing run or its retained files.
  const run = {...report,id:randomUUID()}
  if (run.samples.some(s=>s.artifact)) run.filesUnavailable = true
  return store.create(run)
}
