import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, Eye, EyeOff } from 'lucide-react'
import type { PreviewStep } from '../shared/command'
import { selected, variableReader, type Pair, type Task } from '../shared/model'
import { quotedValue } from '../shared/processReuse'
import { executionLimitError, optionsError } from '../shared/validate'
import { variablePlan } from '../shared/variablePlan'
import { Button, IconButton, label, Modal } from './kit'

const pageSize = 6, columnCount = 3

export function VariablePlan({task,step,uses,cover,close,select}:{
  task:Task; step?:PreviewStep; uses:Map<string,Set<string>>
  cover?:(iterations:number)=>void; close:()=>void; select:(pair:Pair,line:number)=>void
}) {
  const plan = useMemo(()=>variablePlan(task),[task.variables,task.options])
  const id = useId()
  const [warmup,setWarmup] = useState(!!step?.warmup)
  const [current,setCurrent] = useState(step?.iteration ?? 1)
  const [entry,setEntry] = useState(String(current))
  const [column,setColumn] = useState(0)
  const [revealed,reveal] = useState(false)
  const [full,inspect] = useState<{name:string; value:string}>()
  const table = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLTableRowElement>(null)
  useLayoutEffect(()=>{ active.current?.scrollIntoView({block:'nearest'}) },[current,warmup,column,revealed])
  const columns = useMemo(()=>plan.columns?.slice(column,column+columnCount).map(item=>({
    ...item,read:variableReader(item.pair)
  })),[plan,column])
  if (!plan.columns || !columns) return <Modal title="Input combinations" close={close}>
    <div className="modal-body form-error" role="alert">{plan.issue}</div>
  </Modal>

  const {iterations,warmups} = task.options
  const {rows,distinct,empty} = warmup ? plan.warmup : plan.measure
  const total = rows.length
  const start = Math.floor((current-1)/pageSize)*pageSize
  const end = Math.min(start+pageSize,total)
  const phase = warmup ? 'Warmup' : 'Iteration'
  const valid = /^\d+$/.test(entry) && +entry>=1 && +entry<=total
  const warmupOnly = plan.warmup.distinct-plan.measure.distinct
  const warmupRows = plan.warmup.rows
  const {period,possible,balanced} = plan
  const extra = period && iterations>period ? iterations%period : 0
  const limit = balanced && (optionsError({...task.options,iterations:balanced})
    ? 'The next whole cycle would exceed 10,000 iterations.'
    : executionLimitError((balanced+warmups)*selected(task).length))
  function jump(iteration:number) {
    setEntry(String(iteration))
    setCurrent(iteration)
  }
  function navigate(event:KeyboardEvent<HTMLDivElement>) {
    if (event.target!==event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const targets:Record<string,number> = {
      ArrowUp:current-1, ArrowDown:current+1, PageUp:current-pageSize, PageDown:current+pageSize, Home:1, End:total
    }
    if (!Object.hasOwn(targets,event.key)) return
    event.preventDefault()
    jump(Math.max(1,Math.min(total,targets[event.key])))
  }
  function next(kind:'repeat'|'empty'|'warmup') {
    const list = kind==='warmup' ? warmupRows : rows
    for (let i=0; i<list.length; i++) {
      const row = list[(current+i)%list.length]
      if (kind==='repeat' && row.first===row.iteration) continue
      if (kind==='empty' && row.emptyColumn<0) continue
      if (kind==='warmup' && (row.first!==row.iteration || row.first<=iterations)) continue
      if (kind==='warmup') setWarmup(true)
      if (kind==='empty') setColumn(Math.floor(row.emptyColumn/columnCount)*columnCount)
      jump(row.iteration)
      return
    }
  }
  return <Modal title="Input combinations" width={796} className="variable-plan" close={close}
    subtitle="Lists advance together and wrap independently. Measurements restart at line 1."
    footer={<>
      <div className="row plan-pages">
        <IconButton icon={ChevronLeft} label="Previous rows" disabled={!start} onClick={()=>jump(start-pageSize+1)}/>
        <span role="status" aria-label={phase+' '+current+' of '+total}>{start+1}–{end} of {total}</span>
        <IconButton icon={ChevronRight} label="Next rows" disabled={end===total} onClick={()=>jump(end+1)}/>
      </div>
      <span className="grow"/>
      <form className="row" onSubmit={event=>{
        event.preventDefault()
        event.stopPropagation()
        if (valid) jump(+entry)
      }}>
        <label htmlFor={id}>{phase} (1–{total})</label>
        <input id={id} autoFocus inputMode="numeric" autoComplete="off" aria-invalid={!valid} value={entry}
          aria-label={'Jump to '+phase.toLowerCase()} onFocus={e=>e.target.select()} onChange={e=>setEntry(e.target.value)}/>
        <Button type="submit" size="sm" disabled={!valid}>Go</Button>
      </form>
      <Button look="primary" onClick={close}>Done</Button>
    </>}>
    <div className="plan-overview">
      <div className="row plan-controls">
        {warmups ? <div role="radiogroup" aria-label="Input phase" className="io-choices">
          {[false,true].map(value=><label key={String(value)}>
            <input type="radio" name={id+'phase'} checked={warmup===value} onChange={()=>{setWarmup(value); jump(1)}}/>
            <span>{value ? 'Warmups · '+warmups : 'Measurements · '+iterations}</span>
          </label>)}
        </div> : <span>{label(iterations,'measurement')} · No warmups</span>}
        <span className="grow"/>
        <Button size="sm" icon={revealed ? EyeOff : Eye} aria-pressed={revealed} onClick={()=>reveal(!revealed)}>
          {revealed ? 'Hide values' : 'Show values'}
        </Button>
      </div>
      <div className="row plan-counts">
        <strong>{label(distinct,'distinct combination')}</strong>
        {distinct<total && <button type="button" className="link" aria-label="Next repeated combination" aria-description={label(total-distinct,'repeat')}
          onClick={()=>next('repeat')}>{label(total-distinct,'repeat')}<ChevronRight size={14}/></button>}
        {empty>0 && <button type="button" className="link" aria-label="Next empty input" aria-description={empty+' with empty values'}
          onClick={()=>next('empty')}>{empty} with empty values<ChevronRight size={14}/></button>}
        {warmupOnly>0 && <button type="button" className="link" aria-label="Next warmup-only combination"
          aria-description={label(warmupOnly,'combination')+' only in warmups'} onClick={()=>next('warmup')}>
          {label(warmupOnly,'combination')} only in warmups<ChevronRight size={14}/>
        </button>}
      </div>
      <div className="hint plan-coverage">
        {!period ? 'The full line pattern takes more than 10,000 iterations.'
          : period>iterations ? <>A full cycle takes {period} iterations. {label(period-iterations,'line combination')} unmeasured.</>
          : period===1 ? 'Every iteration uses the same lines.' : 'The line pattern repeats every '+period+' iterations.'}
        {!!period && possible!==period && (possible ? <> Only {period} of {possible} possible line combinations occur.</>
          : ' Some pairings never occur, even in a full cycle.')}
        {!!extra && <> The first {extra===1 ? 'line combination gets' : extra+' line combinations get'} one extra measurement.</>}
        {balanced && balanced>iterations && <> {limit || (cover
          ? <button type="button" className="link" onClick={()=>{cover(balanced); close()}}>Set iterations to {balanced}</button>
          : 'Increase iterations to '+balanced+' in Configure for whole cycles.')}</>}
      </div>
      {plan.columns.length>columnCount && <div className="row plan-pages">
        <IconButton label="Previous lists" icon={ChevronLeft} disabled={!column} onClick={()=>setColumn(column-columnCount)}/>
        <select aria-label="Jump to list group" value={column} onChange={event=>setColumn(+event.target.value)}>
          {plan.columns.map(({pair},i)=>i%columnCount===0 && <option key={pair.key} value={i}>
            Lists {i+1}–{Math.min(i+columnCount,plan.columns.length)} of {plan.columns.length} · {plan.columns.slice(i,i+columnCount).map(item=>item.pair.key).join(', ')}
          </option>)}
        </select>
        <IconButton label="Next lists" icon={ChevronRight} disabled={column+columns.length===plan.columns.length}
          onClick={()=>setColumn(column+columnCount)}/>
        <span className="hint">Counts include all lists.</span>
      </div>}
    </div>
    <div ref={table} className="modal-body" role="region" tabIndex={0} aria-label="Browse combinations"
      aria-description="Use the up and down arrows, Page Up, Page Down, Home or End to move between rows." onKeyDown={navigate}>
      <table aria-label={warmup ? 'Warmup combinations' : 'Measured combinations'}>
        <thead><tr><th scope="col">{phase}</th>{columns.map(({pair,length})=>
          <th scope="col" key={pair.key}>
            <code className="ellipsis" title={pair.key}>{pair.key}</code>
            <span>{label(length,'line')}{length>total && ' · '+(length-total)+' skipped'}{!uses.has(pair.key) && ' · Unused'}</span>
          </th>)}</tr></thead>
        <tbody>{rows.slice(start,end).map(({iteration,first,uses:count})=>
          <tr key={iteration} ref={current===iteration ? active : undefined} aria-current={current===iteration || undefined}>
            <th scope="row">{iteration}
              {first!==iteration ? <button type="button" className="link" onClick={()=>{
                table.current?.focus({preventScroll:true})
                jump(first)
              }}>Same as {first}</button>
                : count>1 && <span>{count} uses</span>}
              {warmup && first>iterations && <span>Warmup only</span>}
            </th>
            {columns.map(({pair,read,length})=>{
              const value = read(iteration)
              const line = (iteration-1)%length+1
              const name = pair.key+' · line '+line
              return <td key={pair.key}>
                <button type="button" className="plan-line" aria-label={'Select '+pair.key+' line '+line+' from '+phase.toLowerCase()+' '+iteration}
                  title="Select this line in the variable editor" onClick={()=>select(pair,line)}>
                  <span>Line {line}{!value && <b> · Empty</b>}</span>
                </button>
                {revealed && (value.length>32 ? <button type="button" className="link" aria-haspopup="dialog"
                  aria-label={'Show full value of '+name} onClick={()=>inspect({name,value})}>
                  <code>{quotedValue(value.slice(0,24))}…</code></button> : <code>{quotedValue(value)}</code>)}
              </td>
            })}
          </tr>)}</tbody>
      </table>
      {full && <Modal title="Full value" subtitle={full.name} close={()=>inspect(undefined)}>
        <div className="modal-body"><pre tabIndex={0}>{quotedValue(full.value)}</pre></div>
      </Modal>}
    </div>
  </Modal>
}
