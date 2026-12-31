import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ChevronUp, CircleAlert, ListTree, Search, X } from 'lucide-react'
import { shortValue } from '../shared/command'
import { failureSearch, samplePhase, type FailurePhase } from '../shared/failureReview'
import { selected, type Run } from '../shared/model'
import { processLabels } from '../shared/processLabels'
import { failureGroups } from '../shared/quickDiagnosis'
import { Button, Dot, IconButton, label, Select } from './kit'
import { CopyResult } from './CopyResult'
import type { ProcessActions } from './Processes'
import './run-notice.css'

type ReviewProps = { run: Run; inspect: ProcessActions['inspect'] }
const pageSize = 6

function FailureReview({ run, inspect, names }: ReviewProps & { names: Record<string,string> }) {
  const [query, setQuery] = useState('')
  const [processId, setProcess] = useState('')
  const [phase, setPhase] = useState<FailurePhase>('all')
  const [grouped, setGrouped] = useState(false)
  const [selectedGroup, setSelectedGroup] = useState<number>()
  const [start, setStart] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const { task, samples } = run
  const review = useMemo(() => failureSearch(query),[query])
  const matches = useMemo(() => review.find(samples,processId,phase),[review,samples,processId,phase])
  const group = useMemo(() => grouped ? failureGroups(query) : undefined,[grouped,query])
  const groups = useMemo(() => group?.(samples,matches),[group,samples,matches])
  const detail = selectedGroup === undefined ? undefined : groups?.[selectedGroup]
  const results = detail?.indices ?? matches
  const listing = groups && !detail
  const size = listing ? groups.length : results.length
  const end = Math.min(start + pageSize,size)
  const pageOf = listing ? ' page of messages' : ' page of failures'
  const filtered = !!query || !!processId || phase !== 'all'
  function resetPage() {
    setSelectedGroup(undefined)
    setStart(0)
  }
  function find(value: string) {
    setQuery(value)
    resetPage()
  }
  function clear() {
    find('')
    search.current?.focus()
  }
  return <section className="panel failure-review" aria-label="Failed executions">
    <div className="row failure-tools">
      <div className="search-field"><Search size={16} aria-hidden/>
        <input ref={search} autoFocus aria-label="Find failures" placeholder="Error or iteration…" value={query}
          spellCheck={false} autoComplete="off" onChange={e => find(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) clear() }}/>
        {query && <IconButton label="Clear failure search" icon={X} size={15} onClick={clear}/>}
      </div>
      {run.processes > 1 && <Select label="Failure process" value={processId} options={{'':'All processes',...names}}
        set={value => { setProcess(value); resetPage() }}/>}
      {task.options.warmups > 0 && <Select label="Failure phase" value={phase} set={value => { setPhase(value); resetPage() }}
        options={{all:'All phases',warmup:'Warmups',measured:'Iterations'}}/>}
    </div>
    <div className="row failure-pages">
      <span role="status" className="grow">{size ?
        (size > pageSize ? (start+1) + '–' + end + ' of ' : '') + label(size,listing ? 'message' : 'failure') :
        'No matching failures.'}</span>
      {filtered && <Button size="sm" look="quiet" onClick={() => { clear(); setProcess(''); setPhase('all') }}>Clear failure filters</Button>}
      <Button size="sm" look="quiet" icon={ListTree} aria-pressed={grouped}
        title="Count each exact error message once per execution" onClick={() => { setGrouped(!grouped); resetPage() }}>Group by error</Button>
      {size > pageSize && <span className="row">
        <IconButton label={'First'+pageOf} icon={ChevronsLeft} aria-disabled={!start} onClick={() => setStart(0)}/>
        <IconButton label={'Previous'+pageOf} icon={ChevronLeft} aria-disabled={!start} onClick={() => setStart(Math.max(0,start-pageSize))}/>
        <IconButton label={'Next'+pageOf} icon={ChevronRight} aria-disabled={end===size} onClick={() => end < size && setStart(end)}/>
        <IconButton label={'Last'+pageOf} icon={ChevronsRight} aria-disabled={end===size}
          onClick={() => setStart(Math.floor((size-1)/pageSize)*pageSize)}/>
      </span>}
    </div>
    {listing && <p className="hint">One execution can have several messages. Choose a message to see its executions.</p>}
    {(detail ? [detail] : groups?.slice(start,end))?.map(({message,indices},i) => {
      const text = shortValue(message || 'No error details recorded',240)
      const count = label(indices.length,'execution')
      return <div className="failure-group" key={selectedGroup ?? start+i}>
        <button aria-label={detail ? 'Back to messages' : 'Show ' + count + ' · ' + text}
          onClick={() => {
            setSelectedGroup(detail ? undefined : start+i)
            setStart(selectedGroup === undefined ? 0 : selectedGroup - selectedGroup % pageSize)
          }}>
          {detail && <><ArrowLeft size={15} aria-hidden/>Back to messages</>}
          <span className="ellipsis" title={text}>{text}</span>
          {!detail && <><span>{count}</span><ChevronRight size={15} aria-hidden/></>}
        </button>
        {detail && message && <CopyResult text={message} name="Copy grouped error" compact/>}
      </div>
    })}
    {!listing && results.slice(start,end).map(index => {
      const sample = samples[index]
      const spec = task.processes.find(p => p.id===sample.processId)
      if (!spec) return null
      const name = names[spec.id]
      const message = shortValue((detail?.message ?? review.message(sample)) || 'No error details recorded',240)
      const stage = samplePhase(sample)
      return <button key={index} className="failure-row" aria-haspopup="dialog" onClick={() => inspect(spec,sample)}
        aria-label={'Inspect failure · Execution ' + (index+1) + ' · ' + name + ' · ' + stage + ' · ' + message}>
        <span className="row"><Dot color={spec.color}/><b className="ellipsis" title={name}>{name}</b></span>
        <span>{stage}</span>
        <span className="ellipsis" title={message}>{message}</span>
        {sample.errors.length > 1 && <span className="red">+{sample.errors.length-1}</span>}
        <ChevronRight size={15} aria-hidden/>
      </button>
    })}
  </section>
}

