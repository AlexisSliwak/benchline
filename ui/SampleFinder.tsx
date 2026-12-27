import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import type { Sample } from '../shared/model'
import { sampleFields, sampleSearch, type SampleHit, type SampleScope } from '../shared/sampleSearch'
import { IconButton, Select } from './kit'

function Excerpt({ hit, length }: { hit:SampleHit; length:number }) {
  const {field,text,at} = hit
  const end = at + length, start = Math.max(0,at - 32)
  return <div className="sample-hit">
    <span>{sampleFields[field]}</span>
    <code dir="ltr">{start > 0 && '…'}{text.slice(start,at)}<mark>{text.slice(at,end)}</mark>
      {text.slice(end,end+32)}{end+32 < text.length && '…'}</code>
  </div>
}

export function useSampleFinder(samples:Sample[], chosen:Sample, choose:(s:Sample) => void, previews:boolean, file:boolean) {
  const [query, setQuery] = useState<string>()
  const [scope, setScope] = useState<SampleScope>('all')
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const find = useMemo(() => query && sampleSearch(query,scope,previews,file), [query,scope,previews,file])
  const entries = useMemo(() => find ? samples.filter(find) : samples, [samples,find])
  const index = Math.max(0,entries.indexOf(chosen))
  const sample = entries[index]
  const hit = find && sample ? find(sample) : undefined
  const fields:SampleScope[] = ['all']
  if (previews) {
    fields.push('errors','stdout','stderr')
    if (file) fields.push('file')
  }
  fields.push('exit','iteration')
  const open = query !== undefined
  const clear = useCallback(() => setQuery(value => value ? '' : value), [])
  function reset() {
    if (query && sample) choose(sample)
    clear()
    input.current?.focus()
  }
  function close() {
    if (query && sample) choose(sample)
    setQuery(undefined)
    setScope('all')
    trigger.current?.focus()
  }
  useEffect(() => {
    const modal = trigger.current?.closest<HTMLElement>('[role=dialog]')
    function focus(e:KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.shiftKey || e.altKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return
      e.preventDefault()
      if (input.current) {
        input.current.focus()
        input.current.select()
        input.current.scrollIntoView({block:'nearest'})
      } else setQuery('')
    }
    modal?.addEventListener('keydown',focus)
    return () => modal?.removeEventListener('keydown',focus)
  }, [])
  const button = <button ref={trigger} type="button" className="icon-button" aria-expanded={open} aria-label="Find samples"
    title="Find samples (Ctrl F)" aria-keyshortcuts="Control+F Meta+F" onClick={() => open ? close() : setQuery('')}>
    <Search size={16}/>
  </button>
  const exact = scope === 'exit' || scope === 'iteration'
  const hint = exact ? 'Exact number' : scope === 'errors' ? 'Error messages' :
    previews ? 'Up to 4 KiB per preview' : 'Previews disabled'
  const panel = open && <div className="sample-find" role="search" aria-label="Sample search">
    <div className="row">
      <div className="search-field"><Search size={15}/>
        <input autoFocus ref={input} aria-label="Find in samples" placeholder={exact ? 'Exact number…' : 'Find text…'}
          autoComplete="off" spellCheck={false} maxLength={8192} value={query} onChange={e => e.target.value ? setQuery(e.target.value) : reset()}
          title="Enter for the next match, Shift Enter for the previous match"
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) { e.stopPropagation(); return }
            if (e.key === 'Escape') {
              e.preventDefault()
              if (query) reset()
              else close()
            } else if (e.key === 'Enter' && query && !e.altKey && !e.ctrlKey && !e.metaKey && entries.length) {
              e.preventDefault()
              choose(entries[(index + (e.shiftKey ? -1 : 1) + entries.length) % entries.length])
            }
          }}/>
        {query && <IconButton label="Clear sample search" icon={X} size={15} onClick={reset}/>}
      </div>
      <Select<string> label="Sample search field" value={scope} set={key => setScope(fields.find(f => f === key) ?? 'all')}
        options={Object.fromEntries(fields.map(f => [f,f === 'all' ? previews ? 'Previews & errors' : 'Errors' : sampleFields[f]]))}/>
      <span role="status">{query ? sample ? (index+1) + ' of ' + entries.length : 'No matches' : hint}</span>
      <IconButton label="Close sample search" icon={X} onClick={close}/>
    </div>
    {hit && <Excerpt hit={hit} length={exact ? hit.text.length : query.length}/>}
  </div>
  return { entries, index, sample, button, panel, clear }
}
