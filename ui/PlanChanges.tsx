import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { RotateCw } from 'lucide-react'
import { describeError, type Run, type RunInfo, type RunSetup } from '../shared/model'
import { api, Button, Select } from './kit'
import { ConfigurationChanges, runOptions } from './History'

export type PlanComparison = RunSetup & {
  history: RunInfo[]
  latest?: Run
  baseline?: string
  changesFrom?: string
}

function SavedChanges({id,latest,plan}:{id:string; latest?:Run; plan:RunSetup}) {
  const [setup,setSetup] = useState<RunSetup>()
  const [error,setError] = useState('')
  const [attempt,retry] = useState(0)
  const cached = latest?.id===id ? latest : undefined
  useEffect(()=>{
    if (cached) return
    let active = true
    api.getRun(id,'setup').then(result=>{
      if (active) setSetup(result)
    },reason=>{
      if (active) setError(describeError(reason))
    })
    return ()=>{ active=false }
  },[id,cached,attempt])
  const saved = cached ?? setup
  if (error && !saved) return <div className="row">
    <span className="issue" role="alert">{error}</span>
    <Button size="sm" icon={RotateCw} onClick={event=>{
      event.currentTarget.closest('details')?.querySelector('select')?.focus()
      setError('')
      retry(attempt+1)
    }}>Retry</Button>
  </div>
  if (!saved) return <p role="status">Reading saved setup…</p>
  if (saved.task.id!==plan.task.id) return <p className="issue" role="alert">This setup belongs to a different task.</p>
  return <ConfigurationChanges a={saved} b={plan} planning/>
}

export function PlanChanges({history,latest,baseline,changesFrom,task,previews,machine}:PlanComparison) {
  const [open,setOpen] = useState(!!changesFrom)
  const [id,setId] = useState(changesFrom ?? baseline ?? history[0].id)
  const summary = useRef<HTMLElement>(null)
  const options = useMemo(()=>{
    if (!open) return {}
    const choices = runOptions(history)
    if (baseline) choices[baseline]='Saved baseline · '+choices[baseline]
    return choices
  },[history,open,baseline])
  const plan = useMemo(()=>({task,previews,machine}),[task,previews,machine])
  useLayoutEffect(()=>{
    if (changesFrom) summary.current?.focus()
  },[changesFrom])
  useLayoutEffect(()=>{
    if (open) summary.current?.scrollIntoView({block:'start'})
  },[open])
  return <details className="plan-comparison" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary ref={summary}>Compare setup with a saved run</summary>
    {open && <>
      <div className="row">
        <b>A</b><Select label="Saved setup" options={options} value={id} set={setId}/>
        <b>B</b>Current plan
      </div>
      <SavedChanges key={id} id={id} latest={latest} plan={plan}/>
    </>}
  </details>
}
