import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronRight, FileInput, FileOutput, FolderOpen, Hash, Pencil, Plus, Repeat2, Search, SquareTerminal, Table2, TriangleAlert, Variable, X } from 'lucide-react'
import { missingVariables, previewValues, renameVariable, shortValue, unavailableVariable, variableRanges, variableUses, type PreviewStep, type VariableGroup, type VariableInfo, type VariableSource } from '../shared/command'
import { selected, variableReader, type BundledPaths, type Pair, type ProcessSpec, type Task } from '../shared/model'
import { executionLimitError, fieldLimit, maxVariables, optionsError, variablesError } from '../shared/validate'
import { listSummary } from '../shared/variablePlan'
import { enteredListText, storedOffset } from '../shared/cycleList'
import { CycleReview } from './CycleReview'
import { api, Button, enteredText, IconButton, label, Modal } from './kit'
import { NumberRange } from './NumberRange'
import { VariablePlan } from './VariablePlan'

type Scope = {
  task:Task; spec?:ProcessSpec; windows:boolean; step?:PreviewStep; paths:BundledPaths
  setVariables:(variables:Pair[])=>void
}
const fullMessage = 'A task holds up to '+maxVariables+' variables. Remove one to add another.'
const groupNames:Record<VariableGroup,string> = {
  task:'Task variables', input:'Input and files', run:'Run details', bundled:'Built into Benchline', validator:'Validator'
}
type ListChange = {current:Pair; restore:Pair; redo:boolean}
const Context = createContext<(Scope & {
  values:Map<string,VariableInfo>; change?:ListChange; remember:(change?:ListChange)=>void
}) | null>(null)
export function VariableScope({children, ...scope}:Scope & {children:ReactNode}) {
  const {task, spec, step, paths} = scope
  const values = useMemo(()=>previewValues(task,spec,step,paths),
    [task.variables,task.input,task.name,spec?.name,step?.iteration,step?.warmup,paths])
  const [change,remember] = useState<ListChange>()
  return <Context.Provider value={{...scope,values,change,remember}}>{children}</Context.Provider>
}
function symbol(key:string) {
  switch(key) {
    case 'examples': case 'dir': return FolderOpen
    case 'node': return SquareTerminal
    case 'input': case 'inputFile': return FileInput
    case 'output': case 'result': case 'stdout': case 'stderr': return FileOutput
    case 'iteration': return Hash
    default: return Variable
  }
}
function readable(value:string, limit=44) {
  const text = shortValue(value,limit)
  return text==='' ? 'Empty' : /^\s|\s$|[\r\n\t]/.test(text) ? JSON.stringify(text) : text
}
function inlineValue(item:VariableInfo, limit?:number) {
  return item.group!=='bundled' && item.value!==undefined ? readable(item.value,limit) : undefined
}

function partialCoverage(count:number, task:Task) {
  const {iterations,warmups} = task.options
  if (!Number.isInteger(iterations) || iterations<1 || count<=iterations) return
  const problem = optionsError({...task.options,iterations:count}) ||
    executionLimitError((count+warmups)*selected(task).length)
  const message = 'This task measures only the first '+iterations+' of '+count+' values.'
  return {message,problem}
}

function selectLine(input:HTMLTextAreaElement | null, value:string, line:number) {
  if (!input?.isConnected) return
  // CRLF takes one position in the textarea. A lone CR is part of a value.
  const text = value.replaceAll('\r\n','\n')
  let start = 0
  for (let i=1; i<line; i++) start = text.indexOf('\n',start)+1
  const end = text.indexOf('\n',start)
  input.focus()
  input.setSelectionRange(start,end<0 ? text.length : end)
}

