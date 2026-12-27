import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { safeId, validateWorkspace } from '../shared/validate'
import type { Task, Workspace } from '../shared/model'
import type { BackupReview } from '../shared/services'
import { same } from '../shared/taskChanges'
import { reviewName } from '../shared/transfer'
import { atomic, missing, readJson, Storage, waitForAll } from './storage'
import { validateReport } from './reports'

const magic = Buffer.from('Benchline workspace 1\n')
const blockSize = 256 * 1024
const batchSize = 16
const runFile = /^runs\/([A-Za-z0-9_-]{1,100})\/(config\.json|samples\.ndjson|info\.json)$/
const outputFile = /^artifacts\/([A-Za-z0-9_-]{1,100}\/[1-9][0-9]{0,4})\/(stdout|stderr|result|exit-code)$/
const changed = () => Error('A workspace file changed during export. Finish saving and try again.')
const bad = () => Error('This backup is incomplete, damaged or unsupported. Choose a different Benchline backup.')
function parseName(name:string) {
  const run = runFile.exec(name)?.[1]
  const output = outputFile.exec(name)?.[1]
  if (run || output || name==='workspace.json' || name==='view.json') return {run,output}
}

export async function externalDestination(store:Storage, file:string) {
  const dir = await realpath(dirname(file))
  const root = await realpath(store.root)
  const rel = relative(root,join(dir,basename(file)))
  if (rel!== '..' && !rel.startsWith('..'+sep) && !isAbsolute(rel))
    throw Error('Choose a location outside the live workspace to avoid overwriting your data.')
}

async function readBlock(file:FileHandle, length:number, prefix?:Buffer) {
  const data = Buffer.allocUnsafe(length)
  let used = prefix?.copy(data) ?? 0
  while (used<length) {
    const {bytesRead} = await file.read(data,used,length-used)
    if (!bytesRead) break
    used+=bytesRead
  }
  return data.subarray(0,used)
}

async function writeArchive(store:Storage, out:FileHandle, signal?:AbortSignal) {
  const {root}=store
  const hash = createHash('sha256')
  const write = (data:Buffer) => { signal?.throwIfAborted(); hash.update(data); return out.writeFile(data) }
  await write(magic)
  const entries = await readdir(root,{withFileTypes:true,recursive:true})
  // A crash can leave output on disk before the journal row was committed.
  // Export only retained samples, without modifying the recovery copy on disk.
  const retained = new Set<string>()
  const runs = new Set<string>()
  const withOutputs = new Set<string>()
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw Error('A workspace link cannot be backed up. Replace it with a regular file and retry.')
    if (!entry.isFile()) continue
    const name = relative(root,join(entry.parentPath,entry.name)).split(sep).join('/')
    const record = parseName(name)
    if (record?.run) runs.add(record.run)
    if (record?.output) withOutputs.add(record.output.split('/')[0])
  }
  for (const id of withOutputs) {
    if (!runs.has(id)) continue
    const run=await store.read(id,false,signal)
    if (!run.filesUnavailable) for (const [i,sample] of run.samples.entries())
      if (sample.artifact) retained.add(id+'/'+(i+1))
  }
  for (let i=0; i<entries.length; i+=batchSize) {
    signal?.throwIfAborted()
    const handles:FileHandle[] = []
    try {
      const batch = await waitForAll(entries.slice(i,i+batchSize).map(async entry=>{
        if (!entry.isFile()) return
        const path = join(entry.parentPath,entry.name)
        const name = relative(root,path).split(sep).join('/')
        const record = parseName(name)
        if (!record || (record.output && !retained.has(record.output))) return
        const file = await open(path,'r')
        handles.push(file)
        const {size} = await file.stat()
        const header = Buffer.alloc(10+name.length)
        header.writeUInt16LE(name.length)
        header.writeBigUInt64LE(BigInt(size),2)
        header.write(name,10)
        if (size>=blockSize) return {data:header,file,size}
        // Probe one byte beyond the declared length to catch a growing file.
        const data = await readBlock(file,header.length+size+1,header)
        if (data.length!==header.length+size) throw changed()
        return {data}
      }))
      const parts:Buffer[] = []
      for (const entry of batch) {
        if (!entry) continue
        parts.push(entry.data)
        if (!entry.file) continue
        await write(Buffer.concat(parts.splice(0)))
        let remaining = entry.size
        for await (const chunk of entry.file.createReadStream({autoClose:false,highWaterMark:blockSize})) {
          remaining-=chunk.length
          if (remaining<0) throw changed()
          await write(chunk)
        }
        if (remaining) throw changed()
      }
      if (parts.length) await write(Buffer.concat(parts))
    } finally { await waitForAll(handles.map(file=>file.close())) }
  }
  await write(Buffer.alloc(2))
  await out.writeFile(hash.digest())
  await out.sync()
}

