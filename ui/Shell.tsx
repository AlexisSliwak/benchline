import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowLeftRight, ChevronRight, CircleHelp, ClipboardPaste, Copy, Cpu, Download, History, MemoryStick, Minus, Monitor, PanelLeft, Pin, Plus, Redo2, RefreshCw, Search, Settings, SlidersHorizontal, Square, SquareTerminal, Undo2, X } from 'lucide-react'
import { displayShortcut, type Page } from '../shared/preferences'
import type { Machine, PauseState, Run, RunInfo, Task, Telemetry, Workspace } from '../shared/model'
import { channels, type UpdateState } from '../shared/services'
import { api, amount, Button, IconButton, Logo, Modal, taskIcons } from './kit'
import { panels, type SettingsTab } from './SettingsSearch'
import type { ProcessActions } from './Processes'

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
export function Shell({ workspace, task, pinned, live, pause, compact, machine, updates, dismissedUpdate, dismissUpdate, page, nav, platform, children, collapsed, setCollapsed, maximizedAtStart, undo, redo }: {
  pause: PauseState; compact: boolean
  maximizedAtStart:boolean; undo?:()=>void; redo?:()=>void
  pinned?:string[]
  updates:UpdateState
  dismissedUpdate?:string; dismissUpdate:(id:string)=>void
  workspace: Workspace; task?: Task; live: Run | null; machine: Machine; page: Page; nav: Navigate; platform: string; children: ReactNode
  collapsed: boolean; setCollapsed: (v: boolean) => void
}) {
  const [maximized, setMaximized] = useState(maximizedAtStart)
  const currentLink = useRef<HTMLButtonElement>(null)
  const tasks = useMemo(() => {
    if (!pinned?.length) return workspace.tasks
    const order = new Map(pinned.map((id,i)=>[id,i]))
    return workspace.tasks.slice().sort((a,b)=>(order.get(a.id) ?? order.size)-(order.get(b.id) ?? order.size))
  },[workspace.tasks,pinned])
  useLayoutEffect(() => {
    currentLink.current?.scrollIntoView({block:'nearest'})
  },[task?.id,page,pinned])
  const mac = platform === 'darwin'
  const {back} = nav
  const backLabel = 'Back to ' + (back==='compare' ? 'comparison' : back==='task' ? 'task' : 'run history')
  const {candidate,phase}=updates
  const updateId=candidate && candidate.version+'/'+phase
  const updateLabel=phase==='ready'?'Update ready':phase==='installing'?'Downloading update':phase==='error'?'Update failed':'Update available'
  useEffect(() => api.onMaximized(setMaximized), [])
  return <div className={`shell ${collapsed ? 'collapsed' : ''} ${mac ? 'mac' : ''} ${compact ? 'compact' : ''}`}>
    <aside aria-label="Workspace">
      <div className="brand"><Logo/><span>Benchline</span></div>
      <Button className="new-task" icon={Plus} onClick={nav.create} title="New task" aria-label="New task">
        <span>New task</span><kbd>{displayShortcut(workspace.prefs.shortcuts.create,mac)}</kbd>
      </Button>
      <div className="task-list-head"><span>Tasks</span><span>{workspace.tasks.length}</span></div>
      <div className="task-list" onKeyDown={event=>{
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
        if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return
        event.preventDefault()
        const links = [...event.currentTarget.querySelectorAll('button')]
        const index = links.findIndex(link=>link===event.target)
        const next = event.key==='Home' ? 0 : event.key==='End' ? links.length-1 : index+(event.key==='ArrowDown' ? 1 : -1)
        links[next]?.focus()
      }}>{tasks.map(t => {
        const Icon = taskIcons[t.icon]
        const current = page==='task' && t.id===task?.id
        const pin = pinned?.includes(t.id)
        return <button key={t.id} ref={current ? currentLink : undefined} className={`nav-item task-link ${current ? 'current' : ''}`}
          title={pin ? t.name+' · Pinned' : t.name} aria-description={pin ? 'Pinned' : undefined} aria-label={t.name} aria-current={current ? 'page' : undefined}
          onClick={() => nav.go('task',t.id)}><Icon/><span className="ellipsis">{t.name}</span>
          {live?.taskId === t.id ? <i className={live.failed ? 'pulse has-failures' : 'pulse'} data-paused={pause?.phase==='paused'}/> :
            pin ? <Pin className="task-pin" aria-hidden/> :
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
          {pause?.phase==='paused' ? <span>Paused</span> : <i className="pulse"/>}<span className="ellipsis">{live.name}</span> · {live.completed}/{live.total}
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
      <main key={page}>{children}</main>
    </div>
  </div>
}
const initialResults = {processes:50,runs:50}
const scopes=['All','Tasks','Processes','Runs','Actions'] as const
type Scope=typeof scopes[number]
export function SearchTasks({ tasks, history, recent, choose, nav, configure, templates, settings, add, close }: {
  tasks: Task[]; history:RunInfo[]; recent:string[]; choose: (id: string, process?:string) => void
  nav: Navigate; configure?: { name:string; open:()=>void }; close: () => void
  templates:()=>void; settings:(section:SettingsTab)=>void; add?:Pick<ProcessActions,'edit'|'paste'>
}) {
  const [query, search] = useState('')
  const [scope,filter]=useState<Scope>('All')
  const [highlight, select] = useState<string>()
  const [limit,setLimit] = useState(initialResults)
  const field = useRef<HTMLInputElement>(null)
  const text = query.trim().toLowerCase()
  function changeScope(value:Scope) {
    filter(value)
    select(undefined)
    setLimit(initialResults)
    field.current?.focus()
  }
  const {matches,processes,processCount,reports,total,nextRun,nextProcess} = useMemo(() => {
    const all=scope==='All'
    const matches = !all && scope!=='Tasks' ? [] : text ? tasks.filter(t=>t.name.toLowerCase().includes(text)) : tasks
    const processes = []
    let processCount=0, nextProcess=''
    const words=text.split(/\s+/)
    if (scope==='Processes' || all && text) for (const task of tasks) for (const [index,p] of task.processes.entries()) {
      const processName=p.name.toLowerCase()
      // A task-only match should not flood All with its entire list of processes.
      if (all && !words.some(word=>processName.includes(word))) continue
      if (!words.every(word=>processName.includes(word) || task.name.toLowerCase().includes(word))) continue
      const key='process-'+task.id+':'+p.id
      if (++processCount<=limit.processes) {
        const duplicate=task.processes.some(other=>other.id!==p.id && other.name===p.name)
        processes.push({task,p,key,row:duplicate ? ' · Row '+(index+1) : ''})
      } else if (!nextProcess) nextProcess=key
    }
    const runs = !all && scope!=='Runs' ? [] : text ? history.filter(h=>[h.name,h.label].join(' ').toLowerCase().includes(text)) : history
    // A recently opened report may be far older than the six newest runs.
    const visible = text || !all ? runs.slice(0,limit.runs) : runs.filter((run,index)=>index<6 || recent.includes(run.id))
    const labels = new Map<string,number>()
    const runLabel = (r:RunInfo) => r.label ? r.name+' · '+r.label : r.name
    for (const r of visible) {
      const label=runLabel(r)
      labels.set(label,(labels.get(label) ?? 0)+1)
    }
    const reports = visible.map(r=>{
      const label=runLabel(r)
      const stamp = !r.label || labels.get(label)!==1 ? ' · '+new Date(r.startedAt).toLocaleString() : ''
      return {id:r.id,label:label+stamp}
    })
    return {matches,processes,processCount,reports,total:runs.length,nextRun:runs[limit.runs],nextProcess}
  },[tasks,history,recent,text,scope,limit])
  function more(kind:keyof typeof limit, first:string) {
    field.current?.focus()
    setLimit({...limit,[kind]:limit[kind]+initialResults[kind]})
    select(first)
  }
  // Search destinations may navigate or open a form. Starting a command always takes a separate action.
  const actions = scope==='Actions' || scope==='All' && text ? [
    {key:'create',label:'New task',Icon:Plus,action:nav.create},
    {key:'templates',label:'Task templates',Icon:Copy,action:templates},
    ...(configure ? [{key:'configure',label:'Configure task · '+configure.name,Icon:SlidersHorizontal,action:configure.open}] : []),
    ...(add ? [{key:'add',label:'Add process',Icon:SquareTerminal,action:()=>add.edit()},
      {key:'paste',label:'Paste commands',Icon:ClipboardPaste,action:add.paste}] : []),
    {key:'history',label:'Run history',Icon:History,action:()=>nav.go('history')},
    {key:'compare',label:'Compare runs',Icon:ArrowLeftRight,action:()=>nav.go('compare')},
    ...panels.map(([key,name,Icon])=>({key:'settings-'+key,label:key==='general' ? 'Settings' : name,
      Icon:key==='general' ? Settings : Icon,action:()=>settings(key)})),
    {key:'help',label:'Help & shortcuts',Icon:CircleHelp,action:()=>nav.show('help')}
  ].filter(item=>item.label.split(' · ')[0].toLowerCase().includes(text)) : []
  const results = [
    ...matches.map(t=>({id:t.id,key:'task-'+t.id,Icon:taskIcons[t.icon],label:t.name,kind:'Task',action:()=>choose(t.id)})),
    ...processes.map(({task,p,key,row})=>({id:p.id,key,Icon:SquareTerminal,
      label:p.name+row+' · '+task.name,kind:'Process',action:()=>choose(task.id,p.id)})),
    ...reports.map(r=>({id:r.id,key:'run-'+r.id,Icon:History,label:r.label,kind:'Run',action:()=>nav.go('report',r.id)})),
    ...actions.map(item=>({...item,id:'',key:'action-'+item.key,kind:'Action'}))
  ]
  if (!text && scope==='All') results.sort((a,b)=>(recent.includes(a.id)?recent.indexOf(a.id):99)-(recent.includes(b.id)?recent.indexOf(b.id):99))
  const i = Math.max(0,results.findIndex(result=>result.key===highlight))
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  // Scroll only when the user moves the selection or changes the query, never on hover or live updates.
  useLayoutEffect(() => { list.current?.children[i]?.scrollIntoView({block:'nearest'}) }, [i, query, scope])
  return <Modal title="Find tasks & runs" width={540} close={close}>
    <div className="modal-body search-modal" onKeyDown={e => {
      if (e.nativeEvent.isComposing) return
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^[1-5]$/.test(e.key)) {
        e.preventDefault()
        changeScope(scopes[Number(e.key)-1])
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const n = Math.max(0, Math.min(i + (e.key === 'ArrowDown' ? 1 : -1), results.length - 1))
        select(results[n]?.key)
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
    <div className="search-scopes" role="group" aria-label="Search in">
      {scopes.map((name,index)=><button key={name} type="button" aria-pressed={scope===name} onClick={()=>changeScope(name)}
        title={name+' · Alt+'+(index+1)} aria-keyshortcuts={'Alt+'+(index+1)}>{name}</button>)}
    </div>
    <div className="search-field"><Search size={17}/><input autoFocus ref={field} placeholder={scope==='All' ? 'Search tasks, processes, runs or actions…' : 'Search '+scope.toLowerCase()+'…'} aria-label="Search tasks"
        role="combobox" aria-autocomplete="list" aria-expanded={results.length > 0} aria-controls={listId}
        aria-activedescendant={results[i] ? listId + results[i].key : undefined} value={query} onChange={e => { search(e.target.value); select(undefined); setLimit(initialResults) }}/></div>
      <div className="search-results" role="listbox" id={listId} aria-label="Results" ref={list}>
        {results.map(({id,key,label,Icon,kind,action},idx) =>
          <button key={key} id={listId + key} title={label} type="button" role="option" aria-selected={idx === i} className={`nav-item ${idx === i ? 'current' : ''}`}
            onFocus={() => select(key)} onClick={action}>
            <Icon/><span className="ellipsis">{label}</span><span className="grow"/>
            <small className="muted">{!text && scope==='All' && recent.includes(id) ? 'Recent' : kind}</small><ChevronRight/>
          </button>)}
      </div>
      {nextProcess && <div className="search-more">
        <p className="note" role="status">Showing {processes.length} of {processCount} matching processes.</p>
        <button className="link" onClick={()=>more('processes',nextProcess)}>Show more processes</button>
      </div>}
      {(text || scope==='Runs') && nextRun && <div className="search-more">
        <p className="note" role="status">Showing {reports.length} of {total} matching runs. Refine the search to see the others.</p>
        <button className="link" onClick={()=>more('runs','run-'+nextRun.id)}>Show more runs</button>
      </div>}
      {!results.length && <p className="note">{scope==='All' ? 'No matching tasks or saved runs.' :
        text ? 'No matching '+scope.toLowerCase()+'.' : 'No '+scope.toLowerCase()+' yet.'}</p>}
    </div>
  </Modal>
}
