import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { Activity, ChevronRight, Database, Gauge, Keyboard, Monitor, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react'
import type { Options } from '../shared/model'
import { displayShortcut, shortcutIds, shortcutNames, type Action, type Shortcuts } from '../shared/preferences'
import { IconButton, label } from './kit'

export const panels = [
  ['general','General',SlidersHorizontal], ['defaults','Task defaults',Gauge],
  ['keys','Shortcuts',Keyboard], ['updates','Updates',RefreshCw], ['data','Data & backups',Database],
  ['logs','Diagnostics',Activity], ['system','System',Monitor]
] as const
export type SettingsTab = typeof panels[number][0]

export const optionNames: Record<keyof Options,string> = {
  iterations:'Iterations', warmups:'Warmups', timeoutMs:'Timeout per execution', delayMs:'Delay between executions',
  order:'Execution order', units:'Work units per execution', keep:'Retain full output'
}

export function matchesWords(query:string, text:string) {
  const lower=text.toLowerCase()
  return query.trim().toLowerCase().split(/\s+/).every(word=>lower.includes(word))
}

// A key like the K in Ctrl+K should match the binding, not any action containing K.
function combination(text:string) {
  return text.toLowerCase().replaceAll('⌘','mod ').replace(/\b(ctrl|control|cmd|command)\b/g,'mod')
    .replace(/\boption\b/g,'alt').replace(/[\s+]+/g,' ').trim()
}
export function matchesShortcut(query:string, action:Action, shortcuts:Shortcuts) {
  const keys=combination(query)
  if (/^(mod|alt|shift)( |$)/.test(keys)) return (' '+combination(shortcuts[action])+' ').includes(' '+keys+' ')
  return matchesWords(query,'Keyboard shortcuts '+shortcutNames[action])
}

type FilterProps = InputHTMLAttributes<HTMLInputElement> & {
  label:string; clearLabel:string; query:string; change:(text:string)=>void
}
export function FilterField({label,clearLabel,query,change,...props}:FilterProps) {
  const input=useRef<HTMLInputElement>(null)
  const clear=()=>{change('');input.current?.focus()}
  useEffect(()=>{
    const field=input.current
    const modal=field?.closest<HTMLElement>('[role=dialog]')
    if (!props.autoFocus || !modal || !field) return
    function find(event:KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase()!=='f' ||
          event.isComposing || event.defaultPrevented || (event.target instanceof Element && event.target.closest('.key-list input'))) return
      event.preventDefault()
      field?.focus()
      field?.select()
    }
    modal.addEventListener('keydown',find)
    return ()=>modal.removeEventListener('keydown',find)
  },[props.autoFocus])
  return <div className="search-field settings-filter">
    <Search size={16} aria-hidden/>
    <input ref={input} aria-label={label} placeholder={label} value={query} autoComplete="off" spellCheck={false} aria-keyshortcuts={props.autoFocus?'Control+F Meta+F':undefined}
      onChange={e=>change(e.target.value)} {...props} onKeyDown={e=>{
        if (e.nativeEvent.isComposing) {
          if (e.key==='Escape') e.stopPropagation()
          return
        }
        if (e.key==='Escape' && query) {e.preventDefault();clear()}
        else props.onKeyDown?.(e)
      }}/>
    {query && <IconButton icon={X} label={clearLabel} size={15} disabled={props.disabled} onClick={clear}/>}
  </div>
}

type Setting = {tab:SettingsTab; name:string; keywords?:string; target?:string; shortcut?:Action}
// Search descriptions only. Opening a result moves focus, never activates a control.
const settings:Setting[]=[
  {tab:'general',name:'Appearance',keywords:'preview theme color light dark match system'},
  {tab:'general',name:'Compact layout',keywords:'preview spacing density tables'},
  {tab:'general',name:'Live system usage',keywords:'sidebar cpu memory meters'},
  {tab:'general',name:'Completed runs',keywords:'notifications message finish stop'},
  {tab:'general',name:'Runs with errors',keywords:'notifications failure summary'},
  {tab:'defaults',name:'Task overrides',keywords:'inherit pinned affected changes will change follows defaults',target:'.defaults-review summary'},
  {tab:'defaults',name:optionNames.iterations,keywords:'repetitions samples'},
  {tab:'defaults',name:optionNames.warmups,keywords:'warm up unmeasured'},
  {tab:'defaults',name:optionNames.timeoutMs,keywords:'limit milliseconds'},
  {tab:'defaults',name:optionNames.delayMs,keywords:'pause wait milliseconds'},
  {tab:'defaults',name:optionNames.order,keywords:'shuffle random round robin rotate group process'},
  {tab:'defaults',name:optionNames.units,keywords:'throughput'},
  {tab:'defaults',name:optionNames.keep,keywords:'retention files disk failure only'},
  {tab:'defaults',name:'Save output previews',keywords:'history snippets'},
  ...shortcutIds.map(shortcut=>({tab:'keys' as const,name:shortcutNames[shortcut],shortcut,target:'#key-'+shortcut})),
  {tab:'updates',name:'Release channel',keywords:'stable nightly switch'},
  {tab:'updates',name:'What’s New',keywords:"version release notes changelog what's new whats new",target:'.release-notes summary'},
  {tab:'updates',name:'Check for updates',keywords:'manual download install restart github releases',target:'.release-card'},
  {tab:'updates',name:'Automatic update checks',keywords:'background launch permission'},
  {tab:'updates',name:'Automatic downloads',keywords:'background permission'},
  {tab:'updates',name:'Update notifications',keywords:'title bar'},
  {tab:'data',name:'Back up workspace',keywords:'backup export history files'},
  {tab:'data',name:'Restore workspace',keywords:'backup recover replace'},
  {tab:'data',name:'Import run report',keywords:'json history'},
  {tab:'data',name:'Open local data folder',keywords:'path directory workspace files'},
  {tab:'logs',name:'Filter local events',keywords:'logs errors problems details search'},
  {tab:'logs',name:'Problems only',keywords:'warnings failures recovery errors'},
  {tab:'logs',name:'Show context',keywords:'nearby events before after'},
  {tab:'logs',name:'Copy shown',keywords:'clipboard events log filtered'},
  {tab:'logs',name:'Export log',keywords:'save events file',target:'[data-log-export]'},
  {tab:'system',name:'System information',keywords:'platform architecture processor cpu cores memory ram native metrics version privacy analytics',target:'.about'}
]

