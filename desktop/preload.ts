import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Bridge, DisplayRun, OnceProgress, OnceResult, Progress } from '../shared/model'
import type { UpdateState } from '../shared/services'

function listen<T>(name: string, listener: (data: T) => void) {
  const handler = (_event: IpcRendererEvent, data: T) => listener(data)
  ipcRenderer.on(name, handler)
  return () => { ipcRenderer.removeListener(name, handler) }
}
// Electron prefixes rejections from the main process with the channel. Keep only the actionable message.
const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args).catch((error: unknown) => {
  const prefix = `Error invoking remote method '${channel}': Error: `
  if (error instanceof Error && error.message.startsWith(prefix)) error.message = error.message.slice(prefix.length)
  throw error
})
// Progress and updates after the snapshot can arrive before React subscribes.
// Use the same ordered event stream for the boundary and the queued events.
let ready=false
ipcRenderer.once('session-ready',()=>{ ready=true })
function fromSession<T>(name:string) {
  const pending:T[]=[]
  const release=listen<T>(name,event=>{ if (ready) pending.push(event) })
  return (callback:(event:T)=>void)=>{
    release()
    const off=listen<T>(name,event=>{ if (ready) callback(event) })
    for (const event of pending.splice(0)) callback(event)
    return off
  }
}
const onUpdate=fromSession<{state:UpdateState;alert:boolean}>('updates')
const bridge: Bridge = {
  load: () => invoke('session'),
  save: (workspace,finishDraft) => invoke('save', workspace,finishDraft),
  saveDraft: draft => invoke('save-draft',draft),
  saveView: view => invoke('save-view',view),
  backup: () => invoke('backup'),
  cancelTransfer: () => invoke('cancel-transfer'),
  previewBackup: () => invoke('preview-backup'),
  restoreBackup: token => invoke('restore-backup',token),
  cancelImport: token => invoke('cancel-import',token),
  previewReport: () => invoke('preview-report'),
  importReport: token => invoke('import-report',token),
  diagnostics: () => invoke('diagnostics'),
  exportDiagnostics: () => invoke('export-diagnostics'),
  feedback: report => invoke('feedback',report),
  checkUpdates: channel => invoke('check-updates',channel),
  cancelUpdatePreview: () => invoke('cancel-update-preview'),
  installUpdate: reviewed => invoke('install-update',reviewed),
  cancelDownload: () => invoke('cancel-download'),
  openInstaller: name => invoke('open-installer',name),
  restart: reviewed => invoke('restart',reviewed),
  openReleases: () => invoke('open-releases'),
  onUpdates: callback => onUpdate(e=>callback(e.state,e.alert)),
  getRun(id: string, format?: 'compact'|'setup', receive?:(batch:string)=>void) {
    if (format!=='compact' || !receive) return invoke('read-run', id, format)
    // A and B can load concurrently. The header must arrive on the same
    // channel as its batches, since the invoke reply can overtake them.
    const token=crypto.randomUUID()
    return new Promise<DisplayRun>((resolve,reject)=>{
      const unsubscribe=listen<string|DisplayRun>('run-batch:'+token,event=>{
        if (typeof event==='string') {
          try { receive(event) }
          catch (error) { unsubscribe(); reject(error) }
        } else {
          unsubscribe()
          resolve(event)
        }
      })
      invoke('read-run',id,format,token).catch(error=>{unsubscribe();reject(error)})
    })
  },
  removeRun: id => invoke('delete-run', id),
  copyText: text => invoke('copy-text', text),
  start: (task, label) => invoke('start', task, label),
  setPaused: (id, paused) => invoke('set-paused',id,paused),
  runOnce(task, progress, step) {
    // Invoke can resolve ahead of queued samples. Finish on the same stream as progress.
    const token = crypto.randomUUID()
    return new Promise<OnceResult>((resolve, reject) => {
      const unsubscribe = listen<OnceProgress | OnceResult>('once-progress:' + token, event => {
        if (!('state' in event)) return progress(event)
        unsubscribe()
        resolve(event)
      })
      invoke('run-once', task, token, step).catch(error => { unsubscribe(); reject(error) })
    })
  },
  stop: () => invoke('stop'),
  exportRun: (id, format) => invoke('export', id, format),
  exportTask: task => invoke('export-task', task),
  importTask: () => invoke('import-task'),
  starterTasks: () => invoke('starter-tasks'),
  pick: kind => invoke('pick', kind),
  openFolder: (kind, id, index) => invoke('open-folder', kind, id, index),
  control: action => ipcRenderer.send('control', action),
  onProgress: fromSession<Progress>('progress'),
  onTelemetry: callback => listen('telemetry', callback),
  onMaximized: callback => {
    const off=listen('maximized', callback)
    ipcRenderer.send('control','window-state')
    return off
  }
}
contextBridge.exposeInMainWorld('benchline', bridge)
