import { useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { cycleLines, matchingLines, maxGeneratedLines, reviewListEdit, type LineFilter, type ListEdit } from '../shared/cycleList'
import type { Pair } from '../shared/model'
import { quotedValue } from '../shared/processReuse'
import { Button, Disclosure, IconButton, label, Modal, Select } from './kit'

const pageSize = 7
const filters:Record<LineFilter,string> = {all:'All lines',empty:'Empty lines',repeated:'Repeated lines',unmeasured:'Unmeasured lines'}
const actions:Record<ListEdit['kind'],string> = {remove:'Remove matches',keep:'Keep only matches',replace:'Replace text',repeat:'Repeat each match'}

function LineValue({text,query}:{text:string; query:string}) {
  const start = Math.max(0,text.indexOf(query)-18)
  const part = text.slice(start,start+80)
  if (part===text) return <code>{quotedValue(text)}</code>
  return <Disclosure title={<code>{start>0 && '…'}{quotedValue(part)}{start+part.length<text.length && '…'}</code>}>
    {()=> <pre>{quotedValue(text)}</pre>}
  </Disclosure>
}

export function CycleReview({pair,iterations,paired,jumpFirst,select,apply,close}:{
  pair:Pair; iterations:number; paired:boolean; jumpFirst:boolean
  select:(line:number)=>void; apply:(value:string)=>void; close:()=>void
}) {
  const lines = useMemo(()=>cycleLines(pair.value),[pair.value])
  const planned = Number.isInteger(iterations) && iterations>=1 && iterations<=maxGeneratedLines
  const measured = planned ? iterations : Infinity
  const [query,search] = useState('')
  const [filter,filterBy] = useState<LineFilter>('all')
  const [position,move] = useState(0)
  const [entry,setEntry] = useState('')
  const [editing,edit] = useState(false)
  const [action,choose] = useState<ListEdit['kind']>('remove')
  const [replacement,replace] = useState('')
  const [copies,repeat] = useState('2')
  const [pasteError,warn] = useState('')
  const find = useRef<HTMLInputElement>(null)
  const active = useRef<HTMLDivElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const matches = useMemo(()=>matchingLines(lines,filter,query,measured),[lines,filter,query,measured])
  const count = matches.length
  const start = Math.floor(position/pageSize)*pageSize
  const end = Math.min(start+pageSize,count)
  const valid = /^\d+$/.test(entry) && +entry>=1 && +entry<=lines.length
  const result = useMemo(()=>{
    if (!editing) return
    const change:ListEdit = action==='replace' ? {kind:action,query,replacement}
      : action==='repeat' ? {kind:action,times:/^\d+$/.test(copies) ? +copies : 0} : {kind:action}
    return reviewListEdit(lines,matches,change)
  },[editing,lines,matches,query,replacement,action,copies])
  const output = result?.value
  function singleLine(event:ClipboardEvent<HTMLInputElement>) {
    if (!/[\r\n\0]/.test(event.clipboardData.getData('text'))) return
    event.preventDefault()
    warn('Paste one line at a time. Your text is unchanged.')
  }
  useLayoutEffect(()=>{
    active.current?.scrollIntoView({block:'nearest'})
  },[position,query,filter,editing,action])
  useLayoutEffect(()=>{
    if (editing) controls.current?.querySelector('select')?.focus()
  },[editing])
  return <Modal title="Review cycle values" className="cycle-review" width={684} close={close}
    subtitle={[pair.key,label(lines.length,'line'),planned ? label(iterations,'measured iteration') : 'Set valid iterations to check coverage'].filter(Boolean).join(' · ')}
    footer={editing ? <>
      <Button look="quiet" onClick={()=>{edit(false); warn(''); find.current?.focus()}}>Back</Button>
      <span className="grow"/>
      <Button onClick={close}>Cancel</Button>
      <Button look="primary" disabled={output===undefined || !!pasteError} onClick={()=>{if (output!==undefined && !pasteError) apply(output)}}>Apply list edit</Button>
    </> : <>
      <Button disabled={!count || !!pasteError} onClick={()=>{
        choose(query ? 'replace' : count===lines.length ? 'repeat' : 'remove')
        edit(true)
      }}>Edit matches</Button>
      <span className="grow"/>
      <form className="row" onSubmit={event=>{
        event.preventDefault()
        event.stopPropagation()
        if (valid) select(+entry)
      }}>
        <label>Line (1–{lines.length}) <input inputMode="numeric" autoComplete="off" aria-label="Jump to line" autoFocus={jumpFirst}
          value={entry} onChange={event=>setEntry(event.target.value)} aria-invalid={!!entry && !valid}/></label>
        <Button type="submit" size="sm" disabled={!valid}>Go</Button>
      </form>
      <Button look="primary" onClick={close}>Done</Button>
    </>}>
    <div className="cycle-filters">
      <div className="row">
        <div className="cycle-query grow"><Search size={16}/>
          <input ref={find} autoFocus={!jumpFirst} value={query} spellCheck={false} autoComplete="off" type="search"
            aria-label="Find text in values" placeholder="Find text (case-sensitive)" onPaste={singleLine}
            onChange={event=>{ search(event.target.value); move(0); warn('') }} onKeyDown={event=>{
              if (event.nativeEvent.isComposing || !count) return
              if (event.key==='Enter') {
                event.preventDefault()
                if (!editing) select(matches[position].number)
              }
              if (event.key==='ArrowUp' || event.key==='ArrowDown') {
                event.preventDefault()
                move((position+count+(event.key==='ArrowUp' ? -1 : 1))%count)
              }
            }}/>
        </div>
        <Select label="Filter cycle lines" value={filter} options={filters} set={value=>{filterBy(value);move(0)}}/>
      </div>
      <div className="row cycle-pages">
        <span role="status">{count ? (start+1)+'–'+end+' of '+label(count,'match','matches') : 'No matches'}</span>
        <span className="hint grow">{filter==='repeated' && 'Excludes the first occurrence of each value.'}</span>
        <IconButton icon={ChevronLeft} label="Previous matching lines" disabled={!start} onClick={()=>move(start-pageSize)}/>
        <IconButton icon={ChevronRight} label="Next matching lines" disabled={end>=count} onClick={()=>move(end)}/>
      </div>
      {pasteError && <p className="form-error" role="alert">{pasteError}</p>}
    </div>
    <div className="modal-body cycle-lines">
      {matches.slice(start,end).map((line,i)=>{
        const current = start+i===position
        const after = result?.replacements?.get(line.number)
        return <div key={line.number} className="cycle-line" aria-current={current || undefined} ref={current ? active : undefined}>
          <span>Line {line.number}</span>
          <div><LineValue text={line.value} query={query}/>
            {after!==undefined && <div className="cycle-after">→ <LineValue text={after} query={replacement}/></div>}
          </div>
          <small>{[line.value==='' && 'Empty',line.first!==line.number && 'Same as '+line.first,
            line.number>measured && 'Unmeasured'].filter(Boolean).join(' · ')}</small>
          {!editing && <button type="button" className="link" aria-label={'Select line '+line.number} onClick={()=>select(line.number)}>Select</button>}
        </div>
      })}
      {!count && <p className="hint">{!planned && filter==='unmeasured' ? 'Set Iterations between 1 and 10,000 to find unmeasured lines.'
        : 'Try a different filter or search. Spaces and capitalization count.'}</p>}
    </div>
    {editing && <div className="cycle-edit" ref={controls}>
      <div className="row">
        <Select label="List action" value={action} options={actions} set={value=>{choose(value);warn('')}}/>
        {action==='replace' && <input className="grow mono" aria-label="Replace with" value={replacement} spellCheck={false}
          placeholder="Replace with (leave blank to delete text)" onPaste={singleLine}
          onChange={event=>{replace(event.target.value);warn('')}}/>}
        {action==='repeat' && <label>Copies per match <input inputMode="numeric" value={copies} aria-label="Copies per match"
          onChange={event=>repeat(event.target.value)}/></label>}
      </div>
      {result?.error ? <p role="alert" className="form-error">{result.error}</p> : result?.value!==undefined && <p className="hint" role="status">
        {action==='replace' ? 'Replace '+label(result.occurrences,'occurrence')+' in '+label(count,'line')+'.'
          : action==='repeat' ? 'Each match appears '+Number(copies)+' times in a row.' : 'Remove '+label(lines.length-result.count,'line')+'.'}
        {' '}<b>{label(result.count,'line')} after editing.</b>{' '}
        {result.count>measured && (result.count-measured)+' unmeasured. '}
        {paired && result.count!==lines.length && 'Changing the list length can change pairings with other lists.'}
      </p>}
    </div>}
  </Modal>
}
