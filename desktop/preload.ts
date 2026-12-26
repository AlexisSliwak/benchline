import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Bridge, OnceProgress, OnceResult } from '../shared/model'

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
  installUpdate: () => invoke('install-update'),
  cancelDownload: () => invoke('cancel-download'),
  openInstaller: name => invoke('open-installer',name),
  restart: () => invoke('restart'),
  openReleases: () => invoke('open-releases'),
  onUpdates: callback => listen<{ state: Parameters<typeof callback>[0]; alert:boolean }>('updates', e=>callback(e.state,e.alert)),
  getRun: (id: string, format?: 'compact') => invoke('read-run', id, format),
  removeRun: id => invoke('delete-run', id),
  copyText: text => invoke('copy-text', text),
  start: (task, label) => invoke('start', task, label),
  runOnce(task, progress) {
    // Invoke can resolve ahead of queued samples. Finish on the same stream as progress.
    const token = crypto.randomUUID()
    return new Promise<OnceResult>((resolve, reject) => {
      const unsubscribe = listen<OnceProgress | OnceResult>('once-progress:' + token, event => {
        if (!('state' in event)) return progress(event)
        unsubscribe()
        resolve(event)
      })
      invoke('run-once', task, token).catch(error => { unsubscribe(); reject(error) })
    })
  },
  stop: () => invoke('stop'),
  exportRun: (id, format) => invoke('export', id, format),
  exportTask: task => invoke('export-task', task),
  importTask: () => invoke('import-task'),
  pick: kind => invoke('pick', kind),
  openFolder: (kind, id, index) => invoke('open-folder', kind, id, index),
  control: action => ipcRenderer.send('control', action),
  onProgress: callback => listen('progress', callback),
  onTelemetry: callback => listen('telemetry', callback),
  onMaximized: callback => listen('maximized', callback)
}
contextBridge.exposeInMainWorld('benchline', bridge)
