import { randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { selected, type Run, type RunSetup, type Sample } from '../shared/model'
import type { ReportReview } from '../shared/services'
import { reportState, reviewName } from '../shared/transfer'
import { safeId, taskError } from '../shared/validate'
import type { Storage } from './storage'

const finite = (v:unknown) => typeof v==='number' && Number.isFinite(v) && v>=0
const count = (v:unknown) => finite(v) && Number.isSafeInteger(v)
const time = (v:number) => count(v) && v<8640000000000000
const text = (v:unknown) => typeof v==='string'
const reading = (v:unknown) => v===null || finite(v)
function validCapture(c:Sample['stdout']) {
  return c===null || (!!c && count(c.bytes) && typeof c.text==='string' && typeof c.binary==='boolean' &&
    typeof c.truncated==='boolean' && typeof c.sha256==='string' && c.sha256.length===64 && !/[^a-f0-9]/.test(c.sha256))
}
function validSample(sample:Sample, run:Run) {
  if (typeof sample.warmup!=='boolean' ||
      !time(sample.startedAt) || !count(sample.iteration) || sample.iteration<1 ||
      sample.iteration>(sample.warmup ? run.task.options.warmups : run.iterations) ||
      !Array.isArray(sample.errors) || sample.errors.some(e=>!text(e)) || typeof sample.artifact!=='boolean' ||
      (sample.signal!==null && !text(sample.signal)) ||
      !reading(sample.wallMs) || !reading(sample.rss) || !reading(sample.userMs) || !reading(sample.systemMs) ||
      !reading(sample.switches) || !reading(sample.faults) || !reading(sample.code) || !reading(sample.resultBytes)) return false
  if (sample.reported!==undefined && (!sample.reported || typeof sample.reported!=='object' ||
    Array.isArray(sample.reported) || Object.values(sample.reported).some(v=>!Number.isFinite(v)))) return false
  return validCapture(sample.stdout) && validCapture(sample.stderr) && validCapture(sample.file)
}

export function validSetup({task,machine:m,previews}:RunSetup) {
  return !taskError(task,true) && typeof previews==='boolean' && !!m &&
    [m.platform,m.cpu,m.version,m.arch].every(text) && count(m.cores) && count(m.ram) && typeof m.native==='boolean'
}

export function validateReport(run:Run) {
  const invalid = () => { throw Error('This report is incomplete or invalid. Select an unedited Benchline JSON report.') }
  if (!run || !validSetup(run) || !safeId(run.id) || run.taskId!==run.task.id || !text(run.name) ||
      !['completed','stopped','interrupted'].includes(run.state) || !Array.isArray(run.samples) ||
      !time(run.startedAt) || run.endedAt===null || !time(run.endedAt) || (run.pausedMs!==undefined && !count(run.pausedMs)) ||
      !text(run.label) || run.label.length>150 ||
      (run.error!==undefined && !text(run.error)) || (run.example!==undefined && typeof run.example!=='boolean') ||
      (run.filesUnavailable!==undefined && typeof run.filesUnavailable!=='boolean')) return invalid()
  const {iterations,warmups} = run.task.options
  // The validated plan bounds this index to one byte per execution.
  const seen = new Map(selected(run.task).map(p=>[p.id,new Uint8Array(warmups+iterations)]))
  if (seen.size!==run.processes || run.iterations!==iterations ||
      run.total!==seen.size*(warmups+iterations) ||
      run.completed!==run.samples.length || run.completed>run.total ||
      (run.state==='completed' && run.completed!==run.total)) return invalid()
  let failed = 0
  for (const sample of run.samples) {
    const slots = sample && seen.get(sample.processId)
    if (!slots || !validSample(sample,run)) return invalid()
    const index = (sample.warmup ? 0 : warmups)+sample.iteration-1
    if (slots[index]) return invalid()
    slots[index] = 1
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
