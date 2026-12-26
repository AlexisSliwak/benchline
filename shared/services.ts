export const repository = 'AlexisSliwak/benchline'
export const projectUrl = 'https://github.com/' + repository
export type Channel = 'stable' | 'nightly'
export const channels = {stable:'Stable',nightly:'Nightly'}
export interface Build { channel: Channel; version:string }
export interface UpdateState {
  running:Build
  selected:Channel
  phase:'idle'|'checking'|'current'|'available'|'installing'|'ready'|'error'
  checkedAt?:number
  candidate?:Build
  notes?:string
  installers?:string[]
  installerOnly?:boolean
  refreshing?:boolean
  verifying?:boolean
  error?:string
  packaged:boolean
  source:'github'|'folder'
}
export interface BackupReview {
  token:string
  tasks:number
  runs:number
  outputs:number
  bytes:number
}
export interface LogEntry { at:number; event:string; detail:string }
export interface Feedback { kind:'bug'|'suggestion'; title:string; details:string; includeLogs:boolean }
export interface ReportReview { token:string; name:string; samples:number; failures:number; retained:boolean }
