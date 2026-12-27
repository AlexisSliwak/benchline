import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, FolderOpen, Plus, X } from 'lucide-react'
import { argumentMatches, arrangeArguments, quotedValue, replaceArguments, selectedLines, type ArgumentAction } from '../shared/processReuse'
import { argumentLimit, maxArguments } from '../shared/validate'
import { AddVariable, ValueField } from './Variables'
import { linesAfter, PasteCommand } from './PasteCommand'
import { api, Button, IconButton } from './kit'

type SearchMode='find'|'replace'

function FindArgument({args,go,close,mode,change,apply}:{
  args:string[]; go:(index:number)=>void; close:()=>void; mode:SearchMode; change:(mode:SearchMode)=>void
  apply:(args:string[],index:number)=>void
}) {
  const [query,search] = useState('')
  const [replacement,edit] = useState('')
  const [error,fail] = useState('')
  const [position,choose] = useState(0)
  const panel=useRef<HTMLDivElement>(null)
  const replaceField=useRef<HTMLInputElement>(null)
  const replacing=mode==='replace'
  const matches = useMemo(()=>argumentMatches(args,query,replacing),[args,query,replacing])
  const count=matches.length
  const current=Math.min(position,count-1)
  const index=matches[current]
  const arg=args[index] ?? ''
  const offset=!query ? 0 : replacing ? arg.indexOf(query) : arg.toLowerCase().indexOf(query.toLowerCase())
  const start=Math.max(0,offset-8)
  const step=(by:number)=>{ if (count) { choose((current+by+count)%count); fail('') } }
  const canReplace=!!query && !!count && query!==replacement
  useLayoutEffect(()=>{
    if (replacing) panel.current?.scrollIntoView({block:'nearest'})
  },[replacing,canReplace,error])
  const replace=(all:boolean)=>{
    const result=replaceArguments(args,query,replacement,all ? undefined : index)
    if (result.args) apply(result.args,index)
    else if (result.error) fail(result.error)
  }
  const snippet=(text:string,cut=false)=>(start>0 ? '…' : '')+quotedValue(text.slice(0,128))+(text.length>128 || cut ? '…' : '')
  // Bound the live preview without cutting a match across the snippet boundary.
  const after=()=>{
    let sample=arg.slice(start,offset),at=offset
    for (let n=0;n<128 && at>=0 && sample.length<=128;n++) {
      const tail=at+query.length
      at=arg.indexOf(query,tail)
      sample+=replacement.slice(0,129)+arg.slice(tail,at<0 ? tail+129 : Math.min(at,tail+129))
    }
    return snippet(sample,at>=0)
  }
  return <div className="find-argument" ref={panel} onKeyDown={event=>{
    if (event.nativeEvent.isComposing) return
    if (event.key==='Escape') { event.preventDefault(); close() }
  }}>
    <div className="row">
      <input autoFocus aria-label="Find argument" placeholder="Find text in arguments" spellCheck={false} value={query}
        onChange={e=>{search(e.target.value);choose(0);fail('')}} onKeyDown={event=>{
          if (event.nativeEvent.isComposing) return
          if (event.key==='Enter') {
            event.preventDefault()
            if (replacing) replaceField.current?.focus()
            else if (count) go(index)
          }
          if (event.key==='ArrowUp' || event.key==='ArrowDown') {
            event.preventDefault()
            step(event.key==='ArrowUp' ? -1 : 1)
          }
        }}/>
      <span className="hint" role="status">{count ? (current+1)+' of '+count : 'No matches'}</span>
      <IconButton icon={ArrowUp} label="Previous matching argument" disabled={count<2} onClick={()=>step(-1)}/>
      <IconButton icon={ArrowDown} label="Next matching argument" disabled={count<2} onClick={()=>step(1)}/>
      <IconButton icon={X} label="Close argument search" onClick={close}/>
    </div>
    <div className="row">
      <button type="button" className="link" aria-expanded={replacing} title="Replace text in arguments (Ctrl+H)"
        aria-keyshortcuts="Control+H Meta+H" onClick={()=>{change(replacing ? 'find' : 'replace');choose(0);fail('')}}>
        {replacing ? 'Find only' : 'Replace…'}
      </button>
      {!!count && <button className="link grow" type="button" onClick={()=>go(index)}>
        Go to argument {index+1}<code className="ellipsis">{snippet(arg.slice(start))}</code>
      </button>}
    </div>
    {replacing && <>
      <input ref={replaceField} aria-label="Replace with" autoFocus={!!query} placeholder="Replace with (leave blank to remove text)"
        spellCheck={false} value={replacement} onChange={e=>{edit(e.target.value);fail('')}}/>
      {canReplace && <div className="replacement-preview">After <code>{after()}</code></div>}
      <p className="hint">Case-sensitive. Replaces all matches in each argument.</p>
      {error && <div role="alert" className="form-error">{error}</div>}
      <div className="button-row">
        <Button size="sm" disabled={!canReplace} onClick={()=>replace(false)}>Replace here</Button>
        {count>1 && <Button size="sm" disabled={!canReplace} onClick={()=>replace(true)}>Replace in {count} arguments</Button>}
      </div>
    </>}
  </div>
}

