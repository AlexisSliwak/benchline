import { useId, useMemo, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { argumentMatches, copyCommand, quotedValue, type CommandParts, type Placement } from '../shared/processReuse'
import type { ProcessSpec } from '../shared/model'
import { DialogActions, Disclosure, Field, IconButton, label, Modal } from './kit'

export type Destination = {mode:Placement;before:string}

export function ArgumentDestination({current,value,set,paste}:{
  current:string[]; value:Destination; set:(value:Destination)=>void; paste?:'command'|'arguments'
}) {
  const name = paste==='command' ? 'Apply pasted command' : paste==='arguments' ? 'Place pasted arguments' : 'Place selected arguments'
  const before = value.mode==='insert' ? current[Number(value.before)-1] : undefined
  return <div className="argument-destination">
    <Field title={name}>
      <div className="select">
        <select aria-label={name} value={value.mode} onChange={e=>{
          const mode=e.target.value
          if (mode==='replace' || mode==='append' || mode==='insert') set({...value,mode})
        }}>
          <option value="replace">{paste==='command' ? 'Use entire command' : 'Replace all arguments'}</option>
          <option value="append">Append arguments</option>
          {!!current.length && <option value="insert">Insert before an argument</option>}
        </select><ChevronDown size={15}/>
      </div>
    </Field>
    {value.mode==='insert' && <Field title={'Before argument (1–'+current.length+')'}>
      <input aria-label="Before argument" type="number" min={1} max={current.length} value={value.before}
        aria-invalid={before===undefined} onChange={e=>set({...value,before:e.target.value})} onFocus={e=>e.currentTarget.select()}/>
    </Field>}
    {before!==undefined && <span className="hint ellipsis">Insert before <code>{quotedValue(before.slice(0,120))}{before.length>120 && '…'}</code></span>}
  </div>
}

function ReviewValue({value,field}:{value:string;field:string}) {
  if (value.length<=256) return <label htmlFor={field}><code>{quotedValue(value)}</code></label>
  return <Disclosure title={<code>{quotedValue(value.slice(0,160))}… Show full value</code>}>
    {()=><code>{quotedValue(value)}</code>}
  </Disclosure>
}

const pageSize = 24

function PickArguments({args,selected,set}:{
  args:string[];selected:Set<number>;set:(selected:Set<number>)=>void
}) {
  const [query,search] = useState('')
  const [page,turn] = useState(0)
  const id = useId()
  const matches = useMemo(()=>argumentMatches(args,query),[args,query])
  const start = page*pageSize
  const outside = selected.size-matches.filter(i=>selected.has(i)).length
  const change = (positions:number[],include:boolean)=>{
    const next=new Set(selected)
    for (const i of positions) {
      if (include) next.add(i)
      else next.delete(i)
    }
    set(next)
  }
  return <div className="field">
    <div className="args-heading"><span>Arguments · {selected.size} of {args.length} selected</span>
      <button type="button" className="link" disabled={matches.length===selected.size-outside}
        onClick={()=>change(matches,true)}>{query ? 'Select matches' : 'Select all'}</button>
      {!!outside && !!matches.length && <button type="button" className="link"
        onClick={()=>set(new Set(matches))}>Select only matches</button>}
      <button type="button" className="link" disabled={!selected.size} onClick={()=>set(new Set())}>Clear selection</button>
    </div>
    <div className="row">
      <input type="search" aria-label="Find source arguments" placeholder="Find arguments" spellCheck={false} value={query}
        onChange={e=>{search(e.target.value);turn(0)}}/>
      {matches.length>pageSize && <div className="argument-pages">
        <IconButton label="Previous source arguments" icon={ChevronLeft} disabled={!page} onClick={()=>turn(page-1)}/>
        <span>{start+1}–{Math.min(start+pageSize,matches.length)} of {matches.length}</span>
        <IconButton label="Next source arguments" icon={ChevronRight} disabled={start+pageSize>=matches.length} onClick={()=>turn(page+1)}/>
      </div>}
    </div>
    {!!outside && <span className="hint" role="status">{outside} selected outside this search.</span>}
    <div className="copy-arguments" key={query+':'+page}>
      {!matches.length && <p className="hint">No matching arguments.</p>}
      {matches.slice(start,start+pageSize).map(i=><div key={i} className="copy-part">
        <label><input type="checkbox" id={id+i} aria-label={'Copy argument '+(i+1)} aria-description={quotedValue(args[i].slice(0,256))} checked={selected.has(i)}
          onChange={e=>change([i],e.target.checked)}/>{i+1}</label>
        <ReviewValue field={id+i} value={args[i]}/>
      </div>)}
    </div>
  </div>
}

export function CopyCommand({processes,target,apply,close}:{
  processes:ProcessSpec[];target:ProcessSpec;apply:(changes:Partial<CommandParts>)=>void;close:()=>void
}) {
  const pathId = useId()
  const [id,choose] = useState('')
  const [command,setCommand] = useState(false)
  const [cwd,setCwd] = useState(false)
  const [args,setArgs] = useState(new Set<number>())
  const [where,place] = useState<Destination>({mode:'append',before:'1'})
  const source = processes.find(p=>p.id===id)
  const result = source && copyCommand(source,target,{command,cwd,args},where.mode,Number(where.before))
  const changes = result?.changes
  const canApply = changes && Object.keys(changes).length>0
  const placement = where.mode==='replace' ? 'Replace '+label(target.args.length,'argument')+' with '+args.size :
    where.mode==='insert' ? 'Insert '+label(args.size,'argument')+' before #'+where.before : 'Append '+label(args.size,'argument')
  return <Modal className="copy-command" title="Copy from process" width={618} close={close}
    footer={<>
      {canApply && <span role="status">{[changes.command!==undefined && 'Executable',
        changes.cwd!==undefined && 'Working directory',changes.args && placement].filter(Boolean).join(' · ')}</span>}
      <DialogActions title="Copy selected" close={close} confirm={()=>{ if (canApply) apply(changes) }}
        error={result?.error} disabled={!canApply}/>
    </>}>
    <div className="modal-body form">
      <Field title="Source process" hint="Copy only the selected fields. Input, output, environment and checks stay unchanged.">
        <div className="select">
          <select aria-label="Source process" autoFocus value={id} onChange={e=>{
            const next=processes.find(p=>p.id===e.target.value)
            choose(e.target.value)
            setCommand(!!next && !target.command)
            setCwd(false)
            setArgs(new Set(!target.args.length && next ? next.args.keys() : []))
            place({mode:'append',before:'1'})
          }}>
            <option value="">Choose a process in this task</option>
            {processes.map((p,i)=>p.id!==target.id && <option key={p.id} value={p.id}>{i+1} · {quotedValue(p.name).slice(1,-1)}</option>)}
          </select><ChevronDown size={15}/>
        </div>
      </Field>
      {source && <>
        <div className="copy-paths">
          <div className="copy-part">
            <label><input type="checkbox" id={pathId+'program'} aria-label="Copy executable" checked={command} disabled={target.command===source.command}
              onChange={e=>setCommand(e.target.checked)}/>Executable</label>
            <ReviewValue value={source.command} field={pathId+'program'}/>
          </div>
          <div className="copy-part">
            <label><input type="checkbox" id={pathId+'folder'} aria-label="Copy working directory" checked={cwd} disabled={target.cwd===source.cwd}
              onChange={e=>setCwd(e.target.checked)}/>Working directory</label>
            {source.cwd ? <ReviewValue value={source.cwd} field={pathId+'folder'}/> : <label htmlFor={pathId+'folder'}>Use task directory</label>}
          </div>
        </div>
        {!!source.args.length && <PickArguments key={id} args={source.args} selected={args} set={setArgs}/>}
        {!!target.args.length && !!source.args.length && <ArgumentDestination current={target.args} value={where} set={place}/>}
        <p className="hint">Quotes show exact values. Variables stay as written. Arguments keep their original order.</p>
      </>}
    </div>
  </Modal>
}