function VariableFields({pair, index, update, remove, fixedName, focus, cover}: {
  pair:Pair; index:number; update:(pair:Pair)=>void; remove?:()=>void; fixedName?:boolean; focus?:boolean
  cover?:(iterations:number)=>void
}) {
  const number = index + 1
  const {task,change,remember} = useContext(Context)!
  const {iterations} = task.options
  const [generating, generate] = useState(false)
  const [review, showReview] = useState<'find'|'jump'>()
  const editor = useRef<HTMLTextAreaElement>(null)
  const list = useMemo(()=>pair.cycle && pair.value.length<=fieldLimit
    ? {...listSummary(pair.value),literalCR:/\r(?!\n)/.test(pair.value)} : undefined,[pair.cycle,pair.value])
  const count = list?.count ?? 1
  const partial = partialCoverage(count,task)
  // The picker edits one variable at a time. The full editors have a joint preview.
  const preview = !remove && list ? [1,2,3,4].filter(i=>i<=iterations).map(variableReader(pair)) : undefined
  const go = (line:number)=>selectLine(editor.current,pair.value,line)
  function apply(value:string) {
    if (value!==pair.value) {
      const current = {...pair,value}
      remember({current,restore:pair,redo:false})
      update(current)
    }
    generate(false)
    showReview(undefined)
  }
  return <div className="variable-definition">
    <div className="variable-fields">
      <label>Name<input className="mono" spellCheck={false} placeholder="size" aria-label={'variable '+number+' name'} value={pair.key}
        readOnly={fixedName} autoFocus={focus && !fixedName} onChange={e=>update({...pair,key:e.target.value})}/></label>
      <label>{pair.cycle ? 'Values · one per line' : 'Value'}
        {pair.cycle || /[\r\n]/.test(pair.value)
          ? <textarea ref={editor} className="mono" rows={3} spellCheck={false} autoFocus={focus && fixedName} placeholder={'100\n500\n1000'}
              aria-label={'Values for variable '+number} value={pair.value.replace(/\r\n?/g,'\n')}
              onKeyDown={event=>{
                if (!list || event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
                const key = event.key.toLowerCase()
                if (key!=='f' && key!=='g') return
                event.preventDefault()
                showReview(key==='f' ? 'find' : 'jump')
              }}
              onChange={e=>update({...pair,value:enteredListText(pair.value,e.target.value,e.target.selectionStart)})}/>
          : <input className="mono" spellCheck={false} autoFocus={focus && fixedName} placeholder="1000" aria-label={'variable '+number+' value'}
              value={pair.value} onChange={e=>update({...pair,value:e.target.value})}/>}
      </label>
      <Button icon={Repeat2} look="quiet" size="sm" aria-label={'Cycle values for variable '+number} aria-pressed={!!pair.cycle}
        onClick={()=>update({...pair,cycle:!pair.cycle})}>Cycle values</Button>
      {remove && <IconButton icon={X} label={'Remove variable '+number} onClick={remove}/>}
      {pair.cycle && <div className="cycle-tools">
        <button type="button" className="link" aria-haspopup="dialog" aria-label={'Generate range for variable '+number}
          onClick={()=>generate(true)}>Generate range</button>
        {list && <button type="button" className="link" aria-haspopup="dialog" aria-label={'Review lines for variable '+number}
          title="Find text (Ctrl+F) or jump to a line (Ctrl+G)" onClick={()=>showReview('find')}>Review lines</button>}
        {change?.current===pair && <button type="button" className="link"
          aria-label={(change.redo ? 'Redo' : 'Undo')+' list edit for variable '+number} onClick={()=>{
            // Match the exact edited pair. Never overwrite newer typing or another row after removal.
            remember({current:change.restore,restore:pair,redo:!change.redo})
            update(change.restore)
          }}>{change.redo ? 'Redo list edit' : 'Undo list edit'}</button>}
      </div>}
    </div>
    {list && <>
      <div className="list-details hint">
        <span>{label(count,'line')}</span>
        {list.empty>0 && <button type="button" className="link" onClick={()=>go(list.firstEmpty)}
          aria-label={'Select first empty line for variable '+number}>{label(list.empty,'empty line')}</button>}
        {list.repeats>0 && <button type="button" className="link" onClick={()=>go(list.firstRepeat)}
          aria-label={'Select first repeated line for variable '+number}>{label(list.repeats,'repeated value')}</button>}
        {partial && <button type="button" className="link" onClick={()=>go(iterations+1)}
          aria-label={'Select first unmeasured line for variable '+number}>{count-iterations} unmeasured</button>}
      </div>
      {list.literalCR && <p className="hint">A lone carriage return is part of a value. Choose Review lines to see it as <code>\r</code>.</p>}
      {preview && <div className="value-sequence" aria-label="Iteration preview">
        {preview.map((value,i)=><span key={i}><small>Iteration {i+1}</small><code>{readable(value,14)}</code></span>)}
      </div>}
      {(partial || preview) && <p className="hint">{partial ? <>{partial.message}{' '}
        {partial.problem || (cover
          ? <button type="button" className="link" onClick={()=>cover(count)}>Use {count} iterations</button>
          : 'Increase Iterations in Configure to measure them all.')}</>
        : 'The list repeats. Every process starts at line one for warmups and again for measurements.'}</p>}
    </>}
    {generating && <NumberRange name={pair.key} current={pair.value} existing={list?.count} coverage={n=>partialCoverage(n,task)?.message}
      close={()=>generate(false)} apply={apply}/>}
    {review && <CycleReview pair={pair} iterations={iterations} jumpFirst={review==='jump'} paired={task.variables.some(item=>item!==pair && item.cycle)}
      apply={apply} close={()=>showReview(undefined)} select={line=>{
        showReview(undefined)
        requestAnimationFrame(()=>go(line))
      }}/>}
  </div>
}

function RenameVariable({name,uses,apply,close}:{
  name:string; uses:ReturnType<typeof variableUses>; apply:(task:Task)=>void; close:()=>void
}) {
  const {task,windows,values} = useContext(Context)!
  const [key,change] = useState(name)
  const [error,fail] = useState('')
  const id = useId()
  const issue = key!==name && (variablesError([{key,value:''}]) ||
    (values.has(key) || uses.has(key) ? 'That name is already in use.' : error))
  return <Modal title="Rename task variable" width={490} close={close}
    footer={<><span className="grow"/><Button look="quiet" onClick={close}>Cancel</Button>
      <Button look="primary" type="submit" form={id} disabled={key===name || !!issue}>Rename variable</Button></>}>
    <form id={id} className="modal-body form" onSubmit={event=>{
      event.preventDefault()
      if (key===name || issue) return
      const result = renameVariable(task,windows,name,key)
      if (result.task) apply(result.task)
      else fail(result.error)
    }}>
      <label className="field"><span className="field-title">New variable name</span>
        <input autoFocus className="mono" spellCheck={false} maxLength={256} value={key} onFocus={event=>event.target.select()}
          aria-invalid={!!issue} onChange={event=>{ change(event.target.value); fail('') }}/>
      </label>
      {issue && <div role="alert" className="form-error">{issue}</div>}
      <p className="hint">Update references to <code>{'{{'+name+'}}'}</code> in {[...uses.get(name)!].join(', ')}.
        Literal text and saved runs stay unchanged. Save the task to keep this edit.</p>
    </form>
  </Modal>
}

export function TaskVariables({addArgument,rename,cover}:{
  addArgument?:(token:string)=>void; rename?:(task:Task)=>void; cover?:(iterations:number)=>void
}) {
  const {task, spec, step, windows, values, setVariables} = useContext(Context)!
  const [added, focus] = useState(-1)
  const [renaming, editName] = useState<string>()
  const [preview, showPlan] = useState(false)
  const [removed,undoRemoval] = useState<{before:Pair[];after:Pair[];index:number}>()
  const section = useRef<HTMLElement>(null)
  const items = task.variables
  const full = items.length>=maxVariables
  const many = items.length>=5
  const error = variablesError(items)
  const uses = useMemo(()=>variableUses(task,windows,spec),[task.processes,task.cwd,task.input,task.checks,windows,spec])
  const missing = missingVariables(task,uses)
  function add(key='') {
    if (full) return
    focus(items.length)
    setVariables([...items,{key,value:''}])
  }
  function focusVariable(index:number) {
    requestAnimationFrame(()=>{
      const name = section.current?.querySelectorAll('.variable-row')[index]?.querySelector('input')
      name?.focus({preventScroll:true})
      name?.scrollIntoView({block:'center'})
    })
  }
  return <section className="variable-list" ref={section}>
    <div className={'row variable-actions'+(many ? ' many' : '')}><h3>Task variables</h3><span className="grow"/>
      {many && <select aria-label="Jump to task variable" value="" onChange={event=>focusVariable(+event.target.value)}>
        <option value="" disabled>Jump to variable…</option>
        {items.map((item,i)=><option key={i} value={i}>{item.key || 'Unnamed'} · {i+1}{item.cycle && ' · Cycle'}</option>)}
      </select>}
      {items.some(item=>item.cycle) && <Button size="sm" icon={Table2} aria-haspopup="dialog"
        onClick={()=>showPlan(true)}>Preview combinations</Button>}
      <Button size="sm" icon={Plus} disabled={full} onClick={()=>add()}>Add variable</Button>
      {removed?.after===items && <div role="status" className="row hint">
        Removed {shortValue(removed.before[removed.index].key,36) || 'variable '+(removed.index+1)}.
        <button type="button" className="link" aria-label="Undo variable removal" onClick={()=>{
          setVariables(removed.before)
          undoRemoval(undefined)
          focusVariable(removed.index)
        }}>Undo</button>
      </div>}
    </div>
    {preview && <VariablePlan task={task} step={step} uses={uses} cover={cover} close={()=>showPlan(false)}
      select={(pair,line)=>{
        const row = section.current?.querySelectorAll('.variable-row')[items.indexOf(pair)]
        showPlan(false)
        requestAnimationFrame(()=>selectLine(row?.querySelector('textarea') ?? null,pair.value,line))
      }}/>}
    <p className="hint">Name a value and reuse it with <b>Arguments → Use variable</b>. Edits apply across this task.
      {spec && uses.size>0 && <> Rename references together in <b>Configure → Input &amp; variables</b>.</>}</p>
    {full && <p className="hint">{fullMessage}</p>}
    {error && items.every(pair=>pair.key) && <p role="alert" className="form-error">{error}</p>}
    {missing.map(key=><div className="missing-reference" key={key}>
      <TriangleAlert size={16}/><span><b>{shortValue(key)}</b> is used by {[...uses.get(key)!].join(', ')}. {unavailableVariable(key,'taskPath')}</span>
      {!values.has(key) && <Button icon={Plus} size="sm" disabled={full} onClick={()=>add(key)}>Define variable</Button>}
    </div>)}
    {items.map((pair,i)=><div className="variable-row" key={i}>
      <VariableFields pair={pair} index={i} focus={added===i} cover={cover}
        update={next=>setVariables(items.map((item,index)=>index===i ? next : item))}
        remove={()=>{
          const after = items.toSpliced(i,1)
          undoRemoval({before:items,after,index:i})
          setVariables(after)
        }}/>
      {pair.key && <div className="variable-usage hint">
        <span>{uses.has(pair.key) ? 'Used by '+[...uses.get(pair.key)!].join(', ') : 'Not used yet'}</span>
        {rename && !error && uses.has(pair.key) && <button type="button" className="link" aria-haspopup="dialog"
          aria-label={'Rename '+pair.key+' in task'} onClick={()=>editName(pair.key)}>Rename in task</button>}
        {addArgument && !error && <button type="button" className="link" aria-label={'Add '+pair.key+' as an argument'}
          onClick={()=>addArgument('{{'+pair.key+'}}')}>Add as argument</button>}
      </div>}
    </div>)}
    {rename && renaming && <RenameVariable name={renaming} uses={uses} close={()=>editName(undefined)}
      apply={task=>{rename(task); editName(undefined)}}/>}
    {!items.length && !missing.length && <div className="variable-example">
      <span>Example</span> <code>size</code> <ChevronRight size={14}/> <code>1000</code>
      <span>Use it in two processes to test the same size.</span>
    </div>}
    <details className="variable-reference">
      <summary>Built-in variables</summary>
      <p className="hint">Benchline supplies these values for you. Choose them with <b>Use variable</b> or use the text form shown here.</p>
      {[...values].map(([key,item])=>item.group!=='task' && <div key={key}>
        <b>{item.label}</b><code>{'{{'+key+'}}'}</code>
        <p className="hint">{item.group==='validator' && 'Custom validators only. '}{item.note}</p>
      </div>)}
    </details>
  </section>
}

type PickerProps = {
  label:string; source:VariableSource; selected?:string
  insert:(value:string)=>void; close:()=>void
}
function VariablePicker({label, source, selected, insert, close}:PickerProps) {
  const {task, values, setVariables, step, windows, change, remember} = useContext(Context)!
  const formId = useId()
  const [query, search] = useState('')
  const [original] = useState(task.variables)
  const [originalChange] = useState(change)
  const full = original.length>=maxVariables
  const [editing, edit] = useState<number>()
  const [replacing, replace] = useState(false)
  const current = selected ? values.get(selected) : undefined
  const info = selected && current && !unavailableVariable(selected,source) ? current : undefined
  const index = original.findIndex(pair=>pair.key===selected)
  const choose = (key:string) => insert('{{'+key+'}}')
  const create = (key='') => {
    if (full) return
    edit(original.length)
    setVariables([...original,{key,value:''}])
  }
  if (editing !== undefined) {
    const fresh = editing === original.length
    const cancel = () => {remember(originalChange); setVariables(original); close()}
    const pair = task.variables[editing]
    const error = variablesError(task.variables)
    return <Modal width={550} title={fresh?'New task variable':'Edit task variable'} close={cancel}
      footer={<><span className="grow"/><Button look="quiet" onClick={cancel}>Cancel</Button>
        <Button look="primary" disabled={!!error} type="submit" form={formId}>{fresh?'Create and insert':'Apply'}</Button></>}>
      <form id={formId} className="modal-body form variable-form" onSubmit={e=>{
        e.preventDefault()
        if (error) return
        if (fresh) choose(pair.key)
        else close()
      }}>
        <VariableFields pair={pair} index={editing} fixedName={!fresh} focus
          update={next=>setVariables(task.variables.map((item,i)=>i===editing ? next : item))}/>
        {error && pair.key && <div className="form-error" role="alert">{error}</div>}
        <p className="hint">Every process using this variable gets the new value when you save.</p>
      </form>
    </Modal>
  }
  if (selected && !replacing) {
    const path = (selected==='input' || selected==='inputFile') && task.input.type==='file'
    return <Modal title={info?.label || (current?'Unavailable variable':'Unknown variable')} subtitle={info && groupNames[info.group]} width={496} close={close}
      footer={<><Button look="quiet" onClick={()=>insert('')}>Remove from field</Button><span className="grow"/>
        <Button onClick={()=>replace(true)}>Replace</Button><Button look="primary" onClick={close}>Done</Button></>}>
      <div className="modal-body form variable-detail">
        {info ? <>
          <p>{info.note}</p>
          {info.value !== undefined && <div><div className="hint">{info.group==='bundled' ? 'On this computer' :
            'Value for '+(step?.warmup ? 'warmup ' : 'iteration ')+(step?.iteration ?? 1)}</div>
            <pre>{info.value===''?'Empty text':info.value}</pre></div>}
          {path && <div><div className="hint">Shared file</div><pre>{task.input.value}</pre></div>}
          <div className="hint">In text, <code>{'{{'+selected+'}}'}</code> tells Benchline to insert this value.</div>
          {index>=0 && <Button icon={Pencil} onClick={()=>edit(index)}>Edit shared value</Button>}
        </> : <>
          <p>{current ? unavailableVariable(selected,source) : 'This task has no variable named “'+shortValue(selected)+'”.'}</p>
          {!current && <Button icon={Plus} disabled={full} onClick={()=>create(selected)}>Define variable</Button>}
          {!current && full && <p className="hint">{fullMessage}</p>}
        </>}
      </div>
    </Modal>
  }
  const term = query.trim()
  const ref = variableRanges(term,windows)[0]
  const name = ref?.start===0 && ref.end===term.length ? ref.key : term
  const groups = new Map<VariableGroup,[string,VariableInfo][]>()
  for (const [key,item] of values) {
    if (unavailableVariable(key,source) || ![key,item.label,item.note].join(' ').toLowerCase().includes(name.toLowerCase())) continue
    if (!groups.has(item.group)) groups.set(item.group,[])
    groups.get(item.group)!.push([key,item])
  }
  function navigate(e:KeyboardEvent<HTMLElement>) {
    if (e.nativeEvent.isComposing) return
    if (e.key==='Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault()
      const matches = [...groups.values()].flat()
      const exact = matches.find(([key])=>key===name)
      if (exact) choose(exact[0])
      else if (matches.length===1) choose(matches[0][0])
    }
    if (e.key!=='ArrowUp' && e.key!=='ArrowDown') return
    const options = e.currentTarget.closest('.variable-picker')?.querySelectorAll<HTMLElement>('.value-search input,.variable-option')
    if (!options?.length) return
    e.preventDefault()
    const index = Array.from(options).indexOf(e.target as HTMLElement)
    options[(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length].focus()
  }
  return <Modal title={replacing?'Replace variable':'Use a variable'} width={518} close={close} className="variable-picker"
    subtitle={label+' · Benchline fills in the value on each execution.'}>
    <div className="value-search"><Search size={16}/><input autoFocus aria-label="Find a variable" value={query}
      placeholder="Search by name or purpose" onChange={e=>search(e.target.value)}
      onKeyDown={navigate}/>
      <Button size="sm" icon={Plus} disabled={full} onClick={()=>create(name)}>New variable</Button>
    </div>
    <div className="modal-body" onKeyDown={navigate}>
      {full && <p className="hint">{fullMessage}</p>}
      {!groups.size && <p className="hint">No matching variables. {full ? 'Try another name.' : 'Create a task variable or try another name.'}</p>}
      {[...groups].map(([group,items])=><section key={group}>
        <h3>{groupNames[group]}</h3>
        {items.map(([key,item])=>{
          const Icon = symbol(key)
          const value = inlineValue(item)
          return <button type="button" key={key} aria-label={item.label} aria-description={[item.note,value].join(' ')}
            className="variable-option" onClick={()=>choose(key)}>
            <Icon size={17}/><span><b>{item.label}</b><small>{item.note}</small></span>
            {value!==undefined && <code className="ellipsis">{value}</code>}
            {selected===key && <Check size={15}/>}
          </button>
        })}
      </section>)}
    </div>
  </Modal>
}

export function AddVariable({insert, validator}:{insert:(value:string)=>void; validator:boolean}) {
  const [show, open] = useState(false)
  return <>
    <Button size="sm" look="quiet" icon={Variable} onClick={()=>open(true)}>Use variable</Button>
    {show && <VariablePicker label="New argument" source={validator?'validator':'command'} close={()=>open(false)}
      insert={value=>{open(false); insert(value)}}/>}
  </>
}

type Range = {start:number; end:number; key?:string}
type ValueProps = {
  label:string; value:string; set:(value:string)=>void; placeholder?:string
  source?:VariableSource; browse?:'file'|'directory'|'program'; rows?:number
}

// Let native inputs handle selection, paste, undo and IME. A linked value
// stays a button on focus. Only the pencil switches it to the raw expression.
export function ValueField({label,value,set,placeholder,source='command',browse,rows}:ValueProps) {
  const {values,windows} = useContext(Context)!
  const [raw, edit] = useState(false)
  const [picker, open] = useState<Range>()
  const field = useRef<HTMLDivElement>(null)
  const pressing = useRef(false)
  const selection = useRef<Range | undefined>(undefined)
  const name = label[0].toLowerCase()+label.slice(1)
  const ranges = value.length<=4096 ? variableRanges(value,windows) : []
  const spaced = raw && !ranges.length && value.length<=4096 && value.match(/\{\{([ \t]*[A-Za-z_][\w.-]*[ \t]*)\}\}/)?.[1]
  const linked = !raw && ranges.length>0 && ranges.length<=32
  const text = value.replace(/\r\n?/g,'\n')
  const remember = (input:HTMLInputElement|HTMLTextAreaElement) => {
    const offset = (position:number)=>value===text ? position : storedOffset(value,position)
    selection.current = {start:offset(input.selectionStart??text.length),end:offset(input.selectionEnd??text.length)}
  }
  const update = (next:string) => {
    edit(true)
    set(enteredText(value,next))
  }
  useEffect(()=>{
    if (!raw || picker) return
    const el = field.current!
    let frame=0
    el.querySelector<HTMLElement>('input,textarea')?.focus()
    // Blur precedes click. Changing the expression into buttons during a
    // press can move the next control out from under the pointer.
    const down = () => { pressing.current = true }
    const up = () => {
      pressing.current = false
      frame=requestAnimationFrame(()=>{ if (!el.contains(document.activeElement)) edit(false) })
    }
    document.addEventListener('pointerdown',down,true)
    document.addEventListener('pointerup',up,true)
    document.addEventListener('pointercancel',up,true)
    return ()=>{
      cancelAnimationFrame(frame)
      pressing.current = false
      document.removeEventListener('pointerdown',down,true)
      document.removeEventListener('pointerup',up,true)
      document.removeEventListener('pointercancel',up,true)
    }
  },[raw,picker])
  const attrs = {
    className:'mono', spellCheck:false, 'aria-label':label, value:text, placeholder,
    onFocus:()=>edit(true)
  }
  const insert = (token:string) => {
    if (!picker) return
    set(value.slice(0,picker.start)+token+value.slice(picker.end))
    open(undefined)
    edit(false)
    selection.current=undefined
  }
  return <div ref={field} className="value-field" onBlur={event=>{
    if (picker || field.current?.contains(event.relatedTarget)) return
    // A row can be reused for another argument after moving or deleting it.
    selection.current=undefined
    if (!pressing.current) edit(false)
  }}>
    {linked ? <div className="linked-value" role="group" aria-label={label}>
      {ranges.map((range,i)=>{
        const key=range.key
        const found=values.get(key)
        const item=found && !unavailableVariable(key,source) ? found : undefined
        const Icon=item ? symbol(key) : TriangleAlert
        const title=item?.label || (found?'Unavailable · ':'Unknown · ')+key
        const shown=item && inlineValue(item,32)
        return <span key={range.start}>{value.slice(i===0?0:ranges[i-1].end,range.start)}
          <button type="button" className={'value-chip'+(item?'':' missing')} aria-label={title}
            aria-description={shown} title={item?.note || 'Choose or define a variable'} onClick={()=>open(range)}>
            <Icon size={14}/><span className="ellipsis">{title}</span>
            {shown!==undefined && <code className="ellipsis">{shown}</code>}
          </button>
        </span>
      })}
      {value.slice(ranges.at(-1)!.end)}
    </div> : rows || text.includes('\n')
      ? <textarea {...attrs} rows={rows ?? 3} onChange={e=>update(e.target.value)} onBlur={e=>remember(e.target)}/>
      : <span className="value-input"><input {...attrs} onChange={e=>update(e.target.value)} onBlur={e=>remember(e.target)}/></span>}
    <div className="value-tools">
      {linked
        ? <IconButton icon={Pencil} size={14} label={'Edit '+name+' as text'} onClick={()=>edit(true)}/>
        : <button className="icon-button insert-value" type="button" aria-label={'Insert variable in '+name}
            title={'Insert variable in '+name} onClick={()=>open(selection.current ?? {start:value.length,end:value.length})}>
            <Plus size={14}/><span>Variable</span>
          </button>}
      {browse && <IconButton icon={FolderOpen} label={'Browse for '+name} onClick={async()=>{
        const path=await api.pick(browse)
        if (path) set(path)
      }}/>}
    </div>
    {raw && ranges.length>0 && <div className="hint expression-note">
      <code>{'{{'+shortValue(ranges[0].key,32)+'}}'}</code> {unavailableVariable(ranges[0].key,source) ||
        'inserts '+(values.get(ranges[0].key)?.label || 'an undefined variable')+'.'}
    </div>}
    {spaced && spaced!==spaced.trim() && <div className="hint expression-note">
      This is plain text. Remove the spaces to use <code>{'{{'+shortValue(spaced.trim(),32)+'}}'}</code> as a variable.
    </div>}
    {picker && <VariablePicker label={label} source={source} selected={picker.key} insert={insert} close={()=>open(undefined)}/>}
  </div>
}
