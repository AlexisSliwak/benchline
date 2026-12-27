import { createHash, randomUUID, verify } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { channels, projectUrl, repository, type Build, type Channel, type UpdateState } from '../shared/services'
import { workspaceFormat } from '../shared/model'
import { atomic, missing, readJson, waitForAll } from './storage'

export type Target = {platform:string; arch:string; engine:string}
export type Candidate = Build & {name:string; digest?:string} &
  Pick<UpdateState,'notes'|'installers'|'installerOnly'|'downloadBytes'|'installerBytes'>
export type Reference = Build & {hash:string; installedOn?:string}
type Downloaded = Reference & Pick<Candidate,'notes'|'installers'>
type ReleaseFile = {path:string; data:string}
type Payload = Build & Target & {format:1; repo:string; workspaceFormat?:number; files:ReleaseFile[]}
type GithubRelease = {tag_name:string; prerelease:boolean; draft:boolean; body?:string; assets:{name:string;digest?:string;size?:unknown}[]}
const maxBundle = 24*1024*1024
// These two builds were published with the wrong major number. They sort
// above the corrected 0.x releases, including in offline update folders.
const withdrawn = new Set(['1.1.0','1.1.1-nightly.20261218.1'])
const digest = (bytes:Buffer) => createHash('sha256').update(bytes).digest('hex')
const error = (message:string, code='EINTEGRITY') => Object.assign(new Error(message),{code})
const integrity = () => error('The release could not be verified. Keep this build and check again, or download a fresh copy from GitHub.')
const versionPattern = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})(?:-nightly\.(\d{1,14})(?:\.(\d{1,7}))?)?$/

export function channelFor(version:string):Channel|undefined {
  const match=versionPattern.exec(version)
  return match ? match[4] ? 'nightly':'stable' : undefined
}
export function compareVersions(a:string,b:string) {
  const parts = (v:string) => {
    const found = versionPattern.exec(v)
    if (!found) throw integrity()
    return [+found[1],+found[2],+found[3],found[4] ? 0:1,+(found[4]||0),+(found[5]||0)]
  }
  const left=parts(a), right=parts(b)
  for (const [i,v] of left.entries()) if (v!==right[i]) return v-right[i]
  return 0
}
export function assetName(version:string, target:Target) {
  return `Benchline-${version}-${target.platform}-${target.arch}.blupdate`
}
export function installerNames(version:string, target:Pick<Target,'platform'|'arch'>) {
  if (!channelFor(version) || target.arch!=='x64') return []
  const prefix='Benchline-'+version
  if (target.platform==='win32') return [prefix+'-windows-x64-setup.exe']
  if (target.platform==='linux') return [prefix+'-linux-x64.deb',prefix+'-linux-x64.rpm']
  return []
}
export function installerUrl(candidate:Candidate,name:string,target:Pick<Target,'platform'|'arch'>) {
  if (!candidate.installers?.includes(name) || !installerNames(candidate.version,target).includes(name)) throw integrity()
  return `${projectUrl}/releases/download/v${candidate.version}/${name}`
}

