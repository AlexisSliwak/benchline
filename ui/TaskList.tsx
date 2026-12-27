import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownWideNarrow, Pin, PinOff, Search, X } from 'lucide-react'
import type { Task } from '../shared/model'
import { taskSorts, type View } from '../shared/preferences'
import { IconButton, Menu, taskIcons } from './kit'
import './task-list.css'

export type TaskOrder = {
  pinned:string[]; recent:string[]; taskSort:View['taskSort']
  sortTasks:(order:View['taskSort'])=>void; pinTask:(id:string)=>void
}

export function TaskList({tasks,current,live,collapsed,open,pinned,recent,taskSort,sortTasks,pinTask}:TaskOrder & {
  tasks:Task[]; current?:string; live?:{id:string;failed:boolean;paused:boolean}
  collapsed:boolean; open:(id:string)=>void
}) {
  const [filter,change]=useState<string>()
  const field=useRef<HTMLInputElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const list=useRef<HTMLDivElement>(null)
  const query=filter?.trim().toLowerCase()
  const sorted=useMemo(()=>{
    if (!pinned.length && !taskSort) return tasks
    const pins=new Map(pinned.map((id,i)=>[id,i]))
    const opened=new Map(recent.map((id,i)=>[id,i]))
    const names=taskSort==='name' ? new Intl.Collator(undefined,{numeric:true,sensitivity:'base'}) : undefined
    return tasks.toSorted((a,b)=>{
      const first=(pins.get(a.id) ?? pins.size)-(pins.get(b.id) ?? pins.size)
      if (first) return first
      if (names) return names.compare(a.name,b.name)
      if (taskSort==='recent') return (opened.get(a.id) ?? recent.length)-(opened.get(b.id) ?? recent.length)
      return taskSort==='processes' ? b.processes.length-a.processes.length : 0
    })
  },[tasks,taskSort,pinned,recent])
  const shown=useMemo(()=>{
    if (!query) return sorted
    const words=query.split(/\s+/)
    return sorted.filter(task=>{
      const title=task.name.toLowerCase()
      const rest=words.filter(word=>!title.includes(word))
      return !rest.length || task.processes.some(p=>rest.every(word=>p.name.toLowerCase().includes(word)))
    })
  },[sorted,query])
  useLayoutEffect(()=>{
    if (collapsed) change(undefined)
  },[collapsed])
  useLayoutEffect(()=>{
    if (!current || !list.current) return
    const link=list.current.querySelector<HTMLElement>('[aria-current="page"]')
    // Jumping to a task from global search should reveal it even with a filter active.
    if (!link) change(undefined)
    else link.scrollIntoView({block:'nearest'})
  },[current,collapsed])
  useLayoutEffect(()=>{
    const container=list.current
    if (!container) return
    if (container.contains(document.activeElement)) document.activeElement?.scrollIntoView({block:'nearest'})
    else if (query) container.scrollTop=0
    else container.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest'})
  },[shown])
  function closeFilter() {
    change(undefined)
    trigger.current?.focus()
  }
  return <>
    <div className="task-list-head">
      <span>Tasks</span><span>{query ? shown.length+' / ' : ''}{tasks.length}</span>
      <button className="icon-button filter-tasks" ref={trigger} type="button" title="Filter tasks" aria-label="Filter tasks"
        aria-pressed={filter!==undefined} onClick={()=>filter===undefined ? change('') : closeFilter()}><Search size={14}/></button>
      <Menu label="Sort tasks" description={taskSort ? taskSorts[taskSort] : 'Task order'} align="left"
        className={'icon-button sort-tasks'+(taskSort ? ' chosen' : '')} trigger={<ArrowDownWideNarrow size={15}/>}
        items={[
          {name:'Task order',active:!taskSort,action:()=>sortTasks(undefined)},
          ...(['name','recent','processes'] as const).map(key=>({name:taskSorts[key],active:taskSort===key,action:()=>sortTasks(key)}))
        ]}/>
    </div>
    {filter!==undefined && <div className="task-filter">
      <input ref={field} autoFocus value={filter} aria-label="Filter tasks by task or process name" maxLength={500}
        placeholder="Task or process…" onChange={event=>change(event.target.value)}
        onKeyDown={event=>{
          if (event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
          if (event.key==='Escape') {
            event.preventDefault()
            if (filter) change('')
            else closeFilter()
          }
          if (event.key==='ArrowDown' || event.key==='Enter') {
            event.preventDefault()
            const first=list.current?.querySelector<HTMLButtonElement>('.task-link')
            first?.focus()
            if (event.key==='Enter') first?.click()
          }
        }}/>
      <IconButton icon={X} label="Close task filter" size={14} onClick={closeFilter}/>
    </div>}
    <div className="task-list" ref={list} onKeyDown={event=>{
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
      if (event.key==='/' && !collapsed) {
        event.preventDefault()
        if (field.current) { field.current.focus(); field.current.select() }
        else change('')
        return
      }
      if (event.key==='Escape' && filter!==undefined) { change(undefined); return }
      if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return
      event.preventDefault()
      const links=[...event.currentTarget.querySelectorAll<HTMLButtonElement>('.task-link')]
      const target=event.target
      const index=links.findIndex(link=>target instanceof Node && link.parentElement?.contains(target))
      const next=event.key==='Home' ? 0 : event.key==='End' ? links.length-1 : index+(event.key==='ArrowDown' ? 1 : -1)
      if (next<0) field.current?.focus()
      else links[next]?.focus()
    }}>
      {shown.map(t=>{
        const Icon=taskIcons[t.icon]
        const active=t.id===current
        const pin=pinned.includes(t.id)
        return <div className="sidebar-task" key={t.id}>
          <button type="button" className={'nav-item task-link'+(active?' current':'')} onClick={()=>open(t.id)}
            title={pin ? t.name+' · Pinned' : t.name} aria-description={pin ? 'Pinned' : undefined} aria-label={t.name} aria-current={active ? 'page' : undefined}>
            <Icon/><span className="ellipsis">{t.name}</span>
            {live?.id===t.id ? <i className={live.failed ? 'pulse has-failures' : 'pulse'} data-paused={live.paused}/> :
              pin ? <Pin className="task-pin" aria-hidden/> :
              <span className="task-count" title={t.processes.length + (t.processes.length===1 ? ' process' : ' processes')}>{t.processes.length}</span>}
          </button>
          {!collapsed && <IconButton className="pin-task" size={14} label={(pin?'Unpin ':'Pin ')+t.name}
            icon={pin ? PinOff : Pin} onClick={()=>pinTask(t.id)}/>}
        </div>
      })}
      {!shown.length && <div className="no-tasks" role="status">{tasks.length ? 'No matching tasks' : 'No tasks yet'}</div>}
    </div>
  </>
}