function focusSetting(panel:HTMLElement, {name,target}:Setting) {
  const control=panel.querySelector<HTMLElement>(target ?? '[aria-label="'+name+'"]')
    ?? [...panel.querySelectorAll('button')].find(button=>button.textContent===name)
    ?? panel.querySelector('h2') ?? panel
  const row=control.closest<HTMLElement>('.field,.switch-row,.key-list>div') ?? control
  const focus=control.matches(':disabled') ? control.closest<HTMLElement>('.field,.switch-row,.row,.data-commands') ?? panel : control
  if (!focus.matches('button,input,select,summary,[tabindex]')) focus.tabIndex=-1
  focus.focus({preventScroll:true})
  row.scrollIntoView({block:'center'})
}

export function useSettingsSearch(shortcuts:Shortcuts,mac:boolean,working:boolean,navigate:(page:SettingsTab)=>void) {
  const [query,search]=useState('')
  const [index,select]=useState(0)
  const panel=useRef<HTMLDivElement>(null)
  const pending=useRef<Setting | null>(null)
  const list=useRef<HTMLDivElement>(null)
  const id=useId()
  const change=(text:string)=>{search(text);select(0)}
  const clear=()=>change('')
  const text=query.trim().toLowerCase()
  const results=text ? settings.filter(item=>item.shortcut ? matchesShortcut(text,item.shortcut,shortcuts) :
    matchesWords(text,[panels.find(p=>p[0]===item.tab)?.[1],item.name,item.keywords].join(' ')))
    .sort((a,b)=>Number(b.name.toLowerCase().startsWith(text))-Number(a.name.toLowerCase().startsWith(text))) : []
  function choose(setting:Setting) {
    pending.current=setting
    clear()
    navigate(setting.tab)
  }
  useLayoutEffect(()=>{
    if (pending.current && panel.current) {
      focusSetting(panel.current,pending.current)
      pending.current=null
    }
    list.current?.children[index]?.scrollIntoView({block:'nearest'})
  },[query,index])
  const field=<FilterField label="Search settings" clearLabel="Clear settings search" query={query} change={change} autoFocus disabled={working}
    role="combobox" aria-autocomplete="list" aria-expanded={!!text} aria-controls={text?id:undefined}
    aria-activedescendant={results[index]?id+'-'+index:undefined} onKeyDown={e=>{
      if (!results.length) return
      if (e.key==='ArrowDown'||e.key==='ArrowUp') {
        e.preventDefault()
        select(Math.min(results.length-1,Math.max(0,index+(e.key==='ArrowDown'?1:-1))))
      } else if (e.key==='Enter') {e.preventDefault();choose(results[index])}
    }}/>
  const matches=text ? <div className="settings-matches">
    <div className="hint" role="status">{results.length?label(results.length,'result')+' · Use ↑ ↓ to choose and Enter to focus.':'No matching settings. Try a setting name or a shortcut.'}</div>
    <div role="listbox" id={id} aria-label="Matching settings" ref={list}>
      {results.map((entry,i)=><button key={entry.name} role="option" type="button" tabIndex={-1} disabled={working}
        aria-selected={index===i} id={id+'-'+i} onClick={()=>choose(entry)}>
        <span>{entry.name}</span>{entry.shortcut && <kbd>{displayShortcut(shortcuts[entry.shortcut],mac)}</kbd>}
        <small>{panels.find(p=>p[0]===entry.tab)?.[1]}</small><ChevronRight size={15} aria-hidden/>
      </button>)}
    </div>
  </div> : null
  return {field,matches,clear,panel}
}
