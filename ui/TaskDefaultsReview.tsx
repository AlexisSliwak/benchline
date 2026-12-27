import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { selected, type Preferences, type Task } from '../shared/model'
import { optionKeys, withDefaults } from '../shared/preferences'
import { executionLimitError, optionsError } from '../shared/validate'
import { fmt, label, Select } from './kit'
import { FilterField, matchesWords, optionNames, optionValue } from './SettingsSearch'

const scopes={
  all:'All tasks',affected:'Will change',custom:'With overrides',inherited:'No overrides',
  limit:'Over run limit',previews:'Save previews',files:'Keep full output'
}

function review(task:Task, saved:Preferences, draft:Preferences) {
  const next=withDefaults(task,draft.defaults)
  const changes=optionKeys.filter(key=>task.options[key]!==next.options[key])
    .map(key=>optionNames[key]+' '+optionValue(task.options,key)+' → '+optionValue(next.options,key))
  const overrides=(task.overrides ?? optionKeys).map(key=>optionNames[key]+' '+optionValue(task.options,key))
  if (task.preview!==undefined) overrides.push('Output previews '+(task.preview?'on':'off'))
  else if (saved.savePreviews!==draft.savePreviews) changes.push('Output previews '+(draft.savePreviews?'off → on':'on → off'))
  const count=selected(task).length
  const before=count*(task.options.iterations+task.options.warmups)
  const after=count*(next.options.iterations+next.options.warmups)
  return {task,changes,overrides,before,after,overLimit:!!executionLimitError(after),
    previews:task.preview ?? draft.savePreviews,keep:next.options.keep}
}

export function TaskDefaultsReview({tasks,saved,draft}:{tasks:Task[];saved:Preferences;draft:Preferences}) {
  const [open,toggle]=useState(false)
  const [query,change]=useState('')
  const [scope,filter]=useState<keyof typeof scopes>('all')
  const list=useRef<HTMLUListElement>(null)
  const valid=!optionsError(draft.defaults)
  const changed=saved.savePreviews!==draft.savePreviews || optionKeys.some(key=>saved.defaults[key]!==draft.defaults[key])
  const rows=useMemo(()=>open || (changed && valid) ? tasks.map(task=>review(task,saved,draft)) : [],
    [open,changed,valid,tasks,saved,draft])
  const count=rows.filter(row=>row.changes.length).length
  const overLimit=valid ? rows.filter(row=>row.overLimit).length : 0
  const visible=open ? rows.filter(({task,changes,overrides,overLimit,previews,keep})=>{
    if (!matchesWords(query,task.name)) return false
    if (scope==='affected') return valid && changes.length>0
    if (scope==='custom') return overrides.length>0
    if (scope==='limit') return valid && overLimit
    if (scope==='previews') return previews
    if (scope==='files') return keep!=='none'
    return scope==='all' || !overrides.length
  }) : []
  useLayoutEffect(()=>{ if (list.current) list.current.scrollTop=0 },[query,scope])
  return <details className="defaults-review" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>Review task overrides
      {changed && valid && tasks.length>0 && <span>{count} of {label(tasks.length,'task')} will change</span>}
      {overLimit>0 && <span className="red">{label(overLimit,'plan')} over the limit</span>}
    </summary>
    {open && <>
      <p className="hint">Use Configure on a task to remove its overrides. Saved runs stay unchanged.</p>
      {!valid && <p className="hint">Enter valid defaults to preview changes.</p>}
      {overLimit>0 && <p className="hint red">Some selections exceed 20,000 executions including warmups. Reduce iterations, warmups or the number of selected processes before running.</p>}
      {tasks.length>0 && <div className="defaults-filters">
        <FilterField label="Filter tasks by name" clearLabel="Clear task filter" query={query} change={change}/>
        <Select label="Show tasks" value={scope} set={filter} options={scopes}/>
      </div>}
      {!!visible.length && (scope!=='all' || query.trim()) && <p className="hint" role="status">
        {visible.length} of {label(tasks.length,'task')}
        {scope==='previews' && ' will save previews on the next benchmark.'}
        {scope==='files' && ' may keep full output files, even when previews are off.'}
      </p>}
      {!visible.length && (valid || (scope!=='affected' && scope!=='limit')) && <p className="hint" role="status">
        {!tasks.length?'No saved tasks yet.':scope==='affected' && !count?'No tasks will change.':
          scope==='limit' && !overLimit?'All selections fit the run limit.':'No matching tasks.'}
      </p>}
      <ul ref={list} tabIndex={visible.length?0:undefined} aria-label="Task overrides">{visible.map(({task,changes,overrides,before,after,overLimit,keep})=><li key={task.id}>
        <strong>{task.name}</strong>
        {valid && changes.length>0 && <div className="default-change"><b>Will change</b> {changes.join(' · ')}</div>}
        <div>{overrides.length ? <><b>Overrides</b> {overrides.join(' · ')}</> : 'Follows all defaults'}</div>
        {valid && (before!==after || overLimit) && <div className={overLimit?'red':undefined}>
          {before!==after && fmt(before,0)+' → '}{fmt(after,0)} {after===1?'execution':'executions'} with the current selection{overLimit && ' · Over run limit'}
        </div>}
        {scope==='files' && <div>Keep full output · {keep==='errors'?'On failure':'Every execution'}</div>}
      </li>)}</ul>
    </>}
  </details>
}
