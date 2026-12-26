import { join } from 'node:path'
import { atomic, missing, readJson } from './storage'
import type { LogEntry } from '../shared/services'

const events = {
  opened:'Application opened', recovered:'Session recovery', saved:'Preferences saved',
  started:'Benchmark started', completed:'Benchmark completed', stopped:'Benchmark stopped',
  failed:'Benchmark completed with errors', interrupted:'Benchmark interrupted',
  savedRun:'Report imported', exported:'Workspace exported', restored:'Workspace restored',
  checking:'Checking for updates', current:'Up to date', available:'Update available',
  staged:'Update ready to restart', updateError:'Update failed', reverted:'Update rolled back',
  read:'Could not read local data', write:'Could not save changes', transfer:'Import or export failed',
  feedback:'Could not open GitHub', launch:'Could not start benchmark', operation:'Operation failed',
  renderer:'App window closed unexpectedly'
}
const reasons = {
  ok:'', invalid:'Invalid or incomplete data', access:'Permission denied', missing:'File or folder unavailable',
  storage:'Insufficient storage', busy:'File or folder in use', offline:'Connection unavailable',
  timeout:'Request timed out', integrity:'Update verification failed', unsupported:'Incompatible release',
  limited:'Request limit reached', unknown:'Unexpected failure'
}
type Event = keyof typeof events
type Reason = keyof typeof reasons
// These events can signal a problem without a separate error reason.
const problemEvents = new Set<Event>([
  'recovered','failed','interrupted','updateError','reverted','read','write','transfer','feedback','launch','operation','renderer'
])
type RecordLine = { at:number; event:Event; reason:Reason }
const codes: Record<string,Reason> = {
  EACCES:'access',EPERM:'access',ENOENT:'missing',ENOTDIR:'missing',ENOSPC:'storage',EDQUOT:'storage',
  EBUSY:'busy',EEXIST:'busy',ENOTFOUND:'offline',EAI_AGAIN:'offline',ECONNRESET:'offline',
  ECONNREFUSED:'offline',ETIMEDOUT:'timeout',TimeoutError:'timeout',SyntaxError:'invalid',EINVALID:'invalid',
  EINTEGRITY:'integrity',ERUNTIME:'unsupported',EWORKSPACE:'unsupported',ERATELIMIT:'limited',ENETWORK:'offline'
}
function reason(error:unknown): Reason {
  if (!error) return 'ok'
  const e = error as {code?:string; name?:string; cause?:{code?:string}}
  const code = e.cause?.code || e.code || e.name
  return code && Object.hasOwn(codes,code) ? codes[code] : 'unknown'
}
function valid(row:RecordLine) {
  return row && Number.isSafeInteger(row.at) && row.at>0 && row.at<8640000000000000 &&
    typeof row.event==='string' && Object.hasOwn(events,row.event) &&
    typeof row.reason==='string' && Object.hasOwn(reasons,row.reason)
}

// Only enumerated identifiers cross this boundary, even on the error path.
// User text, paths, commands, stack traces and captured streams stay out.
export class Diagnostics {
  private readonly file:string
  private records:RecordLine[] = []
  private pending:Promise<void> = Promise.resolve()
  constructor(root:string) { this.file = join(root,'diagnostic-events.json') }
  async initialize() {
    try {
      const rows = await readJson<RecordLine[]>(this.file)
      if (Array.isArray(rows)) this.records = rows.filter(valid).slice(-250).map(({at,event,reason})=>({at,event,reason}))
    } catch(error) { if (!missing(error)) this.record('read',error) }
  }
  record(event:Event, error?:unknown) {
    if (!Object.hasOwn(events,event)) return
    this.records = [...this.records.slice(-249),{at:Date.now(),event,reason:reason(error)}]
    this.pending = this.pending.then(()=>atomic(this.file,this.records)).catch(()=>{})
  }
  entries(): LogEntry[] {
    return this.records.filter(valid).reverse().map(({at,event,reason})=>({
      at,event:events[event],detail:reasons[reason],problem:reason!=='ok' || problemEvents.has(event)
    }))
  }
  flush() { return this.pending }
}

// Only deliberate, actionable messages should bypass the channel's generic advice.
export class UserError extends Error {}

export function recovery(error:unknown, operation:string) {
  if (error instanceof UserError) return error.message
  if (error instanceof Error && 'code' in error && error.code==='EWORKSPACE') return error.message
  switch (reason(error)) {
    case 'access': return 'Access denied. Choose a folder you can read and write, then try again.'
    case 'missing': return 'The file or folder is missing. Check the path and choose it again.'
    case 'busy': return 'The file is in use. Close it in other programs or choose a different location.'
    case 'storage': return 'Storage is full. Free some space and try again.'
    case 'offline': return 'Could not connect. Check your internet connection and try again.'
    case 'timeout': return 'The request timed out. Check your connection and retry.'
    case 'invalid': return 'This file is invalid or incomplete. Choose an original Benchline export and try again.'
  }
  if (operation === 'feedback' || operation === 'open-releases' || operation === 'open-installer')
    return 'Could not open GitHub. Check your default browser or copy the link and open it yourself.'
  if (operation === 'save' || operation === 'save-view') return 'Could not save changes. Check free space and access to the data folder, then retry.'
  if (operation === 'read-run') return 'This run could not be opened. Try another saved run or restore a workspace backup.'
  if (operation === 'session') return 'Could not open the workspace. Check permissions on the Benchline data folder, then retry.'
  return error instanceof Error ? error.message : 'Something went wrong. Retry or open Settings → Diagnostics.'
}
