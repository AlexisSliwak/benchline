import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Bridge, OnceProgress, OnceResult } from '../shared/model'

function listen<T>(name: string, listener: (data: T) => void) {
  const handler = (_event: IpcRendererEvent, data: T) => listener(data)
  ipcRenderer.on(name, handler)
  return () => { ipcRenderer.removeListener(name, handler) }
}
const bridge: Bridge = {
  load: () => ipcRenderer.invoke('session'),
  save: (workspace,finishDraft) => ipcRenderer.invoke('save', workspace,finishDraft),
  saveDraft: draft => ipcRenderer.invoke('save-draft',draft),
  saveView: view => ipcRenderer.invoke('save-view',view),
  backup: () => ipcRenderer.invoke('backup'),
  previewBackup: () => ipcRenderer.invoke('preview-backup'),
  restoreBackup: token => ipcRenderer.invoke('restore-backup',token),
  cancelImport: token => ipcRenderer.invoke('cancel-import',token),
  previewReport: () => ipcRenderer.invoke('preview-report'),
  importReport: token => ipcRenderer.invoke('import-report',token),
  diagnostics: () => ipcRenderer.invoke('diagnostics'),
  exportDiagnostics: () => ipcRenderer.invoke('export-diagnostics'),
  feedback: report => ipcRenderer.invoke('feedback',report),
  checkUpdates: channel => ipcRenderer.invoke('check-updates',channel),
  cancelUpdatePreview: () => ipcRenderer.invoke('cancel-update-preview'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  restart: () => ipcRenderer.invoke('restart'),
  openReleases: () => ipcRenderer.invoke('open-releases'),
  onUpdates: callback => listen<{ state: Parameters<typeof callback>[0]; alert:boolean }>('updates', e=>callback(e.state,e.alert)),
  getRun: id => ipcRenderer.invoke('read-run', id),
  removeRun: id => ipcRenderer.invoke('delete-run', id),
  start: (task, label) => ipcRenderer.invoke('start', task, label),
  runOnce(task, progress) {
    // Invoke can resolve ahead of queued samples. Finish on the same stream as progress.
    const token = crypto.randomUUID()
    return new Promise<OnceResult>((resolve, reject) => {
      const unsubscribe = listen<OnceProgress | OnceResult>('once-progress:' + token, event => {
        if (!('state' in event)) return progress(event)
        unsubscribe()
        resolve(event)
      })
      ipcRenderer.invoke('run-once', task, token).catch(error => { unsubscribe(); reject(error) })
    })
  },
  stop: () => ipcRenderer.invoke('stop'),
  exportRun: (id, format) => ipcRenderer.invoke('export', id, format),
  exportTask: task => ipcRenderer.invoke('export-task', task),
  importTask: () => ipcRenderer.invoke('import-task'),
  pick: kind => ipcRenderer.invoke('pick', kind),
  openFolder: (kind, id, index) => ipcRenderer.invoke('open-folder', kind, id, index),
  control: action => ipcRenderer.send('control', action),
  onProgress: callback => listen('progress', callback),
  onTelemetry: callback => listen('telemetry', callback),
  onMaximized: callback => listen('maximized', callback)
}
contextBridge.exposeInMainWorld('benchline', bridge)
