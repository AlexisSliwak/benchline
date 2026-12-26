import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describeError, runInfo, type Active, type OnceProgress, type OnceResult, type Progress, type Run, type Session, type Task, type Workspace } from '../shared/model'
import { optionsError, safeId, taskError, validateWorkspace } from '../shared/validate'
import { machineInfo } from './examples'
import { artifactDir, benchmark, makeRun, type Runtime } from './runner'
import { Storage, atomic, atomicText, missing, readJson, reportChunks } from './storage'
import { restoreView, type View } from '../shared/preferences'
import type { Draft } from '../shared/drafts'
import { formatLog, issueDraft } from '../shared/feedback'
import { projectUrl, type Feedback } from '../shared/services'
import { BackupManager, exportBackup, externalDestination } from './backup'
import { importReport, loadReport } from './reports'
import { fitWindow, type WindowState } from './windows'
import { Diagnostics, recovery } from './diagnostics'
import { Installation, Releases } from './releases'
import { Updater } from './updates'
import { identifyProfile } from './removal'
import type { Launch } from './boot'

const user=app.getPath('userData')
const store = new Storage(join(user, 'workspace'))
const backups = new BackupManager(store)
const log = new Diagnostics(user)
const windowPath = join(user,'window.json')
let base:string
let runtime:Runtime
let machine:ReturnType<typeof machineInfo>
let updates:Updater
let confirmBuild:Launch['confirm']
let stagedReport:{token:string;run:Run}|undefined
let operation:Promise<unknown>|undefined
let transfer:AbortController|undefined
const page = join(__dirname, '..', 'ui', 'index.html')
let win: BrowserWindow | undefined
let active: Active | null = null
let live: Run | null = null
let stop: AbortController | undefined
let stopOnce: AbortController | undefined
let pending: Promise<void> | undefined
let closing = false
let launching: Promise<void> | undefined
let mayClose = false
let previewEnabled = true
let showSystem = true

function idle(allowRun=false) {
  if (!allowRun && (live || launching)) throw Error('Wait for the benchmark to finish or stop it first.')
  if (closing || operation) throw Error('Wait for the current operation to finish and try again.')
}
async function exclusive<T>(action:()=>Promise<T>,allowRun=false) {
  idle(allowRun)
  operation = Promise.resolve().then(action)
  try { return await operation as T } finally { operation=undefined }
}
function transferable<T>(action:(signal:AbortSignal)=>Promise<T>,allowRun=false) {
  return exclusive(async()=>{
    const controller=transfer=new AbortController()
    try { return await action(controller.signal) }
    catch (error) {
      if (controller.signal.aborted && (error===controller.signal.reason || (error instanceof Error && error.name==='AbortError'))) return null
      throw error
    } finally { transfer=undefined }
  },allowRun)
}
async function applySettings(workspace:Workspace) {
  await updates.configure(workspace.prefs)
  previewEnabled = workspace.prefs.savePreviews
  showSystem = workspace.prefs.showSystem
}

function send(channel: string, payload: unknown) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
}
function progress(payload: Progress) { send('progress', payload) }