export function RunNotice({ run, inspect, paused }: ReviewProps & { paused: boolean }) {
  const [hidden, setHidden] = useState('')
  const [open, setOpen] = useState(false)
  const names = useMemo(() => {
    const specs = selected(run.task)
    const labels = processLabels(specs.map(p=>p.name),(name,n)=>n+' · '+name)
    return Object.fromEntries(specs.map((p,i) => [p.id,labels[i]]))
  },[run.task])
  const error = useMemo(()=>run.failed ? run.samples.findLast(s=>s.errors.length>0) : undefined,[run.failed,run.samples])
  const spec = run.task.processes.find(p => p.id === error?.processId)
  const key = [run.id,run.state,run.failed,run.error].join(':')
  if (hidden === key || (!error && !run.error && run.state !== 'stopped')) return null
  const state = {stopped:'Benchmark stopped',interrupted:'Benchmark interrupted',
    running:paused ? 'Benchmark paused' : 'Benchmark continuing',completed:'Completed'}[run.state]
  return <>
    <div className={'run-notice ' + (error || run.error ? 'failed' : '')} role="alert">
      <CircleAlert size={18}/>
      <div><strong>{run.error || state + (run.failed ? ' · ' + label(run.failed,'failed execution') : '')}</strong>
        {error && spec ? <div className="notice-detail">
          <p>{names[spec.id]} · {samplePhase(error)} · {error.errors[0] || 'No error details recorded'}</p>
          {error.errors[0] && <CopyResult text={error.errors[0]} name="Copy latest error" compact/>}
        </div>
          : !run.error && <p>{run.completed} of {run.total} executions saved in history.</p>}</div>
      {error && spec && <span className="notice-actions">
        <Button look="quiet" size="sm" onClick={() => inspect(spec,error)}>Inspect error <ChevronRight size={14}/></Button>
        {run.failed > 1 && <Button look="quiet" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          Review failures {open ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
        </Button>}
      </span>}
      <IconButton label="Dismiss notice" icon={X} size={15} onClick={() => { setOpen(false); setHidden(key) }}/>
    </div>
    {open && <FailureReview run={run} inspect={inspect} names={names}/>}
  </>
}
