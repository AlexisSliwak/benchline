import { randomUUID } from 'node:crypto'
import { createReadStream, readFile as readFileCallback } from 'node:fs'
import { lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { promisify } from 'node:util'
import { describeError, pushSample, runInfo, variableReader, type DisplayRun, type Run, type RunInfo, type RunSetup, type Sample, type Workspace } from '../shared/model'
import { safeId, validateWorkspace } from '../shared/validate'
import { metric } from '../shared/stats'
import { examples } from './examples'
import { pruneDeleted } from './removal'
import { upgradeWorkspace, type View } from '../shared/preferences'
import { applyDraftUpdate, recoverable, type Draft, type DraftUpdate } from '../shared/drafts'

export function atomic(file: string, content: unknown) {
  return atomicText(file,JSON.stringify(content))
}
export async function atomicText(file:string, text:string | Iterable<string>, signal?:AbortSignal) {
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, text, { mode: 0o600, flush: true, flag: 'wx', signal })
    signal?.throwIfAborted()
    await rename(temp, file)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}
export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8'))
}
export const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

// Let the whole batch settle before closing handles or removing a failed stage.
export async function waitForAll<T>(jobs:Promise<T>[]) {
  const results=await Promise.allSettled(jobs)
  return results.map(result=>{
    if (result.status==='rejected') throw result.reason
    return result.value
  })
}

// The callback reader has less overhead for thousands of small metadata files.
const readMetadata = promisify(readFileCallback)
const batchSize = 32

export class Storage {
  readonly history: string
  readonly artifacts: string
  readonly file: string
  warnings: string[] = []
  private pending = Promise.resolve()
  private writes = 0
  private draftSequence = 0
  private draftSnapshot:Draft|null = null
  private viewSequence = 0
  private nextEdit = 0
  private editWait?:Promise<void>
  private releaseEdits?:()=>void
  private draftToFinish?: number
  private get draftFile() { return join(this.root,'editor-draft.json') }
  get saving() { return this.writes > 0 }
  flush() { this.releaseEdits?.(); return this.pending }

