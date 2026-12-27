import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Copy, Download, RefreshCw, RotateCcw } from 'lucide-react'
import { formatLog } from '../shared/feedback'
import { describeError } from '../shared/model'
import type { LogEntry } from '../shared/services'
import { api, Button, dateTime, IconButton, label } from './kit'
import { FilterField, matchesWords } from './SettingsSearch'

export function DiagnosticEvents({working,exportLog}:{working:boolean;exportLog:()=>void}) {
  const [entries,setEntries]=useState<LogEntry[]>([])
  const [loading,wait]=useState(true)
  const [error,fail]=useState('')
  const [attempt,refresh]=useState(0)
  const [filters,setFilters]=useState({query:'',eventType:'',onlyProblems:false})
  const {query,eventType,onlyProblems}=filters
  const [context,includeContext]=useState(false)
  const [outcome,setOutcome]=useState<{entries:LogEntry[];count:number;text:string;copied:boolean}>()
  const tools=useRef<HTMLDivElement>(null)
  const log=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let active=true
    void api.diagnostics().then(rows=>{
      if (active) setEntries(rows)
    },error=>{
      if (active) fail(describeError(error))
    }).finally(()=>{if (active) wait(false)})
    return ()=>{active=false}
  },[attempt])
  const rows=useMemo(()=>entries.map(entry=>({
    ...entry, time:dateTime(entry.at,true), iso:new Date(entry.at).toISOString()
  })),[entries])
  const types=useMemo(()=>{
    const counts=new Map<string,number>()
    for (const row of rows) counts.set(row.event,(counts.get(row.event) ?? 0)+1)
    // A refresh can age every instance of the selected event out of the log.
    if (eventType && !counts.has(eventType)) counts.set(eventType,0)
    return [...counts].sort(([a],[b])=>a.localeCompare(b))
  },[rows,eventType])
  const change=(part:Partial<typeof filters>)=>{
    const next={...filters,...part}
    setFilters(next)
    if (!next.query.trim() && !next.onlyProblems && !next.eventType) includeContext(false)
  }
  const filtered=!!query.trim() || onlyProblems || !!eventType
  const nearby=filtered && context
  const matches=useMemo(()=>new Set(rows.filter(row=>(!onlyProblems || row.problem) && (!eventType || row.event===eventType) &&
    matchesWords(query,[row.event,row.detail,row.time,row.iso].join(' ')))),[rows,query,onlyProblems,eventType])
  // Keep the original order and show overlapping groups of events only once.
  const shown=useMemo(()=>nearby ? rows.filter((_,i)=>rows.slice(Math.max(0,i-2),i+3).some(row=>matches.has(row))) :
    [...matches],[rows,matches,nearby])
  const result=outcome?.entries===shown ? outcome : undefined
  const copy=async(entries:LogEntry[])=>{
    const text=formatLog(entries)
    const snapshot={entries:shown,count:entries.length,text}
    try {await api.copyText(text);setOutcome({...snapshot,copied:true})}
    catch {setOutcome({...snapshot,copied:false})}
  }
  useLayoutEffect(()=>{
    if (log.current) log.current.scrollTop=0
  },[query,onlyProblems,nearby,eventType])
  return <>
    <p className="hint">The last 250 events stay on this device. Commands, paths, credentials and output are excluded. Export saves the entire log.</p>
    <div className="diagnostic-tools" ref={tools}>
      <div className="row">
        <FilterField label="Filter local events" clearLabel="Clear event filter" query={query} change={query=>change({query})} placeholder="Event, detail or date"/>
        <div className="select">
          <select aria-label="Event type" value={eventType} onChange={e=>change({eventType:e.target.value})}>
            <option value="">All event types</option>
            {types.map(([name,count])=><option key={name} value={name} label={name+' ('+count+')'}/>)}
          </select><ChevronDown size={15} aria-hidden/>
        </div>
      </div>
      <div className="row">
        <Button size="sm" aria-pressed={onlyProblems} onClick={()=>change({onlyProblems:!onlyProblems})}>Problems only</Button>
        <Button size="sm" aria-pressed={nearby} disabled={!filtered} onClick={()=>includeContext(!context)}
          title="Include the two events before and after each match">Show context</Button>
        <span className="hint grow" role="status">{loading?'Loading…':(filtered?shown.length+' of ':'')+label(rows.length,'event')}
          {nearby && ' · '+label(matches.size,'match','matches')}</span>
        {filtered && <IconButton icon={RotateCcw} label="Clear event filters" onClick={()=>{
          change({query:'',eventType:'',onlyProblems:false})
          tools.current?.querySelector('input')?.focus()
        }}/>}
      </div>
      <div className="row">
        <Button size="sm" icon={Copy} disabled={working||!shown.length} onClick={()=>copy(shown)}>Copy shown</Button>
        {nearby && <Button size="sm" icon={Copy} disabled={working||!matches.size}
          title="Copy only the highlighted matches, without surrounding events" onClick={()=>copy([...matches])}>Copy matches</Button>}
        <span className="grow"/>
        <Button size="sm" icon={Download} data-log-export disabled={working||!rows.length} onClick={exportLog}>{filtered?'Export full log':'Export log'}</Button>
        <IconButton icon={RefreshCw} label="Refresh" disabled={working||loading} onClick={()=>{
          wait(true);fail('');setOutcome(undefined);refresh(attempt+1)
        }}/>
      </div>
      {error && <div className="hint red" role="alert">{error}</div>}
      {result && <div className="hint row" role="status">{result.copied?'Copied '+label(result.count,'event')+'.':
        <>Clipboard unavailable. Select and copy the text below.<button className="link" onClick={()=>setOutcome(undefined)}>Back to events</button></>}</div>}
    </div>
    {result?.copied===false ? <textarea className="mono diagnostic-text" aria-label="Events to copy" value={result.text} readOnly onFocus={e=>e.currentTarget.select()}/> :
      <div className="diagnostic-log" role="log" aria-live="off" ref={log} tabIndex={0} aria-label="Local events">
        {!shown.length && !loading && !error && <p className="hint">{rows.length?'No matching events.':'No events yet.'}</p>}
        {shown.map((row,i)=><div key={row.at+'-'+i} className={nearby && matches.has(row)?'log-match':undefined}>
          <time title={row.iso} dateTime={row.iso}>{row.time}</time><div>{row.event}{row.detail && <span className="red">{row.detail}</span>}</div>
        </div>)}
      </div>}
  </>
}