// The feed is untrusted. Present only bounded plain text, never HTML or external images.
function notes(body:unknown) {
  if (typeof body!=='string') return
  const text=body.slice(0,24000).replaceAll('\r','').split(/^#{1,4} (?:Get|Install) Benchline\b/im)[0]
    .replace(/^#{1,4} What[’']s New\s*$/im,'').replaceAll('**','')
    .replace(/!?\[([^\[\]\n]*)\]\([^\n)]*\)/g,'$1').trim()
  return text.length>12000 ? text.slice(0,12000)+'…' : text || undefined
}
// Size hints never determine eligibility, transfer progress or verification.
function recordSize(candidate:Candidate, name:string, size:unknown) {
  if (typeof size!=='number' || !Number.isSafeInteger(size) || size<=0) return
  if (name===candidate.name) {
    if (size<=maxBundle) candidate.downloadBytes=size
  } else if (candidate.installers?.includes(name)) {
    candidate.installerBytes??={}
    candidate.installerBytes[name]=size
  }
}
export function chooseRelease(rows:GithubRelease[], channel:Channel, target:Target):Candidate|undefined {
  if (!Array.isArray(rows)) throw error('GitHub sent an unreadable release list. Try checking again.','ENETWORK')
  const candidates:Candidate[]=[]
  for (const row of rows) {
    if (row?.draft!==false || row.prerelease!==(channel==='nightly') || typeof row.tag_name!=='string' || !row.tag_name.startsWith('v')) continue
    const version = row.tag_name.slice(1)
    if (withdrawn.has(version) || channelFor(version)!==channel || !Array.isArray(row.assets)) continue
    const name = assetName(version,target)
    const asset = row.assets.find(item => item?.name===name)
    const installers=installerNames(version,target).map(n=>row.assets.find(item=>item?.name===n)).filter(item=>item!==undefined)
    if (!asset && !installers.length) continue
    const candidate:Candidate={version,channel,name,digest:asset?.digest || undefined,
      notes:notes(row.body),installers:installers.map(item=>item.name),installerOnly:!asset}
    for (const file of [asset,...installers]) if (file) recordSize(candidate,file.name,file.size)
    candidates.push(candidate)
  }
  return candidates.sort((a,b)=>compareVersions(b.version,a.version))[0]
}

type ReportProgress = (received:number,total?:number)=>void

// Fetch only from the configured repository. Never follow a release-provided
// URL to an arbitrary destination, and never send credentials or local data.
async function download(url:string, limit:number, signal:AbortSignal, report?:ReportProgress, redirects=0):Promise<Buffer> {
  const parsed=new URL(url)
  if (parsed.protocol!=='https:' || parsed.username || parsed.password || parsed.port || redirects>4 ||
      !['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(parsed.hostname))
    throw integrity()
  const response=await fetch(parsed,{signal,redirect:'manual',credentials:'omit',headers:{
    'User-Agent':'Benchline-Update-Checker', Accept:parsed.hostname==='api.github.com'?'application/vnd.github+json':'application/octet-stream'
  }})
  const location=response.headers.get('location')
  if (location && [301,302,303,307,308].includes(response.status)) {
    await response.body?.cancel()
    return download(new URL(location,parsed).href,limit,signal,report,redirects+1)
  }
  if (response.status===403 || response.status===429)
    throw error('GitHub is limiting requests. Wait a few minutes and check again.','ERATELIMIT')
  if (!response.ok || !response.body)
    throw error('GitHub could not serve this release. Retry or open the releases page.','ENETWORK')
  const length=response.headers.get('content-length')
  if (Number(length)>limit) throw integrity()
  // Fetch decodes compressed bodies, so their wire length cannot measure the bytes we read.
  const encoding=response.headers.get('content-encoding')
  const total=length && /^\d+$/.test(length) && (!encoding || encoding.toLowerCase()==='identity') ? Number(length) : 0
  const chunks:Buffer[]=[]
  let size=0
  const reader=response.body.getReader()
  try {
    for (;;) {
      const {done,value}=await reader.read()
      if (done) break
      size+=value.byteLength
      if (size>limit) throw integrity()
      chunks.push(Buffer.from(value))
      if (value.byteLength) report?.(size,size<=total ? total : undefined)
    }
  } finally { await reader.cancel().catch(()=>{}) }
  return Buffer.concat(chunks)
}

export class Releases {
  constructor(readonly target:Target,readonly folder?:string) {}
  async latest(channel:Channel,signal:AbortSignal) {
    if (this.folder) {
      const entries=await readdir(this.folder,{withFileTypes:true})
      const rows=new Map<string,GithubRelease>()
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const {name}=entry
        const version=/^Benchline-(.+?)-(?:win32|windows|linux)-/.exec(name)?.[1]
        if (!version || channelFor(version)!==channel) continue
        const row=rows.get(version) ?? {tag_name:'v'+version,prerelease:channel==='nightly',draft:false,assets:[]}
        row.assets.push({name})
        rows.set(version,row)
      }
      const candidate=chooseRelease([...rows.values()],channel,this.target)
      if (candidate) {
        const folder=this.folder
        const names=[...(candidate.installers??[])]
        if (!candidate.installerOnly) names.push(candidate.name)
        await Promise.all(names.map(async name=>{
          const file=await lstat(join(folder,name)).catch(()=>undefined)
          if (file?.isFile()) recordSize(candidate,name,file.size)
        }))
        const path=join(folder,'notes',candidate.version+'.md')
        const file=await lstat(path).catch(()=>undefined)
        if (file?.isFile() && file.size<=64*1024) candidate.notes=notes(await readFile(path,{encoding:'utf8',signal}))
      }
      return candidate
    }
    // Newest releases are first. Page through long runs of nightlies to
    // reach the most recent Stable even when it falls outside page one.
    for (let page=1;page<=25;page++) {
      const uri=`https://api.github.com/repos/${repository}/releases?per_page=100&page=${page}`
      const rows = JSON.parse((await download(uri,12*1024*1024,signal)).toString('utf8'))
      const candidate=chooseRelease(rows,channel,this.target)
      if (candidate || rows.length<100) return candidate
    }
    throw error('Could not find this channel in the latest GitHub releases. Open the releases page.','ENETWORK')
  }
  async bytes(candidate:Candidate,signal:AbortSignal,report?:ReportProgress) {
    const {version,channel,name}=candidate
    if (channelFor(version)!==channel || name!==assetName(version,this.target)) throw integrity()
    let bytes:Buffer
    if (this.folder) {
      const path=join(this.folder,name)
      const file=await lstat(path)
      if (!file.isFile() || file.size>maxBundle) throw integrity()
      bytes=await readFile(path,{signal})
    } else {
      bytes=await download(`${projectUrl}/releases/download/v${version}/${name}`,maxBundle,signal,report)
    }
    if (candidate.digest && candidate.digest!=='sha256:'+digest(bytes)) throw integrity()
    return bytes
  }
}

export function verifyBundle(bytes:Buffer, publicKey:string, target:Target, expected:Build):Payload {
  if (withdrawn.has(expected.version) || bytes.length<=64 || bytes.length>maxBundle) throw integrity()
  const data=bytes.subarray(64)
  if (!verify(null,data,publicKey,bytes.subarray(0,64))) throw integrity()
  const payload:Payload=JSON.parse(gunzipSync(data,{maxOutputLength:64*1024*1024}).toString('utf8'))
  if (payload?.format!==1 || payload.repo!==repository || payload.platform!==target.platform || payload.arch!==target.arch ||
      payload.version!==expected.version || payload.channel!==expected.channel || channelFor(payload.version)!==expected.channel ||
      !Array.isArray(payload.files)) throw integrity()
  if (payload.engine!==target.engine)
    throw error('This release needs a new Electron runtime. Close Benchline and run the installer for your system from GitHub Releases.','ERUNTIME')
  // Releases before the format field was introduced all use workspace 1.
  if (payload.workspaceFormat!==undefined && payload.workspaceFormat!==workspaceFormat)
    throw error('This release is incompatible with your workspace. Keep using this build and check for a compatible release.','EWORKSPACE')
  const names=new Set<string>()
  for (const file of payload.files) {
    if (typeof file?.path!=='string' || typeof file.data!=='string' ||
        !/^(?:dist\/(?:desktop|shared)\/[\w.-]+\.js|dist\/ui\/(?:index\.html|assets\/[\w.-]+)|workloads\/[\w.-]+|probe(?:\.exe)?|icon\.png|THIRD_PARTY_NOTICES\.txt)$/.test(file.path) ||
        file.path.split('/').some(p=>p==='.'||p==='..') || names.has(file.path.toLowerCase())) throw integrity()
    names.add(file.path.toLowerCase())
  }
  for (const name of ['dist/desktop/main.js','dist/desktop/preload.js','dist/ui/index.html',target.platform==='win32'?'probe.exe':'probe'])
    if (!names.has(name)) throw integrity()
  return payload
}

type Installed = {active?:Reference; pending?:Reference; downloaded?:Downloaded; highest?:Partial<Record<Channel,string>>}
export class Installation {
  private state:Installed={}
  private readonly pointer:string
  constructor(readonly directory:string, readonly publicKey:string, readonly target:Target, readonly shipped:Build) {
    this.pointer=join(directory,'installed.json')
  }
  async load() {
    await mkdir(this.directory,{recursive:true,mode:0o700})
    try {
      const state=await readJson<Installed>(this.pointer)
      if (!state || typeof state!=='object') throw integrity()
      for (const ref of [state.active,state.pending,state.downloaded]) {
        if (ref && (channelFor(ref.version)!==ref.channel || !Object.hasOwn(channels,ref.channel) || !/^[a-f0-9]{64}$/.test(ref.hash))) throw integrity()
      }
      for (const [k,v] of Object.entries(state.highest ?? {})) if (channelFor(v)!==k) throw integrity()
      // A new installation shares the old user data directory. Retire
      // only the two mistaken references, preserving every other rollback
      // limit and all historical benchmark metadata.
      let changed=false
      for (const key of ['active','pending','downloaded'] as const) {
        const ref=state[key]
        if (ref && withdrawn.has(ref.version)) { delete state[key]; changed=true }
      }
      if (state.highest) for (const channel of ['stable','nightly'] as const) {
        const version=state.highest[channel]
        if (version && withdrawn.has(version)) { delete state.highest[channel]; changed=true }
      }
      const cached=state.downloaded
      if (cached) {
        cached.notes=notes(cached.notes)
        cached.installers=installerNames(cached.version,this.target).filter(name=>Array.isArray(cached.installers) && cached.installers.includes(name))
        if (cached.installedOn!==this.shipped.version) { delete state.downloaded; changed=true }
      }
      if (changed) await this.write(state)
      else this.state=state
    } catch(err) { if (!missing(err)) throw err }
  }
  private async write(next:Installed) {
    await atomic(this.pointer,next)
    this.state=next
  }
  get pending() { return this.state.pending }
  get downloaded() { return this.state.downloaded }
  async discardPending() {
    if (this.state.pending || this.state.downloaded) await this.write({...this.state,pending:undefined,downloaded:undefined})
  }
  private checkVersion(build:Build) {
    const highest=this.state.highest?.[build.channel]
    if ((highest && compareVersions(build.version,highest)<0) ||
        (this.shipped.channel===build.channel && compareVersions(build.version,this.shipped.version)<0))
      throw error('This release is older than a trusted installation on the selected channel. Check for a newer release.')
  }
  async stage(bytes:Buffer,build:Build & Pick<Candidate,'notes'|'installers'>,signal?:AbortSignal) {
    verifyBundle(bytes,this.publicKey,this.target,build)
    this.checkVersion(build)
    signal?.throwIfAborted()
    const hash=digest(bytes)
    const temp=join(this.directory,randomUUID()+'.tmp')
    try {
      await writeFile(temp,bytes,{mode:0o600,flag:'wx',flush:true,signal})
      signal?.throwIfAborted()
      await rename(temp,join(this.directory,hash+'.blupdate'))
    } finally { await rm(temp,{force:true}).catch(()=>{}) }
    signal?.throwIfAborted()
    const {version,channel,notes,installers}=build
    await this.write({...this.state,downloaded:{hash,version,channel,notes,installers,installedOn:this.shipped.version}})
    if (signal?.aborted) await this.discardPending()
  }
  private async readImage(ref:Reference) {
    const file=join(this.directory,ref.hash+'.blupdate')
    const info=await lstat(file)
    if (!info.isFile() || info.size>maxBundle) throw integrity()
    const bytes=await readFile(file)
    if (digest(bytes)!==ref.hash) throw integrity()
    return verifyBundle(bytes,this.publicKey,this.target,ref)
  }
  async requestRestart(selected:Channel) {
    const ref=this.state.downloaded
    if (!ref || ref.channel!==selected) throw integrity()
    this.checkVersion(ref)
    await this.readImage(ref)
    const {hash,version,channel,installedOn}=ref
    await this.write({...this.state,downloaded:undefined,pending:{hash,version,channel,installedOn}})
  }
  async activate(selected?:Channel) {
    const {active,pending}=this.state
    // Leave the last good pointer intact until the trial opens its workspace.
    if (pending) await this.discardPending()
    if (pending && pending.channel===selected) {
      try {
        this.checkVersion(pending)
        return await this.openImage(pending,true)
      } catch (error) {
        const previous=active && await this.openImage(active,false)
        if (!previous) throw error
        return {...previous,warning:'The update could not be opened. Benchline kept the previous build. Check for updates again in Settings.'}
      }
    }
    if (active) return this.openImage(active,false)
  }
  private async openImage(ref:Reference,trial:boolean) {
    // A cached Nightly must not hide a newer installer. A deliberate switch
    // from the current build to an earlier version on another channel is valid.
    if (compareVersions(ref.version,this.shipped.version)<0 &&
        (ref.channel===this.shipped.channel || ref.installedOn!==this.shipped.version)) return
    const payload=await this.readImage(ref)
    const root=await mkdtemp(join(this.directory,'image-'))
    try {
      const directories=new Set(payload.files.map(item=>dirname(join(root,item.path))))
      // Drain in-flight writes before cleanup, even on a full disk.
      await waitForAll([...directories].map(dir=>mkdir(dir,{recursive:true,mode:0o700})))
      for (let i=0;i<payload.files.length;i+=16) {
        await waitForAll(payload.files.slice(i,i+16).map(item=>
          writeFile(join(root,item.path),Buffer.from(item.data,'base64'),{flag:'wx',mode:item.path==='probe'?0o700:0o600})))
      }
    } catch(err) { await rm(root,{recursive:true,force:true}); throw err }
    return {root,trial,build:{version:ref.version,channel:ref.channel},confirm:async()=>{
      if (trial) await this.write({active:ref,highest:{...this.state.highest,[ref.channel]:ref.version}})
    }}
  }
}
