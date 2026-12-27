import type { Preferences } from '../shared/model'
import { changedRelease, channels, matchesBuild, type Build, type Channel, type UpdateState } from '../shared/services'
import { recovery, UserError, type Diagnostics } from './diagnostics'
import { assetName, compareVersions, installerUrl, type Candidate, type Installation, type Releases } from './releases'

type Options = Pick<Preferences,'channel'|'updateChoice'|'autoCheck'|'autoDownload'|'notifyUpdates'>
type Notify = (state:UpdateState, alert:boolean)=>void
type Check = {controller:AbortController; automatic:boolean; state:UpdateState; candidate?:Candidate}
type Transfer = {controller:AbortController; automatic:boolean; done:Promise<UpdateState>}
const checkInterval=6*60*60*1000
const busyRetry=60_000

function message(error:unknown,source?:UpdateState['source']) {
  const {code,name} = (error || {}) as {code?:string; name?:string}
  if (name==='TimeoutError' || code==='ETIMEDOUT') return 'The update request timed out. Check your connection and try again.'
  if (code && ['EINTEGRITY','ERUNTIME','EWORKSPACE','ERATELIMIT','ENETWORK'].includes(code)) return (error as Error).message
  if (code && ['ENOSPC','EACCES','EPERM','EBUSY'].includes(code)) return recovery(error,'update')
  if (source==='folder' && (code==='ENOENT' || code==='ENOTDIR'))
    return 'The local release folder or file is unavailable. Check that the drive is connected and try again.'
  if (code==='ENOENT') return 'The downloaded release is missing. Check for updates to download it again.'
  return 'Could not reach the release source. Check your connection and try again.'
}

function offer({channel,version,notes,installers,installerOnly}:Candidate,running:Build) {
  const downgrade=channel!==running.channel && compareVersions(version,running.version)<0
  return {candidate:{channel,version},notes,installers,installerOnly,downgrade}
}

