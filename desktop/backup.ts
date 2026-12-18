import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { validateWorkspace } from '../shared/validate'
import type { BackupReview } from '../shared/services'
import { atomic, missing, readJson, Storage } from './storage'
import { validateReport } from './reports'

const magic = Buffer.from('Benchline workspace 1\n')
const blockSize = 256 * 1024
const runFile = /^runs\/([A-Za-z0-9_-]{1,100})\/(config\.json|samples\.ndjson|info\.json)$/
const outputFile = /^artifacts\/([A-Za-z0-9_-]{1,100})\/([1-9][0-9]{0,4})\/(stdout|stderr|result|exit-code)$/
const bad = () => Error('This backup is incomplete, damaged or unsupported. Choose a different Benchline backup.')
function allowed(name:string) {
  return name==='workspace.json' || name==='view.json' || runFile.test(name) || outputFile.test(name)
}

export async function externalDestination(store:Storage, file:string) {
  const dir = await realpath(dirname(file))
  const root = await realpath(store.root)
  const rel = relative(root,join(dir,basename(file)))
  if (rel!== '..' && !rel.startsWith('..'+sep) && !/^[A-Za-z]:/.test(rel))
    throw Error('Choose a location outside the live workspace to avoid overwriting your data.')
}

// A length-prefixed stream keeps even large retained binaries out of the JS
// heap. The end marker and checksum cover the file names, sizes and bytes.
export async function exportBackup(store:Storage, destination:string) {
  await store.flush()
  await externalDestination(store,destination)
  const temp = destination+'.'+randomUUID()+'.tmp'
  const hash = createHash('sha256')
  const out = await open(temp,'wx',0o600)
  const write = async (data:Buffer) => { hash.update(data); await out.writeFile(data) }
  try {
    try {
      await write(magic)
      const entries = await readdir(store.root,{withFileTypes:true,recursive:true})
      for (const entry of entries) {
        const path = join(entry.parentPath,entry.name)
        const name = relative(store.root,path).split(sep).join('/')
        if (entry.isSymbolicLink()) throw Error('A workspace link cannot be backed up. Replace it with a regular file and retry.')
        if (!entry.isFile() || !allowed(name)) continue
        const file = await open(path,'r')
        try {
          const {size} = await file.stat()
          const pathBytes = Buffer.from(name)
          const header = Buffer.alloc(10)
          header.writeUInt16LE(pathBytes.length)
          header.writeBigUInt64LE(BigInt(size),2)
          await write(header)
          await write(pathBytes)
          let remaining = size
          for await (const chunk of file.createReadStream({autoClose:false,highWaterMark:blockSize})) {
            remaining -= chunk.length
            await write(chunk)
          }
          if (remaining!==0) throw Error('A workspace file changed during export. Finish saving and try again.')
        } finally { await file.close() }
      }
      await write(Buffer.alloc(2))
      await out.writeFile(hash.digest())
      await out.sync()
    } finally { await out.close() }
    await rename(temp,destination)
  } catch(error) {
    await rm(temp,{force:true}).catch(()=>{})
    throw error
  }
}

async function extract(file:string, target:string) {
  const stat = await lstat(file)
  if (!stat.isFile()) throw bad()
  const source = await open(file,'r')
  const hash = createHash('sha256')
  let offset = 0
  async function read(size:number, checksum=true) {
    if (offset+size>stat.size || size>blockSize) throw bad()
    const buf=Buffer.allocUnsafe(size)
    let i=0
    while (i<size) {
      const {bytesRead}=await source.read(buf,i,size-i,offset)
      if (!bytesRead) throw bad()
      i+=bytesRead
      offset+=bytesRead
    }
    if (checksum) hash.update(buf)
    return buf
  }
  const files = new Set<string>()
  const runs = new Set<string>()
  let outputs = 0
  try {
    if (!(await read(magic.length)).equals(magic)) throw bad()
    for (;;) {
      const len=(await read(2)).readUInt16LE()
      if (!len) break
      if (len>256) throw bad()
      const size=Number((await read(8)).readBigUInt64LE())
      const name=(await read(len)).toString('utf8')
      if (!allowed(name) || files.has(name) || !Number.isSafeInteger(size) || size>stat.size-offset ||
          (!outputFile.test(name) && size>512*1024*1024)) throw bad()
      files.add(name)
      const run = name.match(runFile)
      if (run) runs.add(run[1])
      if (outputFile.test(name)) outputs++
      const path=join(target,...name.split('/'))
      await mkdir(dirname(path),{recursive:true,mode:0o700})
      const out=await open(path,'wx',0o600)
      try {
        for (let remaining=size; remaining>0; remaining-=blockSize)
          await out.writeFile(await read(Math.min(remaining,blockSize)))
        await out.sync()
      } finally { await out.close() }
    }
    if (!(await read(32,false)).equals(hash.digest()) || offset!==stat.size || !files.has('workspace.json')) throw bad()
  } finally { await source.close() }

  const storage=new Storage(target)
  const workspace=await storage.workspace()
  validateWorkspace(workspace)
  if (files.has('view.json')) await readJson(join(target,'view.json'))
  await mkdir(storage.history,{recursive:true,mode:0o700})
  const artifactSamples = new Set<string>()
  for (const id of runs) {
    const run = await storage.read(id)
    if (run.id!==id) throw bad()
    validateReport(run)
    for (const [index,sample] of run.samples.entries()) {
      if (sample.artifact && !run.filesUnavailable) artifactSamples.add(id+'/'+(index+1))
    }
  }
  const found = new Set<string>()
  for (const name of files) {
    const match = name.match(outputFile)
    if (!match) continue
    const sample=match[1]+'/'+match[2]
    if (!artifactSamples.has(sample)) throw bad()
    found.add(sample)
  }
  if (found.size!==artifactSamples.size) throw bad()
  return {runs:runs.size,tasks:workspace.tasks.length,outputs,bytes:stat.size}
}

export class BackupManager {
  private stage?:{token:string;root:string}
  private readonly marker:string
  constructor(private store:Storage) { this.marker=join(dirname(store.root),'restore-in-progress.json') }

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

  async preview(file:string): Promise<BackupReview> {
    await this.cancel()
    const root=await mkdtemp(join(dirname(this.store.root),'incoming-'))
    try {
      const info=await extract(file,root)
      const token=randomUUID()
      this.stage={token,root}
      return {token,...info}
    } catch(error) { await rm(root,{recursive:true,force:true}); throw error }
  }
  async cancel(token?:string) {
    if (!this.stage || (token && token!==this.stage.token)) return
    const {root}=this.stage
    this.stage=undefined
    await rm(root,{recursive:true,force:true})
  }
  async restore(token:string) {
    if (!this.stage || this.stage.token!==token) throw Error('This preview expired. Choose the backup again.')
    const {root}=this.stage
    await this.store.flush()
    await atomic(this.marker,token)
    const previous=this.previous(token)
    await rename(this.store.root,previous)
    try { await rename(root,this.store.root) }
    catch(error) { await rename(previous,this.store.root); throw error }
    this.stage=undefined
    this.store.warnings=[]
    await rm(this.marker,{force:true})
    return previous
  }
}
