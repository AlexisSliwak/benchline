import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, readFile, stat, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { constants } from 'node:os'
import { getSystemErrorName } from 'node:util'
import { isUtf8 } from 'node:buffer'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { describeError, type Capture, type Input } from '../shared/model'

export const textLimit = 8 * 1024 * 1024
export interface Data {
  view: Capture
  body: Buffer | null
  path: string
}
const previewLimit = 4096
export async function capture(
  stream: AsyncIterable<Buffer>, source: string, file: string | undefined,
  preview: boolean, needText: boolean, signal: AbortSignal
): Promise<Data> {
  const hash = createHash('sha256')
  let bytes = 0
  const chunks: Buffer[] = []
  const limit = needText ? textLimit : preview ? previewLimit : 0
  let handle: FileHandle | undefined
  try {
    if (file) handle = await open(file, 'wx', 0o600)
    for await (const chunk of stream) {
      signal.throwIfAborted()
      hash.update(chunk)
      if (bytes < limit) chunks.push(chunk.subarray(0, limit - bytes))
      bytes += chunk.length
      if (handle) await handle.writeFile(chunk)
    }
  } finally {
    await handle?.close()
  }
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
  writeStreams: boolean
  signal: AbortSignal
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

export async function invoke(config: Launch) {
  const { probe, command, args, input, cwd, env, timeoutMs, signal, dir } = config
  if (input.type === 'file' && !(await stat(input.value)).isFile()) throw Error(`Input is not a regular file · ${input.value}`)
  signal.throwIfAborted()
  const report = join(dir, 'usage.json')
  const start = process.hrtime.bigint()
  const child = spawn(probe || command, probe ? [report, command, ...args] : args, {
    cwd, env, windowsHide: true, detached: process.platform !== 'win32', shell: false, stdio: 'pipe'
  })
  let timedOut = false
  let ioError = ''
  let launchFailure: Error | undefined
  let drain: NodeJS.Timeout | undefined
  let closed = false
  const abort = () => {
    if (drain) return
    if (!closed) terminate(child)
    child.stdin.destroy()
    // Allow buffered diagnostics to drain, but a program can deliberately
    // detach from its process group and keep inherited descriptors open.
    drain = setTimeout(() => {
      child.stdout.destroy()
      child.stderr.destroy()
    }, 200).unref()
  }
  const timer = setTimeout(() => { timedOut = !ioError; abort() }, timeoutMs)
  signal.addEventListener('abort', abort, { once: true })

  const done = new Promise<{ code: number | null; sig: string | null; wallMs: number }>(resolve => {
    child.once('error', err => { launchFailure = err })
    child.once('close', (code, sig) => {
      closed = true
      resolve({ code, sig, wallMs: Number(process.hrtime.bigint() - start) / 1e6 })
    })
  })
  const onError = (e: NodeJS.ErrnoException) => {
    if (!signal.aborted && !timedOut && !ioError) ioError = describeError(e)
    abort()
  }
  const stdin = input.type === 'file' ? createReadStream(input.value) : Readable.from(input.type === 'text' ? [input.value] : [])
  const feed = pipeline(stdin, child.stdin, { signal }).catch(e => {
    if (!['EPIPE', 'ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET', 'ERR_STREAM_DESTROYED'].includes(e.code)) onError(e)
  })
  const collect = (key: 'stdout' | 'stderr') => {
    const path = join(dir, key)
    return capture(child[key], path, config.writeStreams ? path : undefined, config.preview, config.needText, signal)
      .catch(e => { onError(e); return null })
  }
  const [outcome, stdout, stderr] = await Promise.all([done, collect('stdout'), collect('stderr'), feed]).finally(() => {
    clearTimeout(timer)
    clearTimeout(drain)
    signal.removeEventListener('abort', abort)
  })
  signal.throwIfAborted()
  if (launchFailure) throw Error(`Could not start ${command} in ${cwd} · ${describeError(launchFailure)}`)
  let reportData: Report | undefined
  let error = timedOut ? `Timed out after ${timeoutMs} ms.` : ioError
  if (probe && !error) {
    try {
      reportData = JSON.parse(await readFile(report, 'utf8')) as Report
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
