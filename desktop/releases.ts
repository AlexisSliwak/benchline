import { createHash, randomUUID, verify } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { channels, projectUrl, repository, type Build, type Channel } from '../shared/services'
import { atomic, missing, readJson } from './storage'

export type Target = {platform:string; arch:string; engine:string}
export type Candidate = Build & {name:string; digest?:string}
export type Reference = Build & {hash:string; installedOn?:string}
type ReleaseFile = {path:string; data:string}
type Payload = Build & Target & {format:1; repo:string; files:ReleaseFile[]}
type GithubRelease = {tag_name:string; prerelease:boolean; draft:boolean; assets:{name:string;digest?:string}[]}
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
export function chooseRelease(rows:GithubRelease[], channel:Channel, target:Target):Candidate|undefined {
  if (!Array.isArray(rows)) throw error('GitHub sent an unreadable release list. Try checking again.','ENETWORK')
  const candidates:Candidate[]=[]
  for (const row of rows) {
    if (row?.draft!==false || row.prerelease!==(channel==='nightly') || typeof row.tag_name!=='string' || !row.tag_name.startsWith('v')) continue
    const version = row.tag_name.slice(1)
    if (withdrawn.has(version) || channelFor(version)!==channel || !Array.isArray(row.assets)) continue
    const name = assetName(version,target)
    const asset = row.assets.find(item => item?.name===name)
    if (asset) candidates.push({version,channel,name,digest:asset.digest || undefined})
  }
  return candidates.sort((a,b)=>compareVersions(b.version,a.version))[0]
}

// Fetch only from the configured repository. Never follow a release-provided
// URL to an arbitrary destination, and never send credentials or local data.
async function download(url:string, limit:number, signal:AbortSignal, redirects=0):Promise<Buffer> {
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
    return download(new URL(location,parsed).href,limit,signal,redirects+1)
  }
  if (response.status===403 || response.status===429)
    throw error('GitHub is limiting requests. Wait a few minutes and check again.','ERATELIMIT')
  if (!response.ok || !response.body)
    throw error('GitHub could not serve this release. Retry or open the releases page.','ENETWORK')
  if (Number(response.headers.get('content-length'))>limit) throw integrity()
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
    }
  } finally { await reader.cancel().catch(()=>{}) }
  return Buffer.concat(chunks)
}

export class Releases {
  constructor(readonly target:Target,readonly folder?:string) {}
  async latest(channel:Channel,signal:AbortSignal) {
    if (this.folder) {
      const names=await readdir(this.folder)
      const suffix='-'+this.target.platform+'-'+this.target.arch+'.blupdate'
      const rows=names.filter(n=>n.startsWith('Benchline-')&&n.endsWith(suffix)).map(name=>{
        const version=name.slice('Benchline-'.length,-suffix.length)
        return {tag_name:'v'+version,prerelease:channelFor(version)==='nightly',draft:false,assets:[{name}]}
      })
      return chooseRelease(rows,channel,this.target)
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
  async bytes(candidate:Candidate,signal:AbortSignal) {
    const {version,channel,name}=candidate
    if (channelFor(version)!==channel || name!==assetName(version,this.target)) throw integrity()
    let bytes:Buffer
    if (this.folder) {
      const path=join(this.folder,name)
      const file=await lstat(path)
      if (!file.isFile() || file.size>maxBundle) throw integrity()
      bytes=await readFile(path,{signal})
    } else {
      bytes=await download(`${projectUrl}/releases/download/v${version}/${name}`,maxBundle,signal)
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

type Installed = {active?:Reference; pending?:Reference; highest?:Partial<Record<Channel,string>>}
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
      for (const ref of [state.active,state.pending]) {
        if (ref && (channelFor(ref.version)!==ref.channel || !Object.hasOwn(channels,ref.channel) || !/^[a-f0-9]{64}$/.test(ref.hash))) throw integrity()
      }
      for (const [k,v] of Object.entries(state.highest ?? {})) if (channelFor(v)!==k) throw integrity()
      // A new installation shares the old user data directory. Retire
      // only the two mistaken references, preserving every other rollback
      // limit and all historical benchmark metadata.
      let changed=false
      for (const key of ['active','pending'] as const) {
        const ref=state[key]
        if (ref && withdrawn.has(ref.version)) { delete state[key]; changed=true }
      }
      if (state.highest) for (const channel of ['stable','nightly'] as const) {
        const version=state.highest[channel]
        if (version && withdrawn.has(version)) { delete state.highest[channel]; changed=true }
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
  async discardPending() {
    if (this.state.pending) await this.write({...this.state,pending:undefined})
  }
  async stage(bytes:Buffer,build:Build) {
    verifyBundle(bytes,this.publicKey,this.target,build)
    const highest=this.state.highest?.[build.channel]
    if ((highest && compareVersions(build.version,highest)<0) ||
        (this.shipped.channel===build.channel && compareVersions(build.version,this.shipped.version)<0))
      throw error('This release is older than a trusted installation on the selected channel. Check for a newer release.')
    const hash=digest(bytes)
    const temp=join(this.directory,randomUUID()+'.tmp')
    try {
      await writeFile(temp,bytes,{mode:0o600,flag:'wx',flush:true})
      await rename(temp,join(this.directory,hash+'.blupdate'))
    } finally { await rm(temp,{force:true}).catch(()=>{}) }
    await this.write({...this.state,pending:{hash,version:build.version,channel:build.channel,installedOn:this.shipped.version}})
  }
  async activate(selected:Channel) {
    const {active,pending}=this.state
    // Leave the last good pointer intact until the trial opens its workspace.
    if (pending) await this.discardPending()
    const ref=pending?.channel===selected ? pending : active
    if (!ref) return
    // A cached Nightly must not hide a newer installer. A deliberate switch
    // from the current build to an earlier version on another channel is valid.
    if (compareVersions(ref.version,this.shipped.version)<0 &&
        (ref.channel===this.shipped.channel || ref.installedOn!==this.shipped.version)) return
    const file=join(this.directory,ref.hash+'.blupdate')
    const info=await lstat(file)
    if (!info.isFile() || info.size>maxBundle) throw integrity()
    const bytes=await readFile(file)
    if (digest(bytes)!==ref.hash) throw integrity()
    const payload=verifyBundle(bytes,this.publicKey,this.target,ref)
    const root=await mkdtemp(join(this.directory,'image-'))
    try {
      for (const item of payload.files) {
        const path=join(root,item.path)
        await mkdir(dirname(path),{recursive:true,mode:0o700})
        await writeFile(path,Buffer.from(item.data,'base64'),{flag:'wx',mode:item.path==='probe'?0o700:0o600})
      }
    } catch(err) { await rm(root,{recursive:true,force:true}); throw err }
    return {root,build:{version:ref.version,channel:ref.channel},confirm:async()=>{
      if (ref===pending) await this.write({active:ref,highest:{...this.state.highest,[ref.channel]:ref.version}})
    }}
  }
}
