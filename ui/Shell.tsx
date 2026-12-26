import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowLeftRight, ChevronRight, CircleHelp, Copy, Cpu, Download, History, MemoryStick, Minus, Monitor, PanelLeft, Plus, Redo2, RefreshCw, Search, Settings, Square, Undo2, X } from 'lucide-react'
import { displayShortcut, type Page } from '../shared/preferences'
import type { Machine, Run, RunInfo, Task, Telemetry, Workspace } from '../shared/model'
import { channels, type UpdateState } from '../shared/services'
import { api, amount, Button, IconButton, Logo, Modal, taskIcons } from './kit'

export type { Page } from '../shared/preferences'
export type SettingsPage = 'preferences' | 'updates' | 'help' | 'search'
export type Navigate = {
  go: (page: Page, id?: string) => void
  back?: Exclude<Page,'report'>
  create: () => void
  show: (page: SettingsPage) => void
}
function SystemMonitor({ machine }: { machine: Machine }) {
  const [info, set] = useState<Telemetry>()
  useEffect(() => api.onTelemetry(set),[])
  const ram = info ? 100 * info.used / machine.ram : undefined
  return <div className="system-monitor" title={machine.cpu + '\n' + machine.platform + ' · ' + amount(machine.ram)}>
    <div className="system-title"><Monitor size={15}/>Local machine<span className="grow"/><span className="online"/></div>
    <div className="meter-label"><Cpu size={14}/>CPU<span className="grow"/><strong>{info ? Math.round(info.cpu) + '%' : '—'}</strong></div>
    <div className="meter"><span style={{width:(info?.cpu || 0) + '%'}}/></div>
    <div className="meter-label"><MemoryStick size={14}/>Memory<span className="grow"/><strong>{ram !== undefined ? Math.round(ram) + '%' : '—'}</strong></div>
    <div className="meter memory"><span style={{width:(ram || 0) + '%'}}/></div>
  </div>
}
export function Shell({ workspace, task, live, machine, updates, dismissedUpdate, dismissUpdate, page, nav, platform, children, collapsed, setCollapsed, maximizedAtStart, undo, redo }: {
  maximizedAtStart:boolean; undo?:()=>void; redo?:()=>void
  updates:UpdateState
  dismissedUpdate?:string; dismissUpdate:(id:string)=>void
  workspace: Workspace; task?: Task; live: Run | null; machine: Machine; page: Page; nav: Navigate; platform: string; children: ReactNode
  collapsed: boolean; setCollapsed: (v: boolean) => void
}) {
  const [maximized, setMaximized] = useState(maximizedAtStart)
  const mac = platform === 'darwin'
  const {back} = nav
  const backLabel = 'Back to ' + (back==='compare' ? 'comparison' : back==='task' ? 'task' : 'run history')
  const {candidate,phase}=updates
  const updateId=candidate && candidate.version+'/'+phase
  const updateLabel=phase==='ready'?'Update ready':phase==='installing'?'Downloading update':phase==='error'?'Update failed':'Update available'
  useEffect(() => api.onMaximized(setMaximized), [])
  return <div className={`shell ${collapsed ? 'collapsed' : ''} ${mac ? 'mac' : ''} ${workspace.prefs.compact ? 'compact' : ''}`}>
    <aside aria-label="Workspace">
      <div className="brand"><Logo/><span>Benchline</span></div>
      <Button className="new-task" icon={Plus} onClick={nav.create} title="New task" aria-label="New task">
        <span>New task</span><kbd>{displayShortcut(workspace.prefs.shortcuts.create,mac)}</kbd>
      </Button>
      <div className="task-list-head"><span>Tasks</span><span>{workspace.tasks.length}</span></div>
      <div className="task-list">{workspace.tasks.map(t => {
        const Icon = taskIcons[t.icon]
        return <button key={t.id} className={`nav-item task-link ${page === 'task' && t.id === task?.id ? 'current' : ''}`}
          title={t.name} aria-label={t.name} aria-current={page === 'task' && t.id === task?.id ? 'page' : undefined}
          onClick={() => nav.go('task',t.id)}><Icon/><span className="ellipsis">{t.name}</span>
          {live?.taskId === t.id ? <i className={live.failed ? 'pulse has-failures' : 'pulse'}/> :
            <span className="task-count" title={t.processes.length + (t.processes.length === 1 ? ' process' : ' processes')}>{t.processes.length}</span>}
        </button>
      })}
        {!workspace.tasks.length && <div className="no-tasks">No tasks yet</div>}
      </div>
      <div className="sidebar-nav">
        <button className={`nav-item ${page === 'history' || page === 'report' ? 'current' : ''}`} title="Run history" onClick={() => nav.go('history')}>
          <History/><span>Run history</span></button>
        <button className={`nav-item ${page === 'compare' ? 'current' : ''}`} title="Compare runs" onClick={() => nav.go('compare')}>
          <ArrowLeftRight/><span>Compare runs</span></button>
      </div>
      <div className="sidebar-bottom">
        {!collapsed && workspace.prefs.showSystem && <SystemMonitor machine={machine}/>}
        <button className="nav-item" title="Settings" onClick={() => nav.show('preferences')}><Settings/><span>Settings</span></button>
        <button className="nav-item" title="Help & shortcuts" onClick={() => nav.show('help')}><CircleHelp/><span>Help &amp; shortcuts</span></button>
      </div>
    </aside>
    <div className="content">
      <div className="titlebar">
        <IconButton size={17} icon={PanelLeft} label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)}/>
        {back && <Button className="report-back" size="sm" icon={ArrowLeft} aria-label={backLabel} title={backLabel} onClick={()=>nav.go(back)}>
          <span>{backLabel}</span>
        </Button>}
        <button type="button" className="quick-search" aria-label="Find tasks and runs" onClick={() => nav.show('search')}>
          <Search size={15}/><span>Find tasks or runs</span><kbd>{displayShortcut(workspace.prefs.shortcuts.search, mac)}</kbd>
        </button>
        <span className="grow"/>
        {workspace.prefs.notifyUpdates && candidate && updateId && dismissedUpdate!==updateId &&
          <div className="update-actions" role="status">
          <button className="update-notice" aria-haspopup="dialog" onClick={()=>nav.show('updates')}
            aria-label={updateLabel+' · '+channels[candidate.channel]+' '+candidate.version}
            title={'Review '+channels[candidate.channel]+' '+candidate.version}>
            {phase==='ready' ? <RefreshCw size={15}/> : <Download size={15}/>}
            <span>{updateLabel}</span>
            <span className="ellipsis">{candidate.version}</span>
            <ChevronRight size={14}/>
          </button>
          <IconButton icon={X} size={14} label="Dismiss update" onClick={()=>dismissUpdate(updateId)}/>
          </div>}
        {live && (page !== 'task' || task?.id !== live.taskId) && <button className={'live-link' + (live.failed ? ' has-failures' : '')} onClick={() => nav.go('task',live.taskId)}>
          <i className="pulse"/><span className="ellipsis">{live.name}</span> · {live.completed}/{live.total}
          {!!live.failed && <span aria-live="polite">{live.failed} {live.failed === 1 ? 'failure' : 'failures'}</span>}</button>}
        {(undo || redo) && <div className="title-actions">
          <IconButton icon={Undo2} size={15} disabled={!undo} label="Undo task edit" onClick={undo}/>
          <IconButton icon={Redo2} size={15} disabled={!redo} label="Redo task edit" onClick={redo}/>
        </div>}
        {!mac && <div className="window-controls">
          <button aria-label="Minimize" onClick={() => api.control('minimize')}><Minus size={15}/></button>
          <button aria-label={maximized ? 'Restore' : 'Maximize'} onClick={() => api.control('maximize')}>{maximized ? <Copy size={12}/> : <Square size={12}/>}</button>
          <button aria-label="Close window" onClick={() => api.control('close')}><X size={16}/></button>
        </div>}
      </div>
      <main key={page + (task?.id ?? '')}>{children}</main>
    </div>
  </div>
}
export function SearchTasks({ tasks, history, recent, choose, open, close }: {
  tasks: Task[]; history:RunInfo[]; recent:string[]; choose: (id: string) => void; open:(id:string)=>void; close: () => void
}) {
  const [query, search] = useState('')
  const [i, select] = useState(0)
  const text = query.trim().toLowerCase()
  const matches = text ? tasks.filter(t => [t.name,...t.processes.map(p => p.name)].join(' ').toLowerCase().includes(text)) : tasks
  const runs = text ? history.filter(h=>[h.name,h.label].join(' ').toLowerCase().includes(text)) : history
  // A recently opened report may be far older than the six newest runs.
  const reports = text ? runs.slice(0,50) : runs.filter((run,index)=>index<6 || recent.includes(run.id))
  const results = [
    ...matches.map(t=>({id:t.id,key:'task-'+t.id,Icon:taskIcons[t.icon],label:t.name,run:false,action:()=>choose(t.id)})),
    ...reports.map(r=>({id:r.id,key:'run-'+r.id,Icon:History,label:r.name + ' · ' + (r.label || new Date(r.startedAt).toLocaleString()),run:true,action:()=>open(r.id)}))
  ]
  if (!text) results.sort((a,b)=>(recent.includes(a.id)?recent.indexOf(a.id):99)-(recent.includes(b.id)?recent.indexOf(b.id):99))
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  // Scroll only when the user moves the selection or changes the query, never on hover or live updates.
  useLayoutEffect(() => { list.current?.children[i]?.scrollIntoView({block:'nearest'}) }, [i, query])
  return <Modal title="Find tasks & runs" width={540} close={close}>
    <div className="modal-body search-modal" onKeyDown={e => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const n = Math.max(0, Math.min(i + (e.key === 'ArrowDown' ? 1 : -1), results.length - 1))
        select(n)
        // A focused result keeps focus with the highlight so Enter opens what is shown. Up from the first returns to the query.
        if (!(e.target instanceof HTMLInputElement)) {
          const next = e.key === 'ArrowUp' && !i ? e.currentTarget.querySelector('input') : list.current?.children[n] as HTMLElement | undefined
          next?.focus()
        }
      }
      if (e.key === 'Enter' && results[i] && e.target instanceof HTMLInputElement) {
        e.preventDefault()
        results[i].action()
      }
    }}>
      <div className="search-field"><Search size={17}/><input autoFocus placeholder="Search tasks, processes or saved runs…" aria-label="Search tasks"
        role="combobox" aria-autocomplete="list" aria-expanded={results.length > 0} aria-controls={listId}
        aria-activedescendant={results[i] ? listId + results[i].key : undefined} value={query} onChange={e => { search(e.target.value); select(0) }}/></div>
      <div className="search-results" role="listbox" id={listId} aria-label="Results" ref={list}>
        {results.map(({id,key,label,Icon,run,action},idx) =>
          <button key={key} id={listId + key} type="button" role="option" aria-selected={idx === i} className={`nav-item ${idx === i ? 'current' : ''}`}
            onFocus={() => select(idx)} onClick={action}>
            <Icon/><span className="ellipsis">{label}</span><span className="grow"/>
            <small className="muted">{!text && recent.includes(id) ? 'Recent' : run ? 'Run' : 'Task'}</small><ChevronRight/>
          </button>)}
      </div>
      {text && runs.length > reports.length && <p className="note" role="status">Showing {reports.length} of {runs.length} matching runs. Refine the search to see the others.</p>}
      {!results.length && <p className="note">No matching tasks or saved runs.</p>}
    </div>
  </Modal>
}
