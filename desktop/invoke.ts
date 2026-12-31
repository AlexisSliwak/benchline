import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, stat, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { constants } from 'node:os'
import { getSystemErrorName, isDeepStrictEqual } from 'node:util'
import { isUtf8 } from 'node:buffer'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { describeError, type Capture, type Input } from '../shared/model'

export const textLimit = 8 * 1024 * 1024
export interface Data {
  view: Capture
  body: Buffer | null
  path: string
  text?: string
  json?: unknown
}
const previewLimit = 4096
export type DeferredFile = {path:()=>Promise<string>; captured?:Buffer|'disk'}
type StreamName = 'stdout'|'stderr'|'exit-code'
export async function capture(
  stream: AsyncIterable<Buffer>, source: string, file: string | DeferredFile | undefined,
  preview: boolean, needText: boolean, signal: AbortSignal
): Promise<Data> {
  const hash = createHash('sha256')
  let bytes = 0
  const chunks: Buffer[] = []
  const limit = needText ? textLimit : preview ? previewLimit : 0
  let handle: FileHandle | undefined
  // Small writes can fill the child's pipes before it exits. Bound the pending
  // bytes, and let large reads pass straight through without an extra copy.
  const blockSize = 128 * 1024
  let first: Buffer | undefined
  let block: Buffer | undefined
  let used = 0
  try {
    // Start reading immediately. Node drains unclaimed pipes on child exit,
    // which can happen before a retained output file finishes opening.
    for await (const chunk of stream) {
      signal.throwIfAborted()
      hash.update(chunk)
      if (bytes < limit) chunks.push(chunk.subarray(0, limit - bytes))
      bytes += chunk.length
      if (!file) continue
      // Most short commands write once. Keep that chunk without allocating
      // a full block, then coalesce further writes up to the spill limit.
      if (typeof file==='object' && bytes===chunk.length && bytes<=blockSize) {
        first=chunk
        continue
      }
      if (first) {
        block=Buffer.allocUnsafe(blockSize)
        used=first.copy(block)
        first=undefined
      }
      if (typeof file==='object' && bytes<=blockSize) {
        block ??= Buffer.allocUnsafe(blockSize)
        used += chunk.copy(block,used)
        continue
      }
      handle ??= await open(typeof file==='string' ? file : await file.path(), 'wx', 0o600)
      if (block && used && used + chunk.length > blockSize) {
        await handle.writeFile(block.subarray(0, used))
        used = 0
      }
      if (!used && chunk.length >= blockSize / 2) await handle.writeFile(chunk)
      else {
        block ??= Buffer.allocUnsafe(blockSize)
        used += chunk.copy(block, used)
      }
    }
    // Validators and retained artifacts need a file even for an empty stream.
    if (typeof file==='string' && !handle) handle = await open(file, 'wx', 0o600)
    if (handle && block && used) await handle.writeFile(block.subarray(0, used))
  } finally {
    await handle?.close()
  }
  // A failed spill can leave a prefix in memory or on disk. Never publish it as a complete capture.
  if (typeof file==='object') file.captured = handle ? 'disk' : first ?? block?.subarray(0,used) ?? Buffer.alloc(0)
  const contents = Buffer.concat(chunks)
  const head = contents.subarray(0, preview ? previewLimit : 0)
  const binary = head.includes(0) || (!isUtf8(head) && (bytes <= head.length || ![1, 2, 3].some(n => isUtf8(head.subarray(0, -n)))))
  return {
    view: { bytes, sha256: hash.digest('hex'), text: binary ? head.toString('hex') : head.toString('utf8'),
      binary, truncated: bytes > head.length },
    body: bytes <= limit ? contents : null,
    path: source
  }
}

export async function captureFile(path: string, preview: boolean, needText: boolean, signal: AbortSignal) {
  const info = await stat(path)
  if (!info.isFile()) throw Error('Expected a regular file.')
  return capture(createReadStream(path, { signal }), path, undefined, preview, needText, signal)
}
export async function signature(path: string) {
  try {
    const f = await stat(path, { bigint: true })
    return [f.dev, f.ino, f.size, f.mtimeNs, f.ctimeNs].join('/')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    return null
  }
}

