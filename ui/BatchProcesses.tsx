import { useMemo, useRef, useState } from 'react'
import { missingMessage, missingVariables, shortValue, variableUses } from '../shared/command'
import { repeatedLines, reviewBatch, type BatchRow } from '../shared/processBatch'
import type { BatchDraft } from '../shared/drafts'
import { selected, type ProcessSpec, type Task } from '../shared/model'
import { executionLimitError, maxArguments, maxProcesses } from '../shared/validate'
import { Button, Checkbox, DialogActions, Disclosure, Field, Json, label, Modal, Select } from './kit'
import { useDraft } from './Editors'
import { NumberRange } from './NumberRange'
import './batch-processes.css'

function argumentChoices(parent:ProcessSpec) {
  const options=Object.fromEntries(parent.args.map((arg,i)=>[i,
    'Replace '+(i+1)+' · '+JSON.stringify(shortValue(arg)).replace(/\p{Bidi_Control}/gu,c=>'\\u'+c.charCodeAt(0).toString(16))]))
  if (parent.args.length<maxArguments) options[parent.args.length]='Append a new argument'
  return options
}

export function BatchProcesses({task,windows,close,save,initial,recovered}:{
  task:Task; windows:boolean; close:()=>void; save:(items:ProcessSpec[])=>void; initial:BatchDraft; recovered?:boolean
}) {
  const draft=useDraft(close,recovered)
  const choices=useRef(initial.choices)
  const [source,change]=useState(initial.source)
  const [variant,setVariant]=useState(initial.variant)
  const parent=variant && task.processes.find(p=>p.id===variant.processId)
  const options=useMemo(()=>parent && argumentChoices(parent),[parent])
  const [range,setRange]=useState(false)
  const room=maxProcesses-task.processes.length
  const [error,fail]=useState('')
  const [review,set]=useState(()=>{
    if (initial.editing) return
    const parsed=reviewBatch(initial.source,task.processes,initial.choices,initial.variant)
    if ('rows' in parsed) return reviewRows(parsed.rows)
  })
  const input=useRef<HTMLTextAreaElement>(null)
  const rows=review?.rows
  const repeats=review?.repeats
  const unique=repeats?.size && rows ? rows.filter(row=>!repeats.has(row.line)) : undefined
  const count=rows?.filter(r=>r.spec.selected).length ?? 0
  const invalid=rows?.find(r=>!r.spec.name.trim())
  const limit=executionLimitError((selected(task).length+count)*(task.options.iterations+task.options.warmups))
  const dismiss=draft.close
  function retain(source:string,rows?:BatchRow[],target=variant) {
    if (rows) choices.current=rows.map(({line,command,spec:{name,selected,id}})=>({line,command,name,selected,id}))
    draft.save({type:'batch',taskId:task.id,source,choices:choices.current,editing:!rows,variant:target})
  }
  function edit(value:string) {
    change(value)
    retain(value)
    fail('')
  }
  function reviewRows(rows:BatchRow[]) {
    // Only the varied value can introduce another variable. Scan shared
    // settings once, keeping each subsequent value in a separate argument.
    const first=rows[0].spec
    const processes=parent && rows.length>1
      ? [{...first,args:first.args.concat(rows.slice(1).map(row=>row.command))}]
      : rows.map(row=>row.spec)
    const next={...task,processes}
    const [missing]=missingVariables(next,variableUses(next,windows))
    return {rows,missing,repeats:repeatedLines(rows,parent)}
  }
  function preview() {
    const result=reviewBatch(source,task.processes,choices.current,variant)
    if ('error' in result) {
      const {line,error}=result
      fail(line ? 'Line '+line+' · '+error : error)
      input.current?.focus()
      if (line) {
        let start=0
        for (let i=1; i<line; i++) start=source.indexOf('\n',start)+1
        const end=source.indexOf('\n',start)
        input.current?.setSelectionRange(start,end<0 ? source.length : end)
      }
      return
    }
    set(reviewRows(result.rows))
    retain(source,result.rows)
    fail('')
  }
  function update(line:number | undefined,patch:Partial<Pick<ProcessSpec,'name'|'selected'>>) {
    if (!review) return
    const rows=review.rows.map(r=>line===undefined || line===r.line ? {...r,spec:{...r.spec,...patch}} : r)
    set({...review,rows})
    retain(source,rows)
  }
  function add(rows:BatchRow[]) {
    save(rows.map(({spec})=>({...spec,name:spec.name.trim()})))
  }
  const title=variant ? rows ? 'Review variants' : 'Create variants' : rows ? 'Review processes' : 'Paste commands'
  const subtitle=rows ? 'Unchecked processes are added but excluded from the next run.' :
    parent ? 'Copy “'+parent.name+'” with one different argument per line. The original stays unchanged.' :
    'One executable and its arguments per line. Blank lines are ignored.'
  const inputName=variant ? 'Argument values' : 'Commands'
  const matchesFirst=parent && [...task.checks,...parent.checks].some(rule=>rule.kind==='same')
  return <Modal title={title} width={786} className="batch-processes" close={dismiss}
    subtitle={(recovered ? 'Recovered unsaved changes. ' : '')+subtitle}
    footer={rows ? <>
      <Button look="quiet" onClick={()=>{set(undefined);retain(source)}}>{variant ? 'Back to values' : 'Back to commands'}</Button>
      {!!unique?.length && <Button disabled={unique.some(row=>!row.spec.name.trim())} onClick={()=>add(unique)}>
        Add {label(unique.length,'unique process','unique processes')}
      </Button>}
      <DialogActions close={dismiss} title={'Add '+label(rows.length,'process','processes')} disabled={!!invalid}
        error={draft.error || invalid && 'Enter a name on line '+invalid.line+'.'}
        confirm={()=>add(rows)}/>
    </> : <DialogActions close={dismiss} title={variant ? 'Review variants' : 'Review commands'} error={draft.error} disabled={!source.trim()} confirm={preview}/>}>
    {draft.prompt}
    {range && parent && <NumberRange name={parent.name} current={source}
      coverage={n=>n>room ? 'This task has room for '+label(room,'more process','more processes')+'.' : undefined}
      apply={value=>{edit(value);setRange(false)}} close={()=>setRange(false)}/>}
    {!rows ? <div className="modal-body form" key="source">
      {variant && options && <Field title="Argument to vary">
        <div className="row variant-target">
          <Select label="Argument to vary" value={String(variant.argument)} options={options} set={value=>{
            const target={...variant,argument:Number(value)}
            setVariant(target)
            if (source || draft.dirty) retain(source,undefined,target)
            fail('')
          }}/>
          <Button onClick={()=>setRange(true)}>Generate range</Button>
        </div>
      </Field>}
      <Field title={inputName+' · up to '+room+' more'}
        hint={variant ? 'Blank lines are ignored. Spaces and quotes stay in the argument. Task variables expand as usual.' :
          <>Quote paths and values with spaces. Use <code>""</code> for an empty argument.</>}>
        <textarea ref={input} rows={variant ? 6 : 8} autoFocus aria-label={inputName} spellCheck={false} className="mono" aria-invalid={!!error}
          placeholder={variant ? '60\n75\n90' : 'python3 "build A.py" --size 100\npython3 "build B.py" --size 100'} value={source}
          onChange={e=>edit(e.target.value)}/>
      </Field>
      {error && <p className="issue" role="alert">{error}</p>}
      <p className="hint">{variant ? 'Copies keep the original input, working directory, environment, result settings and checks.' :
        'Benchline expands task variables without a shell. Arguments stay separate.'} Nothing runs when you review or add processes.</p>
    </div> : <div className="modal-body" key="review">
      <div className="row">
        <Checkbox label="Select all new processes" mixed={count>0 && count<rows.length} value={count===rows.length}
          onChange={selected=>update(undefined,{selected})}/>
        <strong aria-live="polite">{count} of {rows.length} selected</strong>
        <span className="grow"/>
        <span className="hint">{variant && parent ? variant.argument===parent.args.length ? 'Appending one argument' :
          'Replacing argument '+(variant.argument+1) : 'Uses task input, checks and working directory'}</span>
      </div>
      {review?.missing && <p className="issue">{missingMessage(review.missing)}</p>}
      {limit && <p className="issue">{limit}</p>}
      {unique && <p className="batch-repeats">
        {label(rows.length-unique.length,'repeated line')} with the same executable and arguments.
        {unique.length ? <>
          {' '}{parent ? 'Adding unique processes skips the original value and keeps the first copy of each new value.' :
            'Adding unique processes keeps the first name and selection for each command.'}
          {' '}{unique.filter(row=>row.spec.selected).length} of {label(unique.length,'unique process','unique processes')} selected.
        </> : ' All values match the original.'}
      </p>}
      <p className="hint">{parent ? 'Copies keep the settings of “'+parent.name+'”. Expand any value to review the complete command.' :
        'Each result uses standard output. Edit a process after adding it to change its output or environment.'}</p>
      {matchesFirst && <p className="hint">Matches first process is enabled. Copies with different results may fail that check.</p>}
      {parent?.output==='file' && parent.file!=='{{output}}' && <p className="issue">All copies use the same result path setting. Check for file conflicts before running.</p>}
      {rows.map(({line,spec,command},index)=><div className="batch-row" key={spec.id}>
        <Checkbox label={'Select line '+line+' for the next run'} value={spec.selected} onChange={selected=>update(line,{selected})}/>
        <span>Line {line}{repeats?.has(line) && <small>{repeats.get(line)==='original' ? 'Matches original' : 'Matches line '+repeats.get(line)}</small>}</span>
        <input autoFocus={!index} aria-label={'Process name on line '+line} maxLength={120} aria-invalid={!spec.name.trim()}
          value={spec.name} onChange={e=>update(line,{name:e.target.value})}/>
        <Disclosure title={<><code className="ellipsis">{variant ? JSON.stringify(shortValue(command,160)) : command}</code> · {label(spec.args.length,'argument')}</>}>
          {()=> <Json value={{command:spec.command,args:spec.args}}/>}
        </Disclosure>
      </div>)}
    </div>}
  </Modal>
}