  constructor(readonly root: string) {
    this.history = join(root, 'runs')
    this.artifacts = join(root, 'artifacts')
    this.file = join(root, 'workspace.json')
  }
  private dir(id: string) {
    if (!safeId(id)) throw Error('Invalid run identifier.')
    return join(this.history, id)
  }
  async initialize(examplesPath?: string, trial=false, unreadable?:Set<string>) {
    await mkdir(this.history, { recursive: true, mode: 0o700 })
    await pruneDeleted(this.root).catch(()=>this.warnings.push('Some deleted files are still in use. Close any open copies and restart Benchline.'))
    let workspace: Workspace
    try {
      workspace = await this.workspace()
      validateWorkspace(workspace)
    } catch (error) {
      if (trial) throw Error('The update could not open your saved workspace. Reopen Benchline to use the previous build. Your files are unchanged.')
      if (!missing(error)) {
        // Only quarantine bad contents. A transient I/O error must never
        // replace a valid workspace with the example tasks.
        if ((error as NodeJS.ErrnoException)?.code) throw error
        const backup = this.file + '.unreadable-' + Date.now()
        await rename(this.file, backup)
        this.warnings.push('Could not read the saved workspace. The original was preserved as a .unreadable file. Open the data folder in Settings to recover it.')
      } else if (examplesPath && !(await readdir(this.history)).length) {
        try {
          const records = await readJson<Run[]>(join(examplesPath, 'recordings.json'))
          for (const run of records) if (run.example) await this.create(run)
        } catch (e) { this.warnings.push(`Could not load the recorded examples. ${describeError(e)}`) }
      }
      workspace = examples()
      await this.save(workspace)
    }
    // Only recover once on startup. Refreshing a window must not stop an active run.
    const history = await this.list(unreadable)
    for (const [index, info] of history.entries()) {
      if (info.state !== 'running') continue
      try {
        const run = await this.read(info.id)
        run.state = 'interrupted'
        run.endedAt = run.samples.at(-1)?.startedAt ?? run.startedAt
        run.error ||= 'Benchline closed before this run finished. Completed samples were recovered.'
        await this.finish(run)
        history[index] = runInfo(run)
      } catch (error) { this.warnings.push(`Could not recover ${info.name}. ${describeError(error)}`) }
    }
    return { workspace, history }
  }
  async workspace(apply?: (value:Workspace)=>Promise<void>) {
    if (apply) return this.queue(async()=>{
      const value=await this.readWorkspace()
      validateWorkspace(value)
      await apply(value)
      return value
    })
    await this.flush()
    return this.readWorkspace()
  }
  private async readWorkspace() {
    return upgradeWorkspace(await readJson<Workspace>(this.file))
  }
  async view(): Promise<Partial<View>> {
    await this.flush()
    try { return await readJson<View>(join(this.root,'view.json')) }
    catch (error) {
      if (!missing(error)) this.warnings.push('The previous view could not be restored. Reopen a task or a saved run.')
      return {}
    }
  }
  async draft(workspace:Workspace) {
    await this.flush()
    try {
      const value=await readJson<Draft>(this.draftFile)
      if (recoverable(value,workspace)) return value
    } catch(error) { if (missing(error)) return }
    const warning='An unfinished edit could not be reopened. Check editor-draft.json in your data folder before making new edits.'
    if (!this.warnings.includes(warning)) this.warnings.push(warning)
  }
  saveDraft(update:DraftUpdate|null) {
    const draft=this.draftSnapshot=applyDraftUpdate(this.draftSnapshot,update)
    const sequence=++this.draftSequence
    if (!draft) this.releaseEdits?.()
    const wait=draft && this.editDelay()
    return this.queue(async()=>{
      if (wait) await wait
      if (sequence!==this.draftSequence) return
      if (draft===null) await rm(this.draftFile,{force:true})
      else {
        this.nextEdit=performance.now()+64
        await atomic(this.draftFile,draft)
      }
    })
  }
  save(workspace: Workspace, finishDraft=false, confirmChange?:()=>Promise<void>, needsRollback=()=>true) {
    validateWorkspace(workspace)
    this.releaseEdits?.()
    const sequence=this.draftSequence
    return this.queue(async()=>{
      // A retry or later workspace edit can finish this save, unless a newer draft took its place.
      if (finishDraft) this.draftToFinish=sequence
      const previous=confirmChange && needsRollback() && await this.readWorkspace()
      if (previous) validateWorkspace(previous)
      await atomic(this.file,workspace)
      // A channel switch can still roll back the write. Keep the draft until it succeeds.
      if (confirmChange) {
        try { await confirmChange() }
        catch(error) { if (previous) await atomic(this.file,previous); throw error }
      }
      if (this.draftToFinish===sequence) {
        await rm(this.draftFile,{force:true})
        if (this.draftSequence===sequence) this.draftSnapshot=null
      }
      this.draftToFinish=undefined
    })
  }
  saveView(view: View) {
    const text=view && typeof view==='object' && JSON.stringify(view)
    if (!text || text.length > 16384) throw Error('Invalid session layout. Reopen the workspace.')
    const sequence=++this.viewSequence
    const wait=this.editDelay()
    return this.queue(async()=>{
      if (wait) await wait
      if (sequence!==this.viewSequence) return
      this.nextEdit=performance.now()+24
      await atomicText(join(this.root,'view.json'),text)
    })
  }
  // Write the first edit immediately. During bursts share a short, fixed
  // window so continuous typing cannot keep postponing recovery indefinitely.
  private editDelay() {
    const remaining=this.nextEdit-performance.now()
    if (remaining>0 && !this.editWait) {
      this.editWait=new Promise<void>(resolve=>{
        const done=()=>{
          clearTimeout(timer)
          this.releaseEdits=this.editWait=undefined
          resolve()
        }
        const timer=setTimeout(done,remaining)
        this.releaseEdits=done
      })
    }
    return this.editWait
  }
  private queue<T>(write:()=>Promise<T>) {
    this.writes++
    const current = this.pending.then(write).finally(() => { this.writes-- })
    this.pending = current.then(() => {}, () => {})
    return current
  }
  // Writes a new record with its current samples privately, then installs it complete.
  async create(run: Run) {
    const dir = this.dir(run.id)
    const info = runInfo(run)
    const files = Object.entries({
      'config.json': JSON.stringify({ task: run.task, machine: run.machine, previews: run.previews }),
      'samples.ndjson': chunks(journalRows(run.samples)),
      'info.json': JSON.stringify(info)
    })
    const stage = join(this.root, '.report-' + randomUUID())
    await mkdir(stage, { mode: 0o700 })
    try {
      // Let every write settle before a failure removes the staging folder.
      const writes = files.map(([name, data]) => writeFile(join(stage, name), data, { mode: 0o600, flush: true, flag: 'wx' }))
      await waitForAll(writes)
      // Windows can briefly lock new files while scanning them. Retry only that, for about a second.
      for (let delay = 10; ; delay *= 2) {
        try { await rename(stage, dir); return info }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code ?? ''
          if (process.platform !== 'win32' || delay > 640 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw error
          await new Promise(done => setTimeout(done, delay))
        }
      }
    } catch (error) {
      await rm(stage, { recursive: true, force: true }).catch(() => {})
      throw error
    }
  }
  // One serial writer per benchmark. Append before publishing a sample, then
  // flush fast bursts together and always sync before finalizing the header.
  async journal(id: string) {
    const path = join(this.dir(id), 'samples.ndjson')
    const file = await open(path, 'a+', 0o600)
    let offset: number
    try { offset = (await file.stat()).size }
    catch (error) { await file.close(); throw error }
    let pending = 0, lastSync = performance.now()
    async function sync() {
      if (!pending) return
      await file.sync()
      pending = 0
      lastSync = performance.now()
    }
    return {
      async append(sample: Sample) {
        const row = Buffer.from(JSON.stringify(sample) + '\n')
        try { await file.writeFile(row) }
        catch (error) {
          // A write can report failure after changing the file. Never retry a
          // complete row or truncate bytes that don't belong to this append.
          const appended = await file.stat({bigint:true})
          const size = Number(appended.size) - offset
          if (size <= 0 || size > row.length) throw error
          const tail = Buffer.alloc(size)
          const {bytesRead} = await file.read(tail,0,size,offset)
          if (bytesRead !== size || !tail.equals(row.subarray(0,size))) throw error
          if (size < row.length) {
            // Windows append handles lack truncate permission. Reopen only the same journal.
            if (process.platform==='win32') {
              const repair=await open(path,'r+')
              try {
                const current=await repair.stat({bigint:true})
                if (current.dev===appended.dev && current.ino===appended.ino && current.size===appended.size)
                  await repair.truncate(offset)
              } finally { await repair.close() }
            } else await file.truncate(offset)
            throw error
          }
        }
        offset += row.length
        pending++
      },
      async checkpoint(force=false) {
        if (force || pending >= 16 || performance.now() - lastSync >= 250) await sync()
      },
      async close() {
        try { await sync() } finally { await file.close() }
      }
    }
  }
  async sample(id: string, sample: Sample) {
    const journal = await this.journal(id)
    try { await journal.append(sample) } finally { await journal.close() }
  }
  async finish(run: Run) {
    await atomic(join(this.dir(run.id), 'info.json'), runInfo(run))
  }
  async list(unreadable?:Set<string>) {
    const entries = await readdir(this.history, { withFileTypes: true })
    const runs: RunInfo[] = []
    for (let i = 0; i < entries.length; i += batchSize) {
      const batch = entries.slice(i, i + batchSize).map(async dir => {
        if (!dir.isDirectory() || !safeId(dir.name)) return
        try {
          const info: RunInfo = JSON.parse(await readMetadata(join(this.history, dir.name, 'info.json'), 'utf8'))
          if (info.id !== dir.name) throw Error('Invalid history record.')
          return info
        } catch (error) {
          unreadable?.add(dir.name)
          return `Cannot read run ${dir.name}. ${describeError(error)}`
        }
      })
      // Preserve directory order for tied timestamps and warnings.
      for (const item of await Promise.all(batch)) {
        if (typeof item === 'string') {
          if (!this.warnings.includes(item)) this.warnings.push(item)
        } else if (item) runs.push(item)
      }
    }
    return runs.sort((a, b) => Number(!!a.example) - Number(!!b.example) || b.startedAt - a.startedAt)
  }
  async readSetup(id: string): Promise<RunSetup> {
    const {task,machine,previews} = await readJson<RunSetup>(join(this.dir(id),'config.json'))
    return {task,machine,previews}
  }
  read(id: string, compact?: false, signal?:AbortSignal): Promise<Run>
  read(id: string, compact: boolean | ((batch:string)=>void)): Promise<DisplayRun>
  async read(id: string, compact: boolean | ((batch:string)=>void) = false, signal?:AbortSignal): Promise<DisplayRun> {
    const dir = this.dir(id)
    const [info, config] = await Promise.all([
      readJson<RunInfo>(join(dir, 'info.json')),
      this.readSetup(id)
    ])
    const run: Run = { ...info, ...config, samples: [], completed: 0, failed: 0 }
    let rows: string[] | undefined = compact ? [] : undefined
    function record(line:string) {
      if (!line) return
      try {
        const sample = JSON.parse(line) as Sample
        if (!sample || !safeId(sample.processId) || !Array.isArray(sample.errors) ||
          !Number.isInteger(sample.iteration) || typeof sample.warmup !== 'boolean' ||
          !sample.errors.every(e => typeof e === 'string')) throw Error('Invalid sample record.')
        pushSample(run, sample)
        rows?.push(line)
      } catch {
        run.error = 'A damaged sample was skipped while reading history.'
        run.state = 'interrupted'
      }
    }
    // Decode UTF-8 across chunk boundaries. Send complete, validated rows
    // before parsing the next block. The final block travels with the header.
    const stream: AsyncIterable<string> = createReadStream(join(dir,'samples.ndjson'),
      {encoding:'utf8',highWaterMark:512*1024,signal})
    let pending='', length=0, lines=0
    for await (const text of stream) {
      if (typeof compact==='function' && rows?.length) {
        compact('['+rows.join(',')+']')
        rows.length=0
        run.samples.length=0
      }
      length+=text.length
      if (compact===true && length>16*1024*1024) rows=undefined
      let start=0
      for (let end=text.indexOf('\n'); end!==-1; end=text.indexOf('\n',start)) {
        if (signal && ++lines%256===0) await yieldTurn(undefined,{signal})
        record(pending+text.slice(start,end))
        pending=''
        start=end+1
      }
      pending+=text.slice(start)
    }
    record(pending)
    // Bound single-message JSON responses for callers without a receiver.
    if (rows?.length && (typeof compact==='function' || length <= rows.length * 1024))
      return { ...run, samples: '[' + rows.join(',') + ']' }
    return run
  }
  async remove(id: string) {
    const dir = this.dir(id)
    if (!(await lstat(this.history)).isDirectory() || !(await lstat(dir)).isDirectory())
      throw Error('The saved run is not a regular folder.')
    // Remove the record from history before touching any referenced output.
    const name = '.deleted-' + randomUUID()
    const deleted = join(this.root, name)
    await rename(dir, deleted)
    try {
      if (!(await lstat(this.artifacts)).isDirectory()) throw Error('The output folder is unavailable.')
      await rename(join(this.artifacts, id), join(deleted,'outputs'))
    }
    catch (error) {
      if (!missing(error)) { await rename(deleted,dir); throw error }
    }
    try { await pruneDeleted(this.root,name) }
    catch { return 'Run deleted. Close any open output files and restart Benchline to finish cleanup.' }
  }
}