export class Updater {
  private timer?:NodeJS.Timeout
  private idle?:()=>boolean
  private request?:Check
  private transfer?:Transfer
  private candidate?:Candidate
  private preview?:Check
  private lastAlert?:string
  private canceledVersion?:string
  private current:UpdateState
  constructor(private prefs:Options, running:Build, private releases:Releases, private install:Installation,
              private log:Diagnostics, private notify:Notify, packaged:boolean) {
    this.current={running,selected:prefs.channel,phase:'idle',packaged,source:releases.folder?'folder':'github'}
    const cached=install.downloaded
    if (cached?.channel===prefs.channel && packaged &&
        (cached.channel!==running.channel || compareVersions(cached.version,running.version)>0)) {
      this.candidate={...cached,name:assetName(cached.version,install.target)}
      this.current={...this.current,...offer(this.candidate,running),phase:'ready'}
    }
  }
  get state() { return this.current }
  private get enabled() { return this.state.packaged && this.prefs.updateChoice && this.prefs.autoCheck }
  startChecks(idle:()=>boolean) {
    this.idle=idle
    this.schedule()
  }
  private schedule(delay=12_000) {
    clearTimeout(this.timer)
    const idle=this.idle
    if (!idle || !this.enabled) return
    this.timer=setTimeout(()=>{
      if (!idle() || this.request || this.transfer || this.preview) return this.schedule(busyRetry)
      void this.check(true)
    },delay).unref()
  }
  private publish(fields:Partial<UpdateState>, alert=false) {
    this.current={...this.current,...fields}
    if (this.current.phase!=='installing' || this.current.verifying) delete this.current.progress
    this.notify(this.state,alert)
    return this.state
  }
  private abortTransfer() {
    this.transfer?.controller.abort()
    if (this.state.progress) this.publish({progress:undefined})
  }
  async configure(prefs:Options) {
    const changed=prefs.channel!==this.prefs.channel
    const reschedule=changed || prefs.autoCheck!==this.prefs.autoCheck || prefs.updateChoice!==this.prefs.updateChoice
    if (this.transfer && (changed || (this.transfer.automatic && (!prefs.autoDownload || !prefs.autoCheck || !prefs.updateChoice)))) {
      this.abortTransfer()
      if (changed || this.state.verifying) await this.flush()
    }
    if (changed && (this.install.pending || this.install.downloaded)) await this.install.discardPending()
    this.prefs=prefs
    if (changed) {
      this.canceledVersion=undefined
      // Save adopts the latest preview, including an in-flight request, without another lookup.
      if (this.preview?.state.selected===prefs.channel) {
        this.request?.controller.abort()
        this.adopt(this.preview)
        this.preview=undefined
        return
      }
      this.cancelPreview()
      this.request?.controller.abort()
      this.request=undefined
      this.candidate=undefined
      this.publish(this.idleState(prefs.channel))
    } else if (!this.enabled && this.request?.automatic) {
      this.request.controller.abort()
      this.request=undefined
      if (this.state.phase==='checking') this.publish(this.idleState(prefs.channel))
      else if (this.state.refreshing) this.publish({refreshing:undefined})
    }
    if (reschedule) this.schedule()
  }
  private idleState(selected:Channel):UpdateState {
    const {running,packaged,source}=this.state
    return {running,packaged,source,selected,phase:'idle',candidate:undefined,notes:undefined,installers:undefined,
      downloadBytes:undefined,installerBytes:undefined,downgrade:undefined,downloadCanceled:undefined,
      installerOnly:undefined,checkedAt:undefined,error:undefined,verifying:undefined,refreshing:undefined}
  }
  cancelPreview() {
    this.preview?.controller.abort()
    this.preview=undefined
  }
  cancel() {
    clearTimeout(this.timer)
    this.idle=undefined
    this.cancelPreview()
    this.request?.controller.abort()
    this.request=undefined
    this.abortTransfer()
  }
  async flush() { await this.transfer?.done }
  async pauseAutomaticDownload() {
    if (!this.transfer?.automatic) return
    this.abortTransfer()
    await this.flush()
    this.schedule(busyRetry)
  }
  private adopt(check:Check,alert=false) {
    this.request=check.state.phase==='checking' ? check : undefined
    this.candidate=check.candidate
    const state=this.publish(check.state,alert)
    if (!this.request) this.schedule(checkInterval)
    return state
  }
  async previewChannel(channel:Channel) {
    this.cancelPreview()
    if (channel===this.prefs.channel) return this.state.phase==='ready' ? this.state : this.check()
    if (this.transfer) throw Error('Finish or cancel the download before switching channels.')
    return this.lookup(channel,false)
  }
  async check(automatic=false) {
    if ((automatic && (!this.enabled || this.preview)) || this.request || this.transfer) return this.state
    return this.lookup(this.prefs.channel,automatic)
  }
  private async lookup(channel:Channel,automatic:boolean) {
    const controller=new AbortController()
    const selected=channel===this.prefs.channel
    // Keep a postponed download usable when a refresh cannot reach the feed.
    const ready=selected && this.state.phase==='ready' ? this.state : undefined
    const check:Check={controller,automatic,state:{...this.idleState(channel),phase:'checking',
      checkedAt:selected?this.state.checkedAt:undefined}}
    if (!selected) this.preview=check
    else if (ready) {
      this.request=check
      this.publish({refreshing:true,error:undefined})
    }
    else this.adopt(check)
    const finish=(fields:Partial<UpdateState>,alert=false)=>{
      if (ready && !check.candidate) {
        check.candidate=this.candidate
        fields={...ready,error:fields.error}
      }
      check.state={...check.state,...fields,refreshing:undefined,checkedAt:Date.now()}
      return this.request===check ? this.adopt(check,alert) : check.state
    }
    this.log.record('checking')
    try {
      const candidate=await this.releases.latest(channel,AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]))
      if (controller.signal.aborted) return this.state
      if (!candidate) {
        this.log.record('updateError',{code:'ERUNTIME'})
        return finish({phase:'error',error:`No ${channels[channel]} release is available for this platform. Check later or open GitHub Releases.`})
      }
      if ((channel===this.state.running.channel && compareVersions(candidate.version,this.state.running.version)<=0) ||
          (ready?.candidate && compareVersions(candidate.version,ready.candidate.version)<=0)) {
        this.log.record('current')
        return finish({phase:'current'})
      }
      this.log.record('available')
      check.candidate=candidate
      const alert=automatic && this.enabled && this.prefs.notifyUpdates && this.lastAlert!==candidate.version
      if (alert) this.lastAlert=candidate.version
      const {downloadBytes,installerBytes}=candidate
      const state=finish({phase:'available',...offer(candidate,this.state.running),downloadBytes,installerBytes},alert)
      if (automatic && this.enabled && this.prefs.autoDownload && !candidate.installerOnly &&
          this.canceledVersion!==candidate.version && this.candidate===candidate) void this.download(true)
      return state
    } catch(error) {
      if (controller.signal.aborted) return this.state
      this.log.record('updateError',error)
      return finish({phase:'error',error:message(error,this.state.source)})
    }
  }
  installer(name:unknown) {
    if (typeof name!=='string') throw new UserError('Invalid installer name.')
    const candidate=this.preview?.candidate?.installers?.includes(name) ? this.preview.candidate : this.candidate
    if (!candidate || !candidate.installers?.includes(name)) throw new UserError('Check for updates again before choosing an installer.')
    return installerUrl(candidate,name,this.releases.target)
  }
  async download(automatic=false) {
    const candidate=this.candidate
    if (this.request || this.transfer || !candidate || candidate.installerOnly ||
        candidate.channel!==this.prefs.channel || this.state.phase!=='available')
      throw Error('Check the selected channel again before installing.')
    if (!this.state.packaged) throw Error('Run the Benchline installer from GitHub Releases to enable in-app updates.')
    if (automatic && (!this.enabled || !this.prefs.autoDownload)) return this.state
    // The lookup can outlive an idle period or the opening of another channel.
    if (automatic && (this.preview || this.idle?.() === false)) {
      this.schedule(busyRetry)
      return this.state
    }
    const controller=new AbortController()
    const done=this.receive(candidate,controller.signal)
    this.transfer={controller,automatic,done}
    try { return await done } finally { this.transfer=undefined }
  }
  private async receive(candidate:Candidate,signal:AbortSignal) {
    this.publish({phase:'installing',verifying:false,error:undefined,downloadCanceled:undefined})
    try {
      const request=AbortSignal.any([signal,AbortSignal.timeout(90000)])
      let timer:NodeJS.Timeout|undefined
      let received=0
      const report=(total?:number)=>{
        clearTimeout(timer)
        timer=undefined
        if (!request.aborted) this.publish({progress:{received,total}})
      }
      const data=await this.releases.bytes(candidate,request,(size,total)=>{
        if (request.aborted) return
        received=size
        // Report the first chunk immediately, then coalesce bursts without polling a stalled stream.
        if (!this.state.progress || total!==this.state.progress.total || size===total) report(total)
        else timer??=setTimeout(report,200,total)
      }).finally(()=>clearTimeout(timer))
      signal.throwIfAborted()
      this.publish({verifying:true})
      await this.install.stage(data,candidate,signal)
      signal.throwIfAborted()
      this.log.record('staged')
      return this.publish({phase:'ready',verifying:undefined})
    } catch(error) {
      if (signal.aborted) return this.publish({phase:'available',verifying:undefined,
        downloadCanceled:this.canceledVersion===candidate.version})
      this.log.record('updateError',error)
      if (error instanceof Error && 'code' in error && error.code==='EWORKSPACE') {
        this.candidate=undefined
        return this.publish({phase:'error',verifying:undefined,installers:[],installerBytes:undefined,
          downloadBytes:undefined,error:message(error)})
      }
      const source=this.state.verifying ? undefined : this.state.source
      return this.publish({phase:'error',verifying:undefined,error:message(error,source)})
    }
  }
  async cancelDownload() {
    if (!this.transfer) return
    this.canceledVersion=this.candidate?.version
    this.abortTransfer()
    await this.flush()
  }
  async prepareRestart(reviewed:unknown) {
    if (this.state.phase!=='ready') throw Error('Download an update before restarting.')
    if (!matchesBuild(reviewed,this.state.candidate) || !matchesBuild(reviewed,this.install.downloaded))
      throw new UserError(changedRelease)
    this.request?.controller.abort()
    this.request=undefined
    try { await this.install.requestRestart(this.prefs.channel) }
    catch(error) {
      this.log.record('updateError',error)
      this.publish({phase:'error',error:message(error)})
      throw Error(message(error))
    }
  }
}
