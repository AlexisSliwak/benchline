import type { Preferences } from '../shared/model'
import { channels, type Build, type UpdateState } from '../shared/services'
import { recovery, type Diagnostics } from './diagnostics'
import { compareVersions, type Candidate, type Installation, type Releases } from './releases'

type Options = Pick<Preferences,'channel'|'autoCheck'|'notifyUpdates'>
type Notify = (state:UpdateState, alert:boolean)=>void
function message(error:unknown) {
  const {code,name} = (error || {}) as {code?:string; name?:string}
  if (name==='TimeoutError' || code==='ETIMEDOUT') return 'The update request timed out. Check your connection and try again.'
  if (code && ['EINTEGRITY','ERUNTIME','ERATELIMIT','ENETWORK'].includes(code)) return (error as Error).message
  if (code && ['ENOSPC','EACCES','EPERM','EBUSY'].includes(code)) return recovery(error,'update')
  return 'Could not reach the release source. Check your connection and try again, or download the app from GitHub.'
}

export class Updater {
  private request?:AbortController
  private candidate?:Candidate
  private lastAlert?:string
  private current:UpdateState
  constructor(private prefs:Options, running:Build, private releases:Releases, private install:Installation,
              private log:Diagnostics, private notify:Notify, packaged:boolean) {
    this.current={running,selected:prefs.channel,phase:'idle',packaged,source:releases.folder?'folder':'github'}
  }
  get state() { return this.current }
  get installing() { return this.current.phase==='installing' }
  private publish(fields:Partial<UpdateState>, alert=false) {
    this.current={...this.current,...fields}
    this.notify(this.state,alert)
    return this.state
  }
  async configure(prefs:Options) {
    const changed=prefs.channel!==this.prefs.channel
    if (changed && this.installing) throw Error('Wait for the update to finish before switching channels.')
    if (changed && this.install.pending) await this.install.discardPending()
    this.prefs=prefs
    if (changed) {
      this.cancel()
      this.candidate=undefined
      this.publish({phase:'idle',selected:prefs.channel,checkedAt:undefined,candidate:undefined,error:undefined})
    }
  }
  cancel() {
    this.request?.abort()
    this.request=undefined
  }
  async check(automatic=false) {
    if (automatic && !this.prefs.autoCheck || this.request || this.state.phase==='ready') return this.state
    const controller=this.request=new AbortController()
    const channel=this.prefs.channel
    this.candidate=undefined
    this.publish({phase:'checking',error:undefined,candidate:undefined})
    this.log.record('checking')
    try {
      const candidate=await this.releases.latest(channel,AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]))
      if (controller.signal.aborted) return this.state
      if (!candidate) {
        this.log.record('updateError',{code:'ERUNTIME'})
        return this.publish({phase:'error',checkedAt:Date.now(),error:`No ${channels[channel]} release is available for this platform. Check later or open GitHub Releases.`})
      }
      if (channel===this.state.running.channel && compareVersions(candidate.version,this.state.running.version)<=0) {
        this.log.record('current')
        return this.publish({phase:'current',checkedAt:Date.now()})
      }
      this.log.record('available')
      this.candidate=candidate
      const alert=automatic && this.prefs.notifyUpdates && this.lastAlert!==candidate.version
      if (alert) this.lastAlert=candidate.version
      return this.publish({phase:'available',checkedAt:Date.now(),candidate:{channel,version:candidate.version}},alert)
    } catch(error) {
      if (controller.signal.aborted) return this.state
      this.log.record('updateError',error)
      return this.publish({phase:'error',error:message(error),checkedAt:Date.now()})
    } finally { if (this.request===controller) this.request=undefined }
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
      return this.publish({phase:'ready'})
    } catch(error) {
      this.log.record('updateError',error)
      return this.publish({phase:'error',error:message(error)})
    } finally { if (this.request===controller) this.request=undefined }
  }
}
