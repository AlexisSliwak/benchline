export const repository = 'AlexisSliwak/benchline'
export const projectUrl = 'https://github.com/' + repository
export type Channel = 'stable' | 'nightly'
export const channels = {stable:'Stable',nightly:'Nightly'}
export interface Build { channel: Channel; version:string }
export const changedRelease='The release has changed. Review the current version and channel before continuing.'
export function matchesBuild(reviewed:unknown,offer?:Build) {
  return !!offer && !!reviewed && typeof reviewed==='object' && 'channel' in reviewed && 'version' in reviewed &&
    reviewed.channel===offer.channel && reviewed.version===offer.version
}
export interface UpdateState {
  running:Build
  selected:Channel
  phase:'idle'|'checking'|'current'|'available'|'installing'|'ready'|'error'
  checkedAt?:number
  candidate?:Build
  notes?:string
  installers?:string[]
  installerOnly?:boolean
  downloadBytes?:number
  installerBytes?:Partial<Record<string,number>>
  downgrade?:boolean
  downloadCanceled?:boolean
  refreshing?:boolean
  verifying?:boolean
  progress?:{received:number; total?:number}
  error?:string
  packaged:boolean
  source:'github'|'folder'
}
export interface BackupReview {
  token:string
  tasks:number
  runs:number
  examples:number
  latestSavedAt:number|null
  channel:Channel
  outputs:number
  bytes:number
  taskImpact:{missing:number; changed:number; added:number; missingNames:string[]; changedNames:string[]}|null
  runImpact:{missing:number; changed:number; added:number; unavailable:number; missingIds:string[]; changedIds:string[]}|null
}
export interface LogEntry { at:number; event:string; detail:string; problem:boolean }
export interface Feedback { kind:'bug'|'suggestion'; title:string; details:string; includeLogs:boolean; reviewedLog?:string }
export interface ReportReview {
  token:string
  name:string
  taskId:string
  startedAt:number
  example:boolean
  state:'completed'|'stopped'|'interrupted'
  samples:number
  total:number
  failures:number
  processes:number
  iterations:number
  warmupSamples:number
  failedWarmups:number
  previewSamples:number
  retainedSamples:number
}
