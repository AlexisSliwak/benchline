import type { Preferences } from '../shared/model'
import { channels, type Build, type Channel, type UpdateState } from '../shared/services'
import { recovery, type Diagnostics } from './diagnostics'
import { compareVersions, type Candidate, type Installation, type Releases } from './releases'

type Options = Pick<Preferences,'channel'|'autoCheck'|'notifyUpdates'>
type Notify = (state:UpdateState, alert:boolean)=>void
type Check = {controller:AbortController; state:UpdateState; candidate?:Candidate}
const checkInterval=6*60*60*1000
const busyRetry=60_000

function message(error:unknown) {
  const {code,name} = (error || {}) as {code?:string; name?:string}
  if (name==='TimeoutError' || code==='ETIMEDOUT') return 'The update request timed out. Check your connection and try again.'
  if (code && ['EINTEGRITY','ERUNTIME','ERATELIMIT','ENETWORK'].includes(code)) return (error as Error).message
  if (code && ['ENOSPC','EACCES','EPERM','EBUSY'].includes(code)) return recovery(error,'update')
  return 'Could not reach the release source. Check your connection and try again, or download the app from GitHub.'
}

export class Updater {
  private timer?:NodeJS.Timeout
  private idle?:()=>boolean
  private request?:AbortController
  private candidate?:Candidate
  private preview?:Check
  private lastAlert?:string
  private current:UpdateState
  constructor(private prefs:Options, running:Build, private releases:Releases, private install:Installation,
              private log:Diagnostics, private notify:Notify, packaged:boolean) {
    this.current={running,selected:prefs.channel,phase:'idle',packaged,source:releases.folder?'folder':'github'}
  }
  get state() { return this.current }
  get installing() { return this.current.phase==='installing' }
  startChecks(idle:()=>boolean) {
    this.idle=idle
    this.schedule()
  }
  private schedule(delay=12_000) {
    clearTimeout(this.timer)
    const idle=this.idle
    if (!idle || !this.state.packaged || !this.prefs.autoCheck || this.state.phase==='ready') return
    this.timer=setTimeout(()=>{
      // Leave the check due while the workspace or release source is busy.
      if (!idle() || this.request || this.preview?.state.phase==='checking') return this.schedule(busyRetry)
      void this.check(true)
    },delay).unref()
  }
  private publish(fields:Partial<UpdateState>, alert=false) {
    this.current={...this.current,...fields}
    this.notify(this.state,alert)
    return this.state
  }
  async configure(prefs:Options) {
    const changed=prefs.channel!==this.prefs.channel
    const reschedule=changed || prefs.autoCheck!==this.prefs.autoCheck
    if (changed && this.installing) throw Error('Wait for the update to finish before switching channels.')
    if (changed && this.install.pending) await this.install.discardPending()
    this.prefs=prefs
    if (changed) {
      // Keep an unsaved choice separate until Save or Install. Reuse its
      // result (or its in-flight request) without a second network check.
      if (this.preview?.state.selected===prefs.channel) {
        this.request?.abort()
        this.adopt(this.preview)
        this.preview=undefined
        return
      }
      this.cancel()
      this.candidate=undefined
      this.publish({phase:'idle',selected:prefs.channel,checkedAt:undefined,candidate:undefined,error:undefined})
    }
    if (reschedule) this.schedule()
  }
  cancelPreview() {
    this.preview?.controller.abort()
    this.preview=undefined
  }
  cancel() {
    clearTimeout(this.timer)
    this.cancelPreview()
    this.request?.abort()
    this.request=undefined
  }
  private adopt(check:Check,alert=false) {
    this.request=check.state.phase==='checking' ? check.controller : undefined
    this.candidate=check.candidate
    const state=this.publish(check.state,alert)
    // A manual check or a saved channel preview also refreshes the release list.
    if (!this.request) this.schedule(checkInterval)
    return state
  }
  async previewChannel(channel:Channel) {
    this.cancelPreview()
    if (channel===this.prefs.channel) return this.check()
    if (this.installing) throw Error('Wait for the update to finish before switching channels.')
    return this.lookup(channel,false)
  }
  async check(automatic=false) {
    if (automatic && !this.prefs.autoCheck || this.request || this.state.phase==='ready') return this.state
    return this.lookup(this.prefs.channel,automatic)
  }
  private async lookup(channel:Channel,automatic:boolean) {
    const controller=new AbortController()
    const check:Check={controller,state:{...this.state,selected:channel,phase:'checking',
      checkedAt:channel===this.state.selected?this.state.checkedAt:undefined,error:undefined,candidate:undefined}}
    if (channel===this.prefs.channel) this.adopt(check)
    else this.preview=check
    const finish=(fields:Partial<UpdateState>,alert=false)=>{
      check.state={...check.state,...fields,checkedAt:Date.now()}
      return this.request===controller ? this.adopt(check,alert) : check.state
    }
    this.log.record('checking')
    try {
      const candidate=await this.releases.latest(channel,AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]))
      if (controller.signal.aborted) return this.state
      if (!candidate) {
        this.log.record('updateError',{code:'ERUNTIME'})
        return finish({phase:'error',error:`No ${channels[channel]} release is available for this platform. Check later or open GitHub Releases.`})
      }
      if (channel===this.state.running.channel && compareVersions(candidate.version,this.state.running.version)<=0) {
        this.log.record('current')
        return finish({phase:'current'})
      }
      this.log.record('available')
      check.candidate=candidate
      const alert=automatic && this.prefs.autoCheck && this.prefs.notifyUpdates && this.lastAlert!==candidate.version
      if (alert) this.lastAlert=candidate.version
      return finish({phase:'available',candidate:{channel,version:candidate.version}},alert)
    } catch(error) {
      if (controller.signal.aborted) return this.state
      this.log.record('updateError',error)
      return finish({phase:'error',error:message(error)})
    }
  }
  async download() {
    const candidate=this.candidate
    if (this.request || !candidate || candidate.channel!==this.prefs.channel || this.state.phase!=='available')
      throw Error('Check the selected channel again before installing.')
    if (!this.state.packaged) throw Error('Run the Benchline installer from GitHub Releases to enable in-app updates.')
    const controller=this.request=new AbortController()
    this.publish({phase:'installing',error:undefined})
    try {
      const data=await this.releases.bytes(candidate,AbortSignal.any([controller.signal,AbortSignal.timeout(90000)]))
      if (controller.signal.aborted) return this.state
      await this.install.stage(data,candidate)
      this.log.record('staged')
      clearTimeout(this.timer)
      return this.publish({phase:'ready'})
    } catch(error) {
      this.log.record('updateError',error)
      return this.publish({phase:'error',error:message(error)})
    } finally { if (this.request===controller) this.request=undefined }
  }
}
