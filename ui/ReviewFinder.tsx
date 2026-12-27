import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ChevronDown, ChevronUp, CornerDownRight, Search } from 'lucide-react'
import { IconButton, Select } from './kit'

const scopes = {
  all: 'All commands', validator: 'Custom validators', changing: 'Changing executables',
  clipped: 'Shortened commands', overrides: 'Environment overrides', file: 'File results'
}
type Scope = keyof typeof scopes
export type ReviewTarget = {
  anchor: RefObject<HTMLElement | null>
  text: string
} & Record<Exclude<Scope,'all'>,boolean>

// Finding a command never hides the other commands, changes the plan, or opens sensitive details.
export function ReviewFinder({ targets }: { targets: ReviewTarget[] }) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const [index, setIndex] = useState(-1)
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term && scope === 'all') return targets
    return targets.filter(t => (scope === 'all' || t[scope]) && (!term || t.text.toLowerCase().includes(term)))
  }, [targets,query,scope])
  const current = matches[index]
  useLayoutEffect(() => {
    const command = current?.anchor.current
    const card = command?.closest('article')
    if (!card || !command) return
    card.setAttribute('aria-current','true')
    command.scrollIntoView({block:'nearest'})
    return () => card.removeAttribute('aria-current')
  }, [current])
  useEffect(() => {
    function find(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.shiftKey || e.altKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return
      e.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    // Run once intercepts workspace shortcuts at the window while its review is open.
    window.addEventListener('keydown', find, true)
    return () => window.removeEventListener('keydown', find, true)
  }, [])
  function search(text: string, among: Scope) {
    setQuery(text)
    setScope(among)
    setIndex(text.trim() || among !== 'all' ? 0 : -1)
  }
  function move(by: number) {
    if (!matches.length) return
    const start = index < 0 && by < 0 ? 0 : index
    const next = (start + by + matches.length) % matches.length
    if (next === index) current.anchor.current?.scrollIntoView({block:'nearest'})
    setIndex(next)
  }
  return <div className="review-finder" role="search" aria-label="Selected commands and validators">
    <div className="review-query">
      <Search size={15} aria-hidden/>
      <input type="search" ref={input} aria-label="Find a command" aria-keyshortcuts="Control+F Meta+F"
        placeholder="Find a name or command" autoComplete="off" spellCheck={false} value={query}
        title="Find in selected command and validator previews. Enter for next, Shift+Enter for previous."
        onChange={e => search(e.target.value,scope)} onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && query) {
            e.preventDefault()
            search('',scope)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (!e.ctrlKey && !e.metaKey && !e.altKey) move(e.shiftKey ? -1 : 1)
          }
        }}/>
    </div>
    <Select label="Find among" value={scope} options={scopes} set={next => search(query,next)}/>
    <span aria-live="polite">{!matches.length ? 'No matches' : index < 0 ? matches.length + ' total' : (index+1) + ' of ' + matches.length}</span>
    <IconButton label="Previous matching command" icon={ChevronUp} disabled={!matches.length} onClick={() => move(-1)}/>
    <IconButton label="Next matching command" icon={ChevronDown} disabled={!matches.length} onClick={() => move(1)}/>
    <IconButton label="Focus command preview" icon={CornerDownRight} disabled={!current} onClick={() => current.anchor.current?.focus()}/>
  </div>
}