const pageSize = 128
type Target = {index:number;count?:number;selection?:[number,number];afterPaste?:boolean}

// Bound the row controls even when one multiline argument rules out editing as lines.
export function Args({value,set,validator=false}:{value:string[];set:(args:string[])=>void;validator?:boolean}) {
  const multiline = useMemo(()=>value.some(v=>/[\r\n]/.test(v)),[value])
  const [lines,setLines] = useState(()=>value.length>linesAfter && !multiline)
  const bulk = lines && !multiline
  const [finding,find] = useState<SearchMode>()
  const [pasting,paste] = useState(false)
  const [page,turn] = useState(0)
  const [undo,remember] = useState<{before:string[];after:string[];index:number}>()
  const [error,fail] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const findButton = useRef<HTMLButtonElement>(null)
  const previousLength = useRef(value.length)
  const target = useRef<Target>(undefined)
  const pastedField=useRef<HTMLElement>(null)
  const restored = useRef<{start:number; end:number; first:number; last:number} | undefined>(undefined)
  const start = Math.min(page,Math.max(0,Math.ceil(value.length/pageSize)-1))*pageSize
  const full = value.length>=maxArguments
  const invalid = useMemo(()=>value.findIndex(arg=>arg.length>argumentLimit || arg.includes('\0')),[value])
  const text = useMemo(()=>bulk ? value.join('\n') : '',[bulk,value])
  useLayoutEffect(()=>{
    restored.current=undefined
    const focus = target.current
    const added = value.length>previousLength.current
    if (focus || added) {
      const index = focus?.index ?? value.length-1
      if (!bulk && (index<start || index>=start+pageSize)) {
        turn(Math.floor(index/pageSize))
        return
      }
      if (bulk && focus) {
        const text = list.current!.querySelector<HTMLTextAreaElement>('.argument-lines')!
        let offset=0
        for (let i=0;i<index;i++) offset+=value[i].length+1
        if (focus.afterPaste) pastedField.current=text
        else text.focus()
        const last=index+(focus.count??1)-1
        let end=offset
        for (let i=index;i<=last && i<value.length;i++) end+=value[i].length+Number(i!==last)
        // Include a blank last line when moving the same block again.
        if (last>index && last<value.length-1 && !value[last]) end++
        text.setSelectionRange(offset,end)
        // An included newline and a separate trailing empty argument share an end offset.
        if (focus.count) restored.current={start:offset,end,first:index,last}
        text.scrollTop=Math.max(0,index-1)*parseFloat(getComputedStyle(text).lineHeight)
      } else if (!bulk) {
        const row = list.current?.querySelectorAll<HTMLElement>('.arg')[index-start]
        row?.scrollIntoView({block:'nearest'})
        if (focus) {
          const field = row?.querySelector<HTMLElement>('textarea,.value-tools button') ??
            list.current?.querySelector<HTMLButtonElement>('.button-row button')
          if (focus.afterPaste) pastedField.current=field ?? null
          else field?.focus()
          if (field instanceof HTMLTextAreaElement) {
            if (focus.selection) field.setSelectionRange(...focus.selection)
            else if (focus.count) field.setSelectionRange(0,field.value.length)
          }
        }
      }
    }
    previousLength.current=value.length
    target.current=undefined
  },[value,bulk,start,finding])
  // The paste dialog restores its opener on close. Focus the inserted value afterwards.
  useEffect(()=>{
    pastedField.current?.focus()
    pastedField.current=null
  },[pasting,start])

  const update = (next:string[])=>{ fail(''); set(next) }
  const change = (next:string[],index:number,focus:Target)=>{
    remember({before:value,after:next,index})
    target.current=focus
    update(next)
  }
  const arrange = (action:ArgumentAction,first:number,last=first,selection?:[number,number])=>{
    const next=arrangeArguments(value,action,first,last)
    if (next) change(next.args,first,{index:next.index,count:last-first+1,selection})
    else if (action==='duplicate' && !full && value.length) fail('Duplicating this selection would exceed 4,096 arguments.')
  }
  const shortcuts = (e:KeyboardEvent<HTMLDivElement>)=>{
    if (e.nativeEvent.isComposing || e.shiftKey || !(e.target instanceof HTMLElement) || !e.currentTarget.contains(e.target)) return
    const ctrl=(e.ctrlKey || e.metaKey) && !e.altKey
    if (ctrl && ['f','h'].includes(e.key.toLowerCase()) && value.length) {
      e.preventDefault()
      find(e.key.toLowerCase()==='f' ? 'find' : 'replace')
      list.current?.querySelector<HTMLInputElement>('.find-argument input')?.select()
      return
    }
    const alt=e.altKey && !e.ctrlKey && !e.metaKey
    const action = ctrl && e.key.toLowerCase()==='d' ? 'duplicate' :
      alt && e.key==='ArrowUp' ? 'up' : alt && e.key==='ArrowDown' ? 'down' : undefined
    if (!action) {
      if (ctrl && e.key.toLowerCase()==='a') restored.current=undefined
      return
    }
    const row=e.target.closest<HTMLElement>('.arg')
    if (row) {
      e.preventDefault()
      const index=Number(row.dataset.index)
      arrange(action,index,index,action!=='duplicate' && e.target instanceof HTMLTextAreaElement ?
        [e.target.selectionStart,e.target.selectionEnd] : undefined)
    } else if (e.target instanceof HTMLTextAreaElement && e.target.classList.contains('argument-lines')) {
      e.preventDefault()
      const {selectionStart,selectionEnd}=e.target
      const block=restored.current
      if (block && block.start===selectionStart && block.end===selectionEnd) arrange(action,block.first,block.last)
      else arrange(action,...selectedLines(e.target.value,selectionStart,selectionEnd))
    }
  }
  const file = async (index:number)=>{
    fail('')
    try {
      const path = await api.pick('file')
      if (path && path!==value[index]) change(value.toSpliced(index,1,path),index,{index})
    } catch { fail('Could not choose a file. Try again or enter its path.') }
  }
  return <div className="collection args" ref={list} onKeyDown={shortcuts}>
    <div className="args-heading argument-title"><span>Arguments{value.length ? ' · '+value.length : ''}</span>
      {undo?.after===value && <button type="button" className="link" aria-label="Undo argument edit" onClick={()=>{
        target.current={index:Math.max(0,Math.min(undo.index,undo.before.length-1))}
        remember(undefined)
        update(undo.before)
      }}>Undo</button>}
      <button type="button" className="link" title="Paste arguments" aria-label="Paste arguments" aria-haspopup="dialog" onClick={()=>paste(true)}>Paste</button>
      {!!value.length && <button type="button" className="link" ref={findButton} aria-label="Find arguments" title="Find (Ctrl+F) or replace (Ctrl+H)"
        aria-expanded={!!finding} onClick={()=>find(finding ? undefined : 'find')}>Find</button>}
      {!multiline && <button type="button" className="link" onClick={()=>setLines(!bulk)}>{bulk ? 'Edit rows' : 'Edit as lines'}</button>}
    </div>
    {pasting && <PasteCommand args={value} close={()=>paste(false)} apply={(args,index)=>{
      paste(false)
      if (args.length===value.length && args.every((item,i)=>item===value[i])) return
      if (args.length>linesAfter) setLines(true)
      find(undefined)
      change(args,index,{index,count:1,afterPaste:true})
    }}/>}
    {finding && <FindArgument args={value} mode={finding} change={find} close={()=>{find(undefined);findButton.current?.focus()}}
      go={index=>{target.current={index,count:1};find(undefined)}}
      apply={(args,index)=>{find(undefined);change(args,index,{index,count:1})}}/>}
    {!bulk && value.length>pageSize && <div className="argument-pages">
      <IconButton icon={ChevronLeft} label="Previous arguments" disabled={!start} onClick={()=>turn(start/pageSize-1)}/>
      <span>{start+1}–{Math.min(start+pageSize,value.length)} of {value.length}</span>
      <IconButton icon={ChevronRight} label="Next arguments" disabled={start+pageSize>=value.length} onClick={()=>turn(start/pageSize+1)}/>
    </div>}
    {bulk ? <textarea className="mono argument-lines" aria-label="Arguments, one per line" spellCheck={false} rows={5}
      onPointerDown={()=>{restored.current=undefined}}
      onSelect={e=>{
        const block=restored.current
        if (block && (block.start!==e.currentTarget.selectionStart || block.end!==e.currentTarget.selectionEnd)) restored.current=undefined
      }}
      placeholder={value.length===1 ? 'One empty argument. Choose Edit rows to remove it.' : 'One argument per line. Spaces are preserved.'}
      value={text} onChange={e=>update(e.target.value ? e.target.value.split('\n') : [])}/> :
      value.slice(start,start+pageSize).map((arg,n)=>{
        const i=start+n
        return <div className="arg" key={i} data-index={i}>
          <div className="arg-index">{i+1}</div>
          <ValueField label={'Argument '+(i+1)} source={validator?'validator':'command'} rows={Math.min(5,arg.split('\n',5).length)}
            value={arg} placeholder="Type a value or insert a variable" set={next=>update(value.with(i,next))}/>
          <IconButton size={15} icon={FolderOpen} label={'Choose file for argument '+(i+1)} onClick={()=>file(i)}/>
          <IconButton size={14} icon={Copy} label={'Duplicate argument '+(i+1)} aria-keyshortcuts="Control+D Meta+D" disabled={full} onClick={()=>arrange('duplicate',i)}/>
          <IconButton size={14} icon={ArrowUp} label={'Move argument '+(i+1)+' up'} aria-keyshortcuts="Alt+ArrowUp" disabled={i===0} onClick={()=>arrange('up',i)}/>
          <IconButton size={14} icon={ArrowDown} label={'Move argument '+(i+1)+' down'} aria-keyshortcuts="Alt+ArrowDown" disabled={i===value.length-1} onClick={()=>arrange('down',i)}/>
          <IconButton size={15} icon={X} label={'Remove argument '+(i+1)} onClick={()=>arrange('remove',i)}/>
        </div>
      })}
    {!bulk && !full && <div className="button-row">
      <Button icon={Plus} size="sm" onClick={()=>{target.current={index:value.length};update([...value,''])}}>Add argument</Button>
      <Button icon={FolderOpen} look="quiet" size="sm" onClick={()=>file(value.length)}>Add file path</Button>
      <AddVariable validator={validator} insert={token=>update([...value,token])}/>
    </div>}
    {error && <div className="form-error" role="alert">{error}</div>}
    {full && <div className={value.length>maxArguments?'form-error':'hint'}>Use at most 4,096 arguments. Remove some to add more.</div>}
    {invalid>=0 && <div className="form-error" role="alert">Argument {invalid+1} must be at most 1,048,576 characters and contain no null bytes.</div>}
    <div className="hint">{bulk ? <>One argument per line. <code>{'{{iteration}}'}</code> inserts the iteration number. Empty lines are empty arguments.</>
      : <>One value per row. {value.some(v=>v.includes('{{'))
        ? 'Select a blue label to inspect or change it.' : 'Spaces stay together without extra quotes.'}</>}
      {!!value.length && ' Ctrl+D duplicates. Alt+↑ or ↓ moves.'}</div>
  </div>
}
