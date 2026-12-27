import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Options, Preferences, Task } from '../shared/model'
import { optionKeys, withDefaults } from '../shared/preferences'
import { optionsError } from '../shared/validate'
import { label, Select } from './kit'
import { FilterField, matchesWords, optionNames } from './SettingsSearch'

function optionValue(options:Options,key:keyof Options) {
  if (key==='order') return {rotate:'Round robin',random:'Shuffle',grouped:'Group by process'}[options.order]
  if (key==='keep') return {none:'Never',errors:'On failure',all:'Every execution'}[options.keep]
  if (key==='delayMs' || key==='timeoutMs') return options[key]+' ms'
  return String(options[key])
}

function review(task:Task, saved:Preferences, draft:Preferences) {
  const next=withDefaults(task,draft.defaults)
  const changes=optionKeys.filter(key=>task.options[key]!==next.options[key])
    .map(key=>optionNames[key]+' '+optionValue(task.options,key)+' → '+optionValue(next.options,key))
  const overrides=(task.overrides ?? optionKeys).map(key=>optionNames[key]+' '+optionValue(task.options,key))
  if (task.preview!==undefined) overrides.push('Output previews '+(task.preview?'on':'off'))
  else if (saved.savePreviews!==draft.savePreviews) changes.push('Output previews '+(draft.savePreviews?'off → on':'on → off'))
  return {task,changes,overrides}
}

export function TaskDefaultsReview({tasks,saved,draft}:{tasks:Task[];saved:Preferences;draft:Preferences}) {
  const [open,toggle]=useState(false)
  const [query,change]=useState('')
  const [scope,filter]=useState<'all'|'affected'|'custom'|'inherited'>('all')
  const list=useRef<HTMLUListElement>(null)
  const valid=!optionsError(draft.defaults)
  const changed=saved.savePreviews!==draft.savePreviews || optionKeys.some(key=>saved.defaults[key]!==draft.defaults[key])
  const rows=useMemo(()=>open || (changed && valid) ? tasks.map(task=>review(task,saved,draft)) : [],
    [open,changed,valid,tasks,saved,draft])
  const count=rows.filter(row=>row.changes.length).length
  const visible=open ? rows.filter(({task,changes,overrides})=>{
    if (!matchesWords(query,task.name)) return false
    if (scope==='affected') return valid && changes.length>0
    if (scope==='custom') return overrides.length>0
    return scope==='all' || !overrides.length
  }) : []
  useLayoutEffect(()=>{ if (list.current) list.current.scrollTop=0 },[query,scope])
  return <details className="defaults-review" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>Review task overrides
      {changed && valid && tasks.length>0 && <span>{count} of {label(tasks.length,'task')} will change</span>}
    </summary>
    {open && <>
      <p className="hint">Use Configure on a task to remove its overrides. Saved runs stay unchanged.</p>
      {!valid && <p className="hint">Enter valid defaults to preview changes.</p>}
      {tasks.length>0 && <div className="defaults-filters">
        <FilterField label="Filter tasks by name" clearLabel="Clear task filter" query={query} change={change}/>
        <Select label="Show tasks" value={scope} set={filter}
          options={{all:'All tasks',affected:'Will change',custom:'With overrides',inherited:'No overrides'}}/>
      </div>}
      {!visible.length && (valid || scope!=='affected') && <p className="hint" role="status">
        {!tasks.length?'No saved tasks yet.':scope==='affected' && !count?'No tasks will change.':'No matching tasks.'}
      </p>}
      <ul ref={list} tabIndex={visible.length?0:undefined} aria-label="Task overrides">{visible.map(({task,changes,overrides})=><li key={task.id}>
        <strong>{task.name}</strong>
        {valid && changes.length>0 && <div><b>Will change</b> {changes.join(' · ')}</div>}
        <div>{overrides.length ? <><b>Overrides</b> {overrides.join(' · ')}</> : 'Follows all defaults'}</div>
      </li>)}</ul>
    </>}
  </details>
}