export async function exportBackup(store:Storage, destination:string, signal?:AbortSignal) {
  await store.flush()
  await externalDestination(store,destination)
  const temp = destination+'.'+randomUUID()+'.tmp'
  const out = await open(temp,'wx',0o600)
  try {
    try { await writeArchive(store,out,signal) }
    finally { await out.close() }
    signal?.throwIfAborted()
    await rename(temp,destination)
  } catch(error) {
    await rm(temp,{force:true}).catch(()=>{})
    throw error
  }
}

async function extract(file:string, target:string, signal?:AbortSignal) {
  const stat = await lstat(file)
  if (!stat.isFile()) throw bad()
  const source = await open(file,'r')
  const hash = createHash('sha256')
  let offset = 0
  let buffered:Buffer = Buffer.alloc(0)
  async function read(size:number, checksum=true) {
    signal?.throwIfAborted()
    if (offset+size>stat.size || size>blockSize) throw bad()
    if (size>buffered.length) {
      // Queued writes still own slices of the previous block.
      buffered=await readBlock(source,Math.min(blockSize,stat.size-offset),buffered)
      if (buffered.length<size) throw bad()
    }
    const buf=buffered.subarray(0,size)
    buffered=buffered.subarray(size)
    offset+=size
    if (checksum) hash.update(buf)
    return buf
  }
  async function* chunks(size:number) {
    for (let left=size; left>0; left-=blockSize) yield await read(Math.min(left,blockSize))
  }
  const files = new Set<string>()
  const directories = new Map<string,Promise<string | undefined>>()
  const runs = new Set<string>()
  const outputSamples = new Set<string>()
  let outputs = 0
  const batch: Array<()=>Promise<void>> = []
  const flushWrites = () => waitForAll(batch.splice(0).map(write=>write()))
  try {
    if (!(await read(magic.length)).equals(magic)) throw bad()
    for (;;) {
      const len=(await read(2)).readUInt16LE()
      if (!len) break
      if (len>256) throw bad()
      const size=Number((await read(8)).readBigUInt64LE())
      const name=(await read(len)).toString('utf8')
      const entry=parseName(name)
      if (!entry || files.has(name) || !Number.isSafeInteger(size) || size>stat.size-offset ||
          (!entry.output && size>512*1024*1024)) throw bad()
      files.add(name)
      if (entry.run) runs.add(entry.run)
      if (entry.output) {
        outputSamples.add(entry.output)
        outputs++
      }
      const path=join(target,name)
      // A streamed entry must finish consuming the archive before the next header.
      const data=size>blockSize ? chunks(size) : await read(size)
      batch.push(async()=>{
        const dir=dirname(path)
        if (dir!==target && !directories.has(dir)) directories.set(dir,mkdir(dir,{recursive:true,mode:0o700}))
        await directories.get(dir)
        // Run files are temporary until the user explicitly confirms the restore.
        await writeFile(path,data,{flag:'wx',mode:0o600,flush:dir===target})
      })
      if (batch.length===batchSize || size>blockSize) await flushWrites()
    }
    await flushWrites()
    if (!(await read(32,false)).equals(hash.digest()) || offset!==stat.size || !files.has('workspace.json')) throw bad()
  } finally { await source.close() }

  const storage=new Storage(target)
  const workspace=await storage.workspace()
  validateWorkspace(workspace)
  if (files.has('view.json')) await readJson(join(target,'view.json'))
  await mkdir(storage.history,{recursive:true,mode:0o700})
  let examples=0, latestSavedAt:number|null=null
  for (const id of runs) {
    signal?.throwIfAborted()
    const run = await storage.read(id,false,signal)
    if (run.id!==id) throw bad()
    validateReport(run)
    if (run.example) examples++
    else if (latestSavedAt===null || run.startedAt>latestSavedAt) latestSavedAt=run.startedAt
    if (run.filesUnavailable) continue
    for (const [index,sample] of run.samples.entries()) {
      if (sample.artifact && !outputSamples.delete(id+'/'+(index+1))) throw bad()
    }
  }
  if (outputSamples.size) throw bad()
  return {files,runs,examples,latestSavedAt,tasks:workspace.tasks,channel:workspace.prefs.channel,outputs,bytes:stat.size}
}