export type Launch = {
  probe?: string
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  input: Input
  dir: string
  timeoutMs: number
  preview: boolean
  needText: boolean
  writeStreams: boolean | Record<StreamName,DeferredFile>
  signal: AbortSignal
}
export function captureStream(stream:AsyncIterable<Buffer>, key:StreamName, config:Launch) {
  const path = join(config.dir,key)
  const files = config.writeStreams
  const target = typeof files==='object' ? files[key] : files ? path : undefined
  return capture(stream,path,target,config.preview,config.needText || key==='exit-code',config.signal)
}
interface Report {
  code: number
  signal: number
  wallMs: number
  userMs: number
  systemMs: number
  rss: number
  faults: number
  switches?: number
  error?: number
}
function terminate(child: ChildProcess) {
  if (!child.pid) return
  if (process.platform !== 'win32') {
    try { process.kill(-child.pid, 'SIGKILL'); return } catch { /* already exited */ }
  }
  // Closing the Windows probe also closes its kill-on-close Job Object.
  if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
}
function launchError(cmd: string, code: number) {
  const platform = process.platform
  if (code === 2 || (platform === 'win32' && code === 3)) return `Executable not found · ${cmd}`
  if ((platform === 'win32' && code === 5) || (platform !== 'win32' && code === 13)) return `Permission denied · ${cmd}`
  return `Could not launch ${cmd} (${platform === 'win32' ? 'Windows error ' + code : getSystemErrorName(-code)}).`
}

// A single serial benchmark owns each helper. Never carry a process, environment
// or buffered output into another command, validator or run.
export class Repeater {
  child?: ChildProcess
  private initial?: Pick<Launch,'command'|'cwd'|'args'|'env'>
  accepts({command,cwd,args,env}:Launch) {
    const next={command,cwd,args,env}
    this.initial ??= next
    return isDeepStrictEqual(next,this.initial)
  }
  async close() {
    const child=this.child
    if (!child) return
    await new Promise<void>(resolve=>{
      child.once('close',()=>resolve())
      child.stdin?.end()
    })
  }
}

// The helper waits for the next request before writing another stream.
// Headers and bodies may be split or coalesced at any byte boundary.
async function* frames(stream:Readable) {
  const header=Buffer.allocUnsafe(4)
  let used=0, remaining=0
  for await (const chunk of stream.iterator({destroyOnReturn:false})) {
    let at=0
    while (at<chunk.length) {
      if (!remaining) {
        const read=chunk.copy(header,used,at,at+4-used)
        used+=read
        at+=read
        if (used<4) continue
        used=0
        remaining=header.readUInt32LE()
        if (!remaining && at===chunk.length) return
        if (!remaining || remaining>32768) throw Error('Invalid output from the measurement helper.')
      }
      const length=Math.min(chunk.length-at,remaining)
      if (length) yield chunk.subarray(at,at+length)
      at+=length
      remaining-=length
    }
  }
  throw Error('The measurement helper stopped before the output was complete.')
}

