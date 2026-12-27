import { useRef, useState } from 'react'
import { missingMessage, missingVariables, variableUses } from '../shared/command'
import { repeatedLines, reviewBatch, type BatchRow } from '../shared/processBatch'
import type { BatchDraft } from '../shared/drafts'
import { selected, type ProcessSpec, type Task } from '../shared/model'
import { executionLimitError, maxProcesses } from '../shared/validate'
import { Button, Checkbox, DialogActions, Disclosure, Field, Json, label, Modal } from './kit'
import { useDraft } from './Editors'
import './batch-processes.css'

export function BatchProcesses({task,windows,close,save,initial,recovered}:{
  task:Task; windows:boolean; close:()=>void; save:(items:ProcessSpec[])=>void; initial:BatchDraft; recovered?:boolean
}) {
  const draft=useDraft(close,recovered)
  const choices=useRef(initial.choices)
  const [source,change]=useState(initial.source)
  const [error,fail]=useState('')
  const [review,set]=useState(()=>{
    if (initial.editing) return
    const parsed=reviewBatch(initial.source,task.processes,initial.choices)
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
  function retain(source:string,rows?:BatchRow[]) {
    if (rows) choices.current=rows.map(({line,command,spec:{name,selected,id}})=>({line,command,name,selected,id}))
    draft.save({type:'batch',taskId:task.id,source,choices:choices.current,editing:!rows})
  }
  function reviewRows(rows:BatchRow[]) {
    const next={...task,processes:rows.map(row=>row.spec)}
    const [missing]=missingVariables(next,variableUses(next,windows))
    return {rows,missing,repeats:repeatedLines(rows)}
  }
  function preview() {
    const result=reviewBatch(source,task.processes,choices.current)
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
  return <Modal title={rows ? 'Review processes' : 'Paste commands'} width={786} className="batch-processes" close={dismiss}
    subtitle={(recovered ? 'Recovered unsaved changes. ' : '')+(rows ? 'Unchecked processes are added but excluded from the next run.' : 'One executable and its arguments per line. Blank lines are ignored.')}
    footer={rows ? <>
      <Button look="quiet" onClick={()=>{set(undefined);retain(source)}}>Back to commands</Button>
      {unique && <Button disabled={unique.some(row=>!row.spec.name.trim())} onClick={()=>add(unique)}>
        Add {label(unique.length,'unique process','unique processes')}
      </Button>}
      <DialogActions close={dismiss} title={'Add '+label(rows.length,'process','processes')} disabled={!!invalid}
        error={draft.error || invalid && 'Enter a name on line '+invalid.line+'.'}
        confirm={()=>add(rows)}/>
    </> : <DialogActions close={dismiss} title="Review commands" error={draft.error} disabled={!source.trim()} confirm={preview}/>}>
    {draft.prompt}
    {!rows ? <div className="modal-body form" key="source">
      <Field title={'Commands · up to '+(maxProcesses-task.processes.length)+' more'}
        hint={<>Quote paths and values with spaces. Use <code>""</code> for an empty argument.</>}>
        <textarea ref={input} rows={8} autoFocus aria-label="Commands" spellCheck={false} className="mono" aria-invalid={!!error}
          placeholder={'python3 "build A.py" --size 100\npython3 "build B.py" --size 100'} value={source}
          onChange={e=>{change(e.target.value);retain(e.target.value);fail('')}}/>
      </Field>
      {error && <p className="issue" role="alert">{error}</p>}
      <p className="hint">Benchline expands task variables without a shell. Arguments stay separate. Nothing runs when you review or add processes.</p>
    </div> : <div className="modal-body" key="review">
      <div className="row">
        <Checkbox label="Select all new processes" mixed={count>0 && count<rows.length} value={count===rows.length}
          onChange={selected=>update(undefined,{selected})}/>
        <strong aria-live="polite">{count} of {rows.length} selected</strong>
        <span className="grow"/>
        <span className="hint">Uses task input, checks and working directory</span>
      </div>
      {review?.missing && <p className="issue">{missingMessage(review.missing)}</p>}
      {limit && <p className="issue">{limit}</p>}
      {unique && <p className="batch-repeats">
        {label(rows.length-unique.length,'repeated line')} with the same executable and arguments.
        {' '}Adding unique processes keeps the first name and selection for each command.
        {' '}{unique.filter(row=>row.spec.selected).length} of {label(unique.length,'unique process','unique processes')} selected.
      </p>}
      <p className="hint">Each result uses standard output. Edit a process after adding it to change its output or environment.</p>
      {rows.map(({line,spec,command},index)=><div className="batch-row" key={spec.id}>
        <Checkbox label={'Select line '+line+' for the next run'} value={spec.selected} onChange={selected=>update(line,{selected})}/>
        <span>Line {line}{repeats?.has(line) && <small>Matches line {repeats.get(line)}</small>}</span>
        <input autoFocus={!index} aria-label={'Process name on line '+line} maxLength={120} aria-invalid={!spec.name.trim()}
          value={spec.name} onChange={e=>update(line,{name:e.target.value})}/>
        <Disclosure title={<><code className="ellipsis">{command}</code> · {label(spec.args.length,'argument')}</>}>
          {()=> <Json value={{command:spec.command,args:spec.args}}/>}
        </Disclosure>
      </div>)}
    </div>}
  </Modal>
}