const exampleLimit=3
async function compareTasks(store:Storage,tasks:Task[]):Promise<BackupReview['taskImpact']> {
  try {
    if (!(await lstat(store.file)).isFile()) return null
    const current=await store.workspace()
    validateWorkspace(current)
    const incoming=new Map(tasks.map(task=>[task.id,task]))
    const missingNames:string[]=[], changedNames:string[]=[]
    let missing=0, changed=0
    for (const task of current.tasks) {
      const next=incoming.get(task.id)
      if (next) incoming.delete(task.id)
      if (next && same(task,next)) continue
      if (next) changed++
      else missing++
      const names=next ? changedNames : missingNames
      if (names.length<exampleLimit) names.push(reviewName(task.name) || 'Untitled task')
    }
    return {missing,changed,added:incoming.size,missingNames,changedNames}
  } catch { return null }
}

// Identical run IDs and summaries can hide different samples. Compare the saved
// files a block at a time without parsing a second report or opening outputs.
async function sameRecord(current:string,backup:string,signal?:AbortSignal) {
  const [a,b]=await Promise.all([lstat(current),lstat(backup)])
  if (!a.isFile() || !b.isFile()) return null
  if (a.size!==b.size) return false
  const handles:FileHandle[]=[]
  try {
    handles.push(await open(current,'r'))
    handles.push(await open(backup,'r'))
    for (let remaining=a.size;remaining>0;remaining-=blockSize) {
      signal?.throwIfAborted()
      const size=Math.min(remaining,blockSize)
      const [first,second]=await waitForAll(handles.map(file=>readBlock(file,size)))
      if (first.length!==size || second.length!==size) return null
      if (!first.equals(second)) return false
    }
    return true
  } finally { await waitForAll(handles.map(file=>file.close())) }
}

async function compareRuns(store:Storage,root:string,runs:Set<string>,signal?:AbortSignal):Promise<BackupReview['runImpact']> {
  const entries=await readdir(store.history,{withFileTypes:true}).catch(()=>null)
  if (!entries) return null
  const missingIds:string[]=[], changedIds:string[]=[]
  let missing=0, changed=0, unavailable=0, added=runs.size
  for (let i=0;i<entries.length;i+=batchSize) {
    signal?.throwIfAborted()
    const batch=entries.slice(i,i+batchSize)
    const results=await waitForAll(batch.map(async entry=>{
      const id=entry.name
      if (!safeId(id) || (!entry.isDirectory() && !entry.isSymbolicLink())) return
      const present=runs.has(id)
      if (present) added--
      if (!entry.isDirectory()) return 'unavailable'
      const dir=join(store.history,id)
      try {
        if (!present) return (await lstat(join(dir,'info.json'))).isFile() ? 'missing' : 'unavailable'
        for (const name of ['info.json','config.json','samples.ndjson']) {
          signal?.throwIfAborted()
          const matches=await sameRecord(join(dir,name),join(root,'runs',id,name),signal)
          if (matches===null) return 'unavailable'
          if (!matches) return 'changed'
        }
      } catch { signal?.throwIfAborted(); return 'unavailable' }
    }))
    for (const [index,result] of results.entries()) {
      if (!result) continue
      if (result==='unavailable') { unavailable++; continue }
      if (result==='missing') missing++
      else changed++
      const ids=result==='missing' ? missingIds : changedIds
      if (ids.length<exampleLimit) ids.push(batch[index].name)
    }
  }
  return {missing,changed,added,unavailable,missingIds,changedIds}
}

async function stagedPaths(root:string,files:Set<string>) {
  if (!(await lstat(root)).isDirectory()) throw bad()
  const paths:string[]=[]
  let found=0
  for (const entry of await readdir(root,{recursive:true,withFileTypes:true})) {
    if (entry.isDirectory()) continue
    const path=join(entry.parentPath,entry.name)
    if (!entry.isFile() || !files.has(relative(root,path).split(sep).join('/'))) throw bad()
    found++
    if (entry.parentPath!==root) paths.push(path)
  }
  if (found!==files.size) throw bad()
  return paths
}