export async function invoke(config: Launch, helper?:Repeater) {
  const { input } = config
  if (input.type === 'file' && !(await stat(input.value)).isFile()) throw Error(`Input is not a regular file · ${input.value}`)
  const file = input.type === 'file' ? await open(input.value, 'r') : undefined
  try {
    const repeat=config.probe && input.type==='none' && helper?.accepts(config) ? helper : undefined
    return await launch(config, file, repeat)
  } finally { await file?.close() }
}
async function launch(config: Launch, file?: FileHandle, repeat?:Repeater) {
  const { probe, command, args, input, cwd, env, timeoutMs, signal } = config
  signal.throwIfAborted()
  const stdin = file?.fd ?? (input.type === 'text' || repeat ? 'pipe' : 'ignore')
  const start = process.hrtime.bigint()
  // Old probes treat this argument as a writable sidecar path. Neither mode
  // may name a file in the target's working directory.
  const child = repeat?.child ?? spawn(probe || command, probe ? [repeat ? '.' : '', command, ...args] : args, {
    cwd, env, windowsHide: true, detached: process.platform !== 'win32', shell: false,
    stdio: [stdin, 'pipe', 'pipe', ...(probe ? ['pipe' as const] : [])]
  })
  if (repeat && !repeat.child) {
    repeat.child=child
    child.once('close',()=>{ repeat.child=undefined })
    child.stdin?.on('error',()=>terminate(child))
  }
  let timedOut = false
  let ioError = ''
  let launchFailure: Error | undefined
  let drain: NodeJS.Timeout | undefined
  let closed = false
  const abort = () => {
    if (drain) return
    if (!closed || repeat) terminate(child)
    child.stdin?.destroy()
    // Allow buffered diagnostics to drain, but a program can deliberately
    // detach from its process group and keep inherited descriptors open.
    drain = setTimeout(() => {
      child.stdout?.destroy()
      child.stderr?.destroy()
      child.stdio[3]?.destroy()
    }, 200).unref()
  }
  const timer = setTimeout(() => { timedOut = !ioError; abort() }, timeoutMs)
  signal.addEventListener('abort', abort, { once: true })

  const onError = (e: NodeJS.ErrnoException) => {
    if (!signal.aborted && !timedOut && !ioError) ioError = describeError(e)
    abort()
  }
  let report = ''
  const done = new Promise<{ code: number | null; sig: string | null; wallMs: number }>(resolve => {
    const failed=(err:Error)=>{ launchFailure=err }
    const finish=(code:number|null,sig:string|null)=>{
      closed=true
      child.off('error',failed).off('close',finish)
      child.stdio[3]?.off('data',receive).off('error',onError)
      resolve({ code, sig, wallMs: Number(process.hrtime.bigint() - start) / 1e6 })
    }
    const receive=(chunk:Buffer)=>{
      if (report.length+chunk.length>4096) return onError(Error('Invalid measurement report.'))
      report+=chunk
      if (repeat && report.endsWith('\n')) finish(0,null)
    }
    child.once('error',failed).once('close',finish)
    child.stdio[3]?.on('data',receive).on('error',onError)
  })
  if (repeat) child.stdin?.write('R')
  const feed = !repeat && child.stdin && pipeline(Readable.from([input.value]), child.stdin, { signal }).catch(e => {
    // Closing stdin early is legal. Windows reports EOF for a pending write.
    if (!['EPIPE', 'EOF', 'ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET', 'ERR_STREAM_DESTROYED'].includes(e.code)) onError(e)
  })
  const collect = (key: 'stdout' | 'stderr') => {
    const stream=child[key]!
    return captureStream(repeat ? frames(stream) : stream, key, config)
      .catch(e => { onError(e); return null })
  }
  const [outcome, stdout, stderr] = await Promise.all([done, collect('stdout'), collect('stderr'), feed]).finally(() => {
    clearTimeout(timer)
    clearTimeout(drain)
    signal.removeEventListener('abort', abort)
  })
  // A late disk error can arrive after the report but before the killed helper
  // emits close. Never hand that process to the next iteration.
  if (drain && repeat) await repeat.close()
  signal.throwIfAborted()
  if (launchFailure) throw Error(`Could not start ${command} in ${cwd} · ${describeError(launchFailure)}`)
  let reportData: Report | undefined
  let error = timedOut ? `Timed out after ${timeoutMs} ms.` : ioError
  if (probe && !error) {
    try {
      reportData = JSON.parse(report) as Report
      if (reportData.error) throw Error(launchError(command, reportData.error))
      if (outcome.code !== 0 || !Number.isFinite(reportData.wallMs) || !Number.isInteger(reportData.code))
        throw Error('Invalid measurement report.')
    } catch (e) {
      if (reportData?.error) throw e
      throw Error(`Measurement helper failed · ${describeError(e)}`)
    }
  }
  const code = probe ? reportData?.code ?? null : outcome.code
  const sig = reportData?.signal
    ? Object.entries(constants.signals).find(([, num]) => num === reportData.signal)?.[0] || String(reportData.signal)
    : outcome.sig
  if (sig && !error) error = `Terminated by ${sig}.`
  return {
    stdout, stderr, error,
    readings: {
      code: sig ? null : code, signal: sig || null,
      wallMs: reportData?.wallMs ?? outcome.wallMs, userMs: reportData?.userMs ?? null,
      systemMs: reportData?.systemMs ?? null, rss: reportData?.rss || null,
      faults: reportData?.faults ?? null, switches: reportData?.switches ?? null
    }
  }
}
