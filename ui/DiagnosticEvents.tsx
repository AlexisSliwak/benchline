import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Copy, Download, RefreshCw } from 'lucide-react'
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
  const [query,change]=useState('')
  const [onlyProblems,filter]=useState(false)
  const [context,includeContext]=useState(false)
  const [outcome,setOutcome]=useState<{entries:LogEntry[];text:string;copied:boolean}>()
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
  const filtered=!!query.trim() || onlyProblems
  const nearby=filtered && context
  const matches=useMemo(()=>new Set(rows.filter(row=>(!onlyProblems || row.problem) &&
    matchesWords(query,[row.event,row.detail,row.time,row.iso].join(' ')))),[rows,query,onlyProblems])
  // Keep the original order and show overlapping groups of events only once.
  const shown=useMemo(()=>nearby ? rows.filter((_,i)=>rows.slice(Math.max(0,i-2),i+3).some(row=>matches.has(row))) :
    [...matches],[rows,matches,nearby])
  const result=outcome?.entries===shown ? outcome : undefined
  const copy=async()=>{
    const text=formatLog(shown)
    try {await api.copyText(text);setOutcome({entries:shown,text,copied:true})}
    catch {setOutcome({entries:shown,text,copied:false})}
  }
  useLayoutEffect(()=>{
    if (log.current) log.current.scrollTop=0
  },[query,onlyProblems,nearby])
  return <>
    <p className="hint">The last 250 events stay on this device. Commands, paths, credentials and output are excluded. Export saves the entire log.</p>
    <div className="diagnostic-tools">
      <div className="row">
        <FilterField label="Filter local events" clearLabel="Clear event filter" query={query} change={change} placeholder="Event, detail or date"/>
        <Button size="sm" aria-pressed={onlyProblems} onClick={()=>filter(!onlyProblems)}>Problems only</Button>
        <Button size="sm" aria-pressed={nearby} disabled={!filtered} onClick={()=>includeContext(!context)}
          title="Include the two events before and after each match">Show context</Button>
      </div>
      <div className="row">
        <span className="hint grow" role="status">{loading?'Loading…':(filtered?shown.length+' of ':'')+label(rows.length,'event')}</span>
        <Button size="sm" icon={Copy} disabled={working||!shown.length} onClick={copy}>Copy shown</Button>
        <Button size="sm" icon={Download} data-log-export disabled={working||!rows.length} onClick={exportLog}>{filtered?'Export full log':'Export log'}</Button>
        <IconButton icon={RefreshCw} label="Refresh" disabled={working||loading} onClick={()=>{
          wait(true);fail('');setOutcome(undefined);refresh(attempt+1)
        }}/>
      </div>
      {nearby && <p className="hint">{label(matches.size,'match','matches')} highlighted. Includes up to two events before and after each match.</p>}
      {error && <div className="hint red" role="alert">{error}</div>}
      {result && <div className="hint row" role="status">{result.copied?'Copied '+label(shown.length,'event')+'.':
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
