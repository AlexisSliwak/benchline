import { History } from 'lucide-react'
import type { RefObject } from 'react'
import type { RunInfo } from '../shared/model'
import { Menu } from './kit'

export function RunLabel({field,history,disabled,submit}:{
  field:RefObject<HTMLInputElement|null>; history:RunInfo[]; disabled:boolean; submit?:(label:string)=>void
}) {
  const labels=new Set<string>()
  for (const run of history) {
    if (!run.example && typeof run.label==='string' && run.label.length<=150 && run.label.trim() &&
        !/[\r\n\0]/.test(run.label)) labels.add(run.label)
    if (labels.size===8) break
  }
  return <div className="row run-label">
    <input aria-label="Run label" autoFocus={!!submit} readOnly={disabled} maxLength={150}
      placeholder={submit ? 'e.g. Optimized build' : 'Run label (optional)'} ref={field}
      onKeyDown={e=>{
        if (!submit || disabled || e.key!=='Enter' || e.nativeEvent.isComposing || e.repeat) return
        e.preventDefault()
        submit(e.currentTarget.value)
      }}/>
    {!!labels.size && <Menu label="Recent run labels" className="icon-button" trigger={<History size={16}/>} disabled={disabled}
      items={[...labels].map(name=>({name,action:()=>{
        if (!field.current) return
        field.current.value=name
        field.current.focus()
        field.current.select()
      }}))}/>}
  </div>
}