function* csvRows(run: Run) {
  const cell = (v: string | number | null | undefined) => {
    if (typeof v === 'number') return v
    if (v == null || v === '') return '""'
    const guard = /^\s*[=+@\-\t\r]/.test(v) ? "'" : ''
    return '"' + guard + v.replaceAll('"', '""') + '"'
  }
  let header = 'run_id,task,label,process,process_id,phase,iteration,started_utc,wall_ms,peak_rss_bytes,user_cpu_ms,system_cpu_ms,cpu_percent,units_per_second,page_faults,context_switches,stdout_bytes,stderr_bytes,result_bytes,result_sha256,exit_code,signal,passed,errors'
  const measurements = run.task.measurements ?? []
  const varying = run.task.variables.filter(v => v.cycle)
  const readers = varying.map(variableReader)
  const inputs: string[] = []
  const inputAt = (i: number) => inputs[i] ??= readers.map(read => cell(read(i))).join(',')
  for (const v of varying) header += ',' + cell('input.' + v.key)
  for (const m of measurements) header += ',' + cell(m.name + (m.unit ? ' (' + m.unit + ')' : ''))
  const title = [run.id, run.name, run.label].map(cell).join(',')
  const byId = new Map(run.task.processes.map(({ id, name, output }) =>
    [id, { output, prefix: [title, cell(name), cell(id)].join(',') }]))
  yield header+'\r\n'
  for (const s of run.samples) {
    const { output, prefix } = byId.get(s.processId)!
    const row = [s.warmup ? 'warmup' : 'measurement', s.iteration, new Date(s.startedAt).toISOString(),
      s.wallMs, s.rss, s.userMs, s.systemMs, metric(s, 'cpu'), metric(s, 'throughput', run.task.options.units),
      s.faults, s.switches, s.stdout?.bytes, s.stderr?.bytes, s.resultBytes, output === 'exit' ? '' : s[output]?.sha256,
      s.code, s.signal, s.errors.length ? 'false' : 'true', s.errors.join(' | ')].map(cell)
    if (readers.length) row.push(inputAt(s.iteration))
    for (const m of measurements) row.push(cell(metric(s,`output:${m.id}`)))
    yield prefix + ',' + row.join(',') + '\r\n'
  }
}
export function csv(run: Run) {
  return [...csvRows(run)].join('')
}

function* jsonRows({samples,...details}:Run) {
  // Keep the report a single JSON object without building a second copy of all previews.
  yield JSON.stringify(details,null,2).slice(0,-2)+',\n  "samples": ['
  for (const [index,sample] of samples.entries()) yield (index?',\n':'\n')+'    '+JSON.stringify(sample)
  yield '\n  ]\n}'
}

function* journalRows(samples:Sample[]) {
  for (const sample of samples) yield JSON.stringify(sample)+'\n'
}

function* chunks(rows:Iterable<string>) {
  let text=''
  for (const row of rows) {
    text+=row
    if (text.length>=256*1024) { yield text; text='' }
  }
  if (text) yield text
}

export function reportChunks(run:Run,format:'csv'|'json') {
  return chunks(format==='csv' ? csvRows(run) : jsonRows(run))
}