async function perform(run: Run, controller: AbortController) {
  await benchmark(run, runtime, controller.signal, {
    active(item) {
      active = item
      progress({ type: 'active', id: run.id, active: item })
    },
    async finished(sample) {
      progress({ type: 'sample', id: run.id, sample })
      await store.sample(run.id, sample)
    }
  })
  try { await store.finish(run) }
  catch (error) {
    run.error = `Could not finalize history · ${describeError(error)}`
    run.state = 'interrupted'
  } finally {
    log.record(run.state==='interrupted'?'interrupted':run.state==='stopped'?'stopped':run.failed?'failed':'completed')
    active = null
    live = null
    stop = undefined
    progress({ type: 'end', info: runInfo(run) })
  }
}
function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === pathToFileURL(page).href
}
function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event)) throw Error('Untrusted sender.')
    try { return await fn(...args as A) }
    catch (error) {
      log.record(channel.startsWith('save')?'write':channel==='read-run'||channel==='session'?'read':
        channel==='feedback'?'feedback':channel==='start'?'launch':
        /import|backup|report|export/.test(channel)?'transfer':'operation',error)
      throw Error(recovery(error,channel))
    }
  })
}
function connect(initial?: Pick<Session,'workspace'|'history'>) {
  handle('session', async (): Promise<Session> => {
    // Only the first session reuses the startup reads. Reloads read the disk again.
    const first = initial
    initial = undefined
    const [workspace, all, view] = await Promise.all([first?.workspace ?? store.workspace(), first?.history ?? store.list(), store.view()])
    const history = live ? all.filter(h => h.id !== live?.id) : all
    if (!first) await applySettings(workspace)
    const draft=await store.draft(workspace)
    const restored=restoreView(view,history)
    if (confirmBuild) { await confirmBuild(); confirmBuild=undefined }
    return {
      workspace, draft, history, machine, live, active, updates:updates.state,
      bundledPaths: {node:process.execPath, examples:runtime.examples},
      view:restored, maximized:!!win?.isMaximized(),
      platform: process.platform, warning: store.warnings.join('\n') || undefined
    }
  })
  handle('save-draft',(draft:Draft|null)=>{
    if (operation) throw Error('Wait for the current operation to finish before editing.')
    return store.saveDraft(draft)
  })
  handle('save', async (workspace: Workspace,finishDraft?:boolean) => {
    if (operation) throw Error('Try saving again once the current operation finishes.')
    const changed=workspace.prefs.channel!==updates.state.selected
    // A restart saves in-memory edits first. Verify the existing workspace before that write, too.
    if (changed || updates.state.phase==='ready') {
      await store.save(workspace,finishDraft===true,()=>applySettings(workspace))
      if (changed) log.record('saved')
    } else {
      await store.save(workspace,finishDraft===true)
      await applySettings(workspace)
    }
  })
  handle('save-view', (view:View) => {
    const saved = operation ? undefined : store.saveView(view)
    if (view?.collapsed === true) stopMeters()
    else if (view?.collapsed === false && !meterTimer) telemetry()
    return saved
  })
  handle('read-run', (id: string, format?: unknown) => {
    if (format !== undefined && format !== 'compact') throw Error('Invalid report format.')
    return live && live.id === id ? live : store.read(id, format === 'compact')
  })
  handle('start', async (task: Task, label: string) => {
    idle()
    const run = makeRun(task, machine, label, task.preview ?? previewEnabled)
    const controller = new AbortController()
    stop = controller
    launching = store.create(run).then(() => {
      log.record('started')
      live = run
      progress({ type: 'start', run })
      pending = perform(run, controller)
    })
    try { await launching } finally { launching = undefined }
  })
  handle('run-once', (task: Task, token: string) => exclusive(async () => {
    if (!safeId(token)) throw Error('Invalid request ID.')
    // Validate the original options before replacing them. makeRun checks the resulting plan.
    const problem = optionsError(task?.options)
    if (problem) throw Error(problem)
    const run = makeRun({
      ...task, options: { ...task.options, iterations: 1, warmups: 0, keep: 'none' }
    }, machine, '', task.preview ?? previewEnabled)
    const report = (event: OnceProgress | OnceResult) => send('once-progress:' + token, event)
    stopOnce = new AbortController()
    try {
      await benchmark(run, runtime, stopOnce.signal, {
        active: active => report({ active }),
        async finished(sample) { report({ sample, previews: run.previews }) }
      })
      report({ state: run.state, error: run.error })
    } finally { stopOnce = undefined }
  }))
  handle('stop', () => { (stopOnce ?? stop)?.abort() })
  handle('delete-run', (id: string) => {
    if (operation) throw Error('Wait for the current operation to finish before deleting a run.')
    if (live?.id === id) throw Error('Stop the benchmark before deleting its record.')
    return store.remove(id)
  })
  handle('pick', async (kind: 'file' | 'directory' | 'program') => {
    const result = await dialog.showOpenDialog(win!, {
      title: kind === 'directory' ? 'Choose folder' : kind === 'program' ? 'Choose executable' : 'Choose file',
      properties: [kind === 'directory' ? 'openDirectory' : 'openFile', 'showHiddenFiles']
    })
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  handle('open-folder', async (kind: string, id?: string, index?: number) => {
    let path = store.root
    if (kind === 'artifacts') {
      if (!id || !safeId(id) || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0)
        throw Error('Invalid sample.')
      path = artifactDir(runtime, id, index)
    }
    if (!(await lstat(path)).isDirectory()) throw Error('Directory is unavailable.')
    const error = await shell.openPath(path)
    if (error) throw Error(error)
  })
  handle('import-task', async () => {
    const picked = await dialog.showOpenDialog(win!, {
      title:'Import a task or run configuration', properties:['openFile'],
      filters:[{name:'Benchline JSON',extensions:['json']}]
    })
    if (picked.canceled || !picked.filePaths[0]) return null
    const file = picked.filePaths[0]
    const info = await lstat(file)
    if (!info.isFile() || info.size > 64 * 1024 * 1024) throw Error('Select a JSON file no larger than 64 MiB.')
    const data = JSON.parse(await readFile(file,'utf8'))
    const task: Task = data?.task ?? data
    const problem = taskError(task)
    if (problem) throw Error('Invalid task. ' + problem)
    // The renderer always reviews a copy before saving. No importer executes commands.
    return task
  })
  const exportName = (name: string) => name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 70)
  async function exportFile(title: string, stem: string, ext: string, name: string, serialize: () => string | Iterable<string>, signal?:AbortSignal) {
    signal?.throwIfAborted()
    const { canceled, filePath } = await dialog.showSaveDialog(win!, {
      title, defaultPath: stem + '.' + ext, filters: [{ name, extensions: [ext] }]
    })
    if (canceled || !filePath) return false
    await externalDestination(store, filePath)
    await atomicText(filePath, serialize(),signal)
    return true
  }
  // The sandbox denies web clipboard permissions. Only the trusted window may write plain text.
  handle('copy-text', (text: unknown) => {
    if (typeof text !== 'string' || !text || text.length > 65536 || text.includes('\0')) throw Error('Invalid clipboard text.')
    return clipboard.writeText(text)
  })
  handle('export-task', (task: Task) => {
    const problem = taskError(task)
    if (problem) throw Error(problem)
    return exportFile('Export task configuration', exportName(task.name) + '.benchline', 'json', 'Benchline JSON',
      () => JSON.stringify({ format: 'benchline.task', version: 1, task }, null, 2))
  })
  handle('export', async (id: string, format: 'json' | 'csv') => {
    if (format !== 'json' && format !== 'csv') throw Error('Unknown format.')
    // A saved report remains exportable while a different run is in progress.
    return await transferable(async signal=>{
      const run = await store.read(id,false,signal)
      const stem = exportName(run.name) + '-' + run.id.slice(0, 8)
      return exportFile('Export benchmark',stem,format,format.toUpperCase(),()=>reportChunks(run,format),signal)
    },true) ?? false
  })
  handle('cancel-transfer',()=>transfer?.abort())
  handle('backup',()=>transferable(async signal=>{
    const picked=await dialog.showSaveDialog(win!,{
      title:'Back up workspace',defaultPath:'Benchline-'+new Date().toISOString().slice(0,10)+'.benchline-backup',
      filters:[{name:'Benchline workspace',extensions:['benchline-backup']}]
    })
    if (picked.canceled || !picked.filePath) return false
    await exportBackup(store,picked.filePath,signal)
    log.record('exported')
    return true
  }))
  handle('preview-backup',()=>transferable(async signal=>{
    const picked=await dialog.showOpenDialog(win!,{
      title:'Choose a workspace backup',properties:['openFile'],
      filters:[{name:'Benchline workspace',extensions:['benchline-backup']}]
    })
    if (picked.canceled || !picked.filePaths[0]) return null
    return backups.preview(picked.filePaths[0],signal)
  }))
  handle('restore-backup',(token:string)=>exclusive(async()=>{
    await backups.restore(token,applySettings)
    stagedReport=undefined
    log.record('restored')
  }))
  handle('preview-report',()=>transferable(async signal=>{
    const picked=await dialog.showOpenDialog(win!,{
      title:'Import a saved run',properties:['openFile'],
      filters:[{name:'Benchline JSON report',extensions:['json']}]
    })
    if (picked.canceled || !picked.filePaths[0]) return null
    const run=await loadReport(picked.filePaths[0],signal)
    const token=randomUUID()
    stagedReport={token,run}
    return {token,name:run.name,samples:run.samples.length,failures:run.failed,retained:run.samples.some(s=>s.artifact)}
  }))
  handle('import-report',(token:string)=>exclusive(async()=>{
    if (!stagedReport || stagedReport.token!==token) throw Error('This preview expired. Choose the report again.')
    const saved=await importReport(store,stagedReport.run)
    stagedReport=undefined
    log.record('savedRun')
    return saved
  }))
  handle('cancel-import',async(token:string)=>{
    if (operation || !token) return
    if (stagedReport?.token===token) stagedReport=undefined
    await backups.cancel(token)
  })
  handle('diagnostics',()=>log.entries())
  handle('export-diagnostics', () => exportFile('Export diagnostic log', 'Benchline-diagnostics', 'txt', 'Text',
    () => formatLog(log.entries()) + '\n'))
  handle('feedback',async(report:Feedback)=>{
    const draft=issueDraft(report,updates.state.running,process.platform,log.entries())
    if (draft.tooLong) throw Error('This draft is too long for the browser link. Shorten the description or omit diagnostics, then try again.')
    await shell.openExternal(draft.url)
  })
  handle('open-releases',()=>shell.openExternal(projectUrl+'/releases'))
  handle('check-updates',(channel?:unknown)=>{
    if (channel===undefined) return updates.check()
    if (channel!=='stable' && channel!=='nightly') throw Error('Invalid release channel.')
    return updates.previewChannel(channel)
  })
  handle('cancel-update-preview',()=>updates.cancelPreview())
  handle('open-installer',async(name:unknown)=>{
    const url=updates.installer(name)
    if (process.env.BENCHLINE_RELEASE_DIR && typeof name==='string') {
      const file=join(process.env.BENCHLINE_RELEASE_DIR,name)
      if (!(await lstat(file)).isFile()) throw Error('The installer has changed. Check for updates again.')
      shell.showItemInFolder(file)
    } else await shell.openExternal(url)
  })
  handle('install-update',()=>{
    idle()
    return updates.download()
  })
  handle('cancel-download',()=>updates.cancelDownload())
  handle('restart',async()=>{
    await exclusive(async()=>{
      const workspace=await store.workspace()
      validateWorkspace(workspace)
      if (workspace.prefs.channel!==updates.state.selected) throw Error('Save your release channel before restarting.')
      await updates.prepareRestart()
    })
    app.relaunch()
    app.quit()
  })
  ipcMain.on('control', (event, action: string) => {
    if (!trusted(event)) return
    if (action === 'minimize') win!.minimize()
    if (action === 'maximize') win!.isMaximized() ? win!.unmaximize() : win!.maximize()
    if (action === 'close') win!.close()
  })
}
function counters() {
  return cpus().reduce((sum, { times }) => ({
    idle: sum.idle + times.idle,
    total: sum.total + times.user + times.nice + times.irq + times.sys + times.idle
  }), { idle: 0, total: 0 })
}
let meterTimer:NodeJS.Timeout|undefined
function stopMeters() {
  clearTimeout(meterTimer)
  meterTimer = undefined
}
function telemetry(previous?:ReturnType<typeof counters>) {
  const now = showSystem && win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() ? counters() : undefined
  if (now && previous) {
    const cpu = 100 * (1 - (now.idle - previous.idle) / Math.max(1, now.total - previous.total))
    send('telemetry', { cpu: Math.min(100, Math.max(0, cpu)), used: totalmem() - freemem() })
  }
  // Take a short first sample so the CPU delta never spans a collapsed sidebar.
  meterTimer = setTimeout(telemetry, now && !previous ? 180 : 1800, now).unref()
}
async function openWindow() {
  const mac = process.platform === 'darwin'
  let saved:WindowState|undefined
  try { saved=await readJson<WindowState>(windowPath) }
  catch(error) { if (!missing(error)) log.record('read',error) }
  const {maximized,...bounds}=fitWindow(saved,screen.getPrimaryDisplay().workArea,screen.getAllDisplays().map(d=>d.workArea))
  const window = new BrowserWindow({
    ...bounds, show: false,
    title: 'Benchline', backgroundColor: '#111214', frame: mac, titleBarStyle: 'hidden',
    ...(mac ? { trafficLightPosition: { x: 16, y: 16 } } : {}),
    icon: join(base, app.isPackaged ? '' : 'assets', 'icon.png'),
    webPreferences: {
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      preload: join(__dirname, 'preload.js'), webSecurity: true, webviewTag: false
    }
  })
  win = window
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event,url) => {
    // Restoring a backup and retrying an interrupted load both refresh
    // this exact document. External navigations stay blocked.
    if (url!==pathToFileURL(page).href) event.preventDefault()
  })
  window.webContents.session.setPermissionRequestHandler((_content, _permission, respond) => respond(false))
  window.webContents.session.setPermissionCheckHandler(() => false)
  let timer:NodeJS.Timeout|undefined
  let layout=Promise.resolve()
  function remember() {
    clearTimeout(timer)
    if (window.isDestroyed()) return
    const state={...window.getNormalBounds(),maximized:window.isMaximized()}
    layout=layout.then(()=>atomic(windowPath,state)).catch(error=>log.record('write',error))
  }
  function debounce() {
    clearTimeout(timer)
    if (!closing) timer=setTimeout(remember,250)
  }
  window.on('move',debounce)
  window.on('resize',debounce)
  window.on('maximize', () => { send('maximized', true); debounce() })
  window.on('unmaximize', () => { send('maximized', false); debounce() })
  // Temporary results have no session to reconnect to after a reload or crash.
  window.webContents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) stopOnce?.abort()
  })
  window.webContents.on('render-process-gone',async(_event,details)=>{
    stopOnce?.abort()
    if (closing || window.isDestroyed() || details.reason==='clean-exit') return
    log.record('renderer')
    const {response}=await dialog.showMessageBox(window,{
      type:'warning',buttons:['Reload workspace','Close Benchline'],defaultId:0,cancelId:1,
      message:'The Benchline window stopped unexpectedly.',
      detail:'Reload to reopen your saved work and recover any unfinished edits. Reloading does not start a command.'
    })
    if (closing || window.isDestroyed()) return
    if (response===0) window.webContents.reload()
    else window.close()
  })
  window.on('close', event => {
    if (mayClose) return
    event.preventDefault()
    if (closing) return
    if (live || launching || (stopOnce && !stopOnce.signal.aborted)) {
      const choice = dialog.showMessageBoxSync(window, {
        type: 'question', buttons: ['Keep running', 'Stop and close'], cancelId: 0, defaultId: 0,
        message: stopOnce ? 'Run once is in progress' : 'A benchmark is running',
        detail: stopOnce ? 'Closing Benchline stops the command or validator and discards these temporary results.'
          : 'Closing Benchline stops the active process. Completed samples will stay in history.'
      })
      if (choice !== 1) return
    }
    closing = true
    remember()
    stop?.abort()
    stopOnce?.abort()
    transfer?.abort()
    void (async () => {
      await Promise.allSettled([launching,operation,layout])
      updates.cancel()
      await updates.flush()
      await pending?.catch(error=>log.record('interrupted',error))
      await store.flush()
      await backups.cancel().catch(error=>log.record('transfer',error))
      await log.flush()
      mayClose = true
      if (!window.isDestroyed()) window.close()
    })()
  })
  window.on('closed', () => { stopMeters(); win = undefined; closing = false; mayClose = false })
  window.once('ready-to-show', () => {
    if (window.isDestroyed()) return
    const {x,y,width,height}=bounds
    if (screen.getPrimaryDisplay().workArea.width<=1 || screen.getPrimaryDisplay().workArea.height<=1)
      window.setBounds({x,y,width,height})
    if (maximized) window.maximize()
    window.show()
  })
  await window.loadFile(page)
  if (!closing && !window.isDestroyed())
    updates.startChecks(()=>!closing && !operation && !live && !launching && !!win)
}
export async function startApp(launch:Launch) {
  base=launch.root ?? (app.isPackaged ? process.resourcesPath : app.getAppPath())
  const probePath=join(base,app.isPackaged ? '' : 'bin',process.platform==='win32'?'probe.exe':'probe')
  runtime={examples:join(base,app.isPackaged?'workloads':'resources'),probe:existsSync(probePath)?probePath:undefined,artifacts:store.artifacts}
  machine=machineInfo(!!runtime.probe,launch.build.version)
  confirmBuild=launch.confirm
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  await app.whenReady()
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  await log.initialize()
  log.record('opened')
  if (launch.warning) { store.warnings.push(launch.warning); log.record('reverted') }
  await backups.recover()
  const initial = await store.initialize(runtime.examples,launch.trial)
  if (app.isPackaged && process.platform==='win32' && process.env.LOCALAPPDATA && !process.env.BENCHLINE_DATA_DIR)
    await identifyProfile(user,app.getPath('appData'),process.execPath,process.env.LOCALAPPDATA).catch(error=>log.record('write',error))
  if (store.warnings.length) log.record('recovered')
  let installation=launch.installation
  // A downloaded app can be running under an older bundled loader. Its
  // installation object predates deferred activation. Use this build's implementation.
  if (launch.root) {
    const {directory,publicKey,target,shipped}=installation
    installation=new Installation(directory,publicKey,target,shipped)
    await installation.load()
    if (launch.confirm) confirmBuild=async()=>{await launch.confirm!(); await installation.load()}
  }
  const releases=new Releases(installation.target,process.env.BENCHLINE_RELEASE_DIR)
  updates=new Updater(initial.workspace.prefs,launch.build,releases,installation,log,
    (state,alert)=>send('updates',{state,alert}),app.isPackaged)
  await applySettings(initial.workspace)
  connect(initial)
  await openWindow()
  app.on('activate', () => { if (!win) void openWindow() })
}