async function syncStage(root:string,files:Set<string>,active=()=>true) {
  const paths=await stagedPaths(root,files)
  for (let i=0;i<paths.length && active();i+=batchSize) {
    await waitForAll(paths.slice(i,i+batchSize).map(async path=>{
      const file=await open(path,'r+')
      try { await file.sync() } finally { await file.close() }
    }))
  }
}

export class BackupManager {
  private stage?:{token:string;root:string;files:Set<string>;ready?:Promise<void>}
  private pending=Promise.resolve()
  private readonly marker:string
  constructor(private store:Storage) { this.marker=join(dirname(store.root),'restore-in-progress.json') }
  flush() { return this.pending }

  async recover() {
    let token:string
    try { token=await readJson<string>(this.marker) } catch(error) { if (missing(error)) return; throw error }
    if (typeof token!=='string' || !/^[a-f0-9-]{36}$/.test(token)) throw bad()
    try { await lstat(this.store.root) }
    catch(error) {
      if (!missing(error)) throw error
      await rename(this.previous(token),this.store.root)
    }
    await rm(this.marker,{force:true})
    this.store.warnings.push('A workspace restore was interrupted. Check the current tasks before restoring again.')
  }
  private previous(token:string) { return this.store.root+'-previous-'+token }

  async preview(file:string,signal?:AbortSignal): Promise<BackupReview> {
    await this.cancel()
    const root=await mkdtemp(join(dirname(this.store.root),'incoming-'))
    try {
      const {files,tasks,runs,...info}=await extract(file,root,signal)
      signal?.throwIfAborted()
      const isDirectory=(path:string)=>lstat(path).then(entry=>entry.isDirectory(),()=>false)
      const local=await isDirectory(this.store.root)
      const taskImpact=local ? await compareTasks(this.store,tasks) : null
      const runImpact=local && await isDirectory(this.store.history) ? await compareRuns(this.store,root,runs,signal) : null
      signal?.throwIfAborted()
      const token=randomUUID()
      this.stage={token,root,files}
      // Flush only the verified staging folder while the user reviews it.
      // Keep the original promise so confirmation still reports any failure.
      this.stage.ready=syncStage(root,files,()=>this.stage?.token===token)
      this.pending=this.stage.ready.catch(()=>{})
      return {token,...info,tasks:tasks.length,runs:runs.size,taskImpact,runImpact}
    } catch(error) { await rm(root,{recursive:true,force:true}); throw error }
  }
  async cancel(token?:string) {
    if (!this.stage || (token && token!==this.stage.token)) return this.pending
    const {root}=this.stage
    this.stage=undefined
    const cleanup=this.pending.then(()=>rm(root,{recursive:true,force:true}))
    this.pending=cleanup.catch(()=>{})
    await cleanup
  }
  async restore(token:string,apply?:(workspace:Workspace)=>Promise<void>) {
    if (!this.stage || this.stage.token!==token) throw Error('This preview expired. Choose the backup again.')
    const {root,files,ready}=this.stage
    this.stage.ready=undefined
    await waitForAll([this.store.flush(),ready ?? syncStage(root,files)])
    // Recheck names and file types after review. A retry does its own fresh sync.
    if (ready) await stagedPaths(root,files)
    // Permission to contact a release source belongs to this computer.
    const incoming=new Storage(root)
    const workspace=await incoming.workspace()
    const {updateChoice,autoCheck,autoDownload}=(await this.store.workspace()).prefs
    const next={...workspace,prefs:{...workspace.prefs,updateChoice,autoCheck,autoDownload}}
    await incoming.save(next)
    await atomic(this.marker,token)
    const previous=this.previous(token)
    await rename(this.store.root,previous)
    try {
      await rename(root,this.store.root)
      try { await apply?.(next) }
      catch(error) { await rename(this.store.root,root); throw error }
    } catch(error) {
      await rename(previous,this.store.root)
      await rm(this.marker,{force:true}).catch(()=>{})
      throw error
    }
    this.stage=undefined
    this.store.warnings=[]
    // The workspace swap has committed. Retrying it could replace newer edits.
    await rm(this.marker,{force:true}).catch(()=>{
      this.store.warnings.push('Workspace restored. The recovery marker could not be cleared. Check folder permissions before the next launch.')
    })
    return previous
  }
}
