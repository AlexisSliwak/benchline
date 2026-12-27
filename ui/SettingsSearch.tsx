import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { Activity, ChevronDown, ChevronRight, Database, Gauge, Keyboard, Monitor, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react'
import type { Options, Preferences } from '../shared/model'
import { displayShortcut, shortcutIds, shortcutNames, type Action, type Shortcuts } from '../shared/preferences'
import { channels } from '../shared/services'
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

export function optionValue(options:Options,key:keyof Options) {
  if (key==='order') return {rotate:'Round robin',random:'Shuffle',grouped:'Group by process'}[options.order]
  if (key==='keep') return {none:'Never',errors:'On failure',all:'Every execution'}[options.keep]
  if (!Number.isFinite(options[key])) return 'Not set'
  if (key==='delayMs' || key==='timeoutMs') return options[key]+' ms'
  return String(options[key])
}

export function matchesWords(query:string, text:string) {
  const lower=text.toLowerCase()
  return query.trim().toLowerCase().split(/\s+/).every(word=>lower.includes(word))
}

// Normalize modifier order so both Shift+Ctrl+Z and ⇧⌘Z find the recorded binding.
function combination(text:string) {
  const parts=text.toLowerCase().replaceAll('⌘',' mod ').replaceAll('⌥',' alt ').replaceAll('⇧',' shift ')
    .replace(/\b(ctrl|control|cmd|command)\b/g,'mod').replace(/\boption\b/g,'alt')
    .replace(/\breturn\b/g,'enter').trim().split(/[\s+]+/).filter(Boolean)
  const modifiers=['mod','alt','shift']
  return [...modifiers.filter(key=>parts.includes(key)),...parts.filter(key=>!modifiers.includes(key))].join(' ')
}
export function matchesBinding(query:string, name:string, binding:string) {
  const keys=combination(query)
  const normalized=combination(binding)
  if (/^(mod|alt|shift)( |$)/.test(keys)) return (' '+normalized+' ').includes(' '+keys+' ')
  return (!!keys && normalized.split(' ').includes(keys)) || matchesWords(query,'Keyboard shortcuts '+name)
}
export function matchesShortcut(query:string, action:Action, shortcuts:Shortcuts) {
  return matchesBinding(query,shortcutNames[action],shortcuts[action])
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

type Setting = {
  tab:SettingsTab; name:string; keywords?:string; target?:string; shortcut?:Action
  option?:keyof Options; preference?:Exclude<keyof Preferences,'shortcuts'|'defaults'|'updateChoice'>
}

function displayedValue({option,shortcut,preference}:Setting,prefs:Preferences,mac:boolean) {
  if (option) return optionValue(prefs.defaults,option)
  if (shortcut) return displayShortcut(prefs.shortcuts[shortcut],mac)
  if (preference==='theme') return {dark:'Dark',light:'Light',system:'Match system'}[prefs.theme]
  if (preference==='channel') return channels[prefs.channel]
  if (preference==='autoCheck' && !prefs.updateChoice) return 'Not decided'
  if (preference) return prefs[preference]?'On':'Off'
}

function defaultSetting(option:keyof Options,keywords:string):Setting {
  return {tab:'defaults',name:optionNames[option],option,keywords}
}

// Search descriptions only. Opening a result moves focus, never activates a control.
const settings:Setting[]=[
  {tab:'general',name:'Appearance',preference:'theme',keywords:'preview theme color light dark match system'},
  {tab:'general',name:'Compact layout',preference:'compact',keywords:'preview spacing density tables'},
  {tab:'general',name:'Live system usage',preference:'showSystem',keywords:'sidebar cpu memory meters'},
  {tab:'general',name:'Completed runs',preference:'notifyComplete',keywords:'notifications message finish stop'},
  {tab:'general',name:'Runs with errors',preference:'notifyErrors',keywords:'notifications failure summary'},
  {tab:'defaults',name:'Task overrides',keywords:'inherit pinned affected changes will change follows defaults over run limit executions privacy',target:'.defaults-review summary'},
  defaultSetting('iterations','repetitions samples'),
  defaultSetting('warmups','warm up unmeasured'),
  defaultSetting('timeoutMs','limit milliseconds'),
  defaultSetting('delayMs','pause wait milliseconds'),
  defaultSetting('order','shuffle random round robin rotate group process'),
  defaultSetting('units','throughput'),
  defaultSetting('keep','retention files disk failure only privacy'),
  {tab:'defaults',name:'Save output previews',preference:'savePreviews',keywords:'history snippets privacy'},
  ...shortcutIds.map(shortcut=>({tab:'keys' as const,name:shortcutNames[shortcut],shortcut,target:'#key-'+shortcut})),
  {tab:'keys',name:'Restore default shortcuts',keywords:'keyboard reset all',target:'[data-reset-keys]'},
  {tab:'updates',name:'Release channel',preference:'channel',keywords:'stable nightly switch'},
  {tab:'updates',name:'What’s New',keywords:"version release notes changelog what's new whats new",target:'.release-notes summary'},
  {tab:'updates',name:'Check for updates',keywords:'manual download install restart github releases',target:'.release-card'},
  {tab:'updates',name:'Automatic update checks',preference:'autoCheck',keywords:'background launch permission privacy'},
  {tab:'updates',name:'Automatic downloads',preference:'autoDownload',keywords:'background permission privacy'},
  {tab:'updates',name:'Update notifications',preference:'notifyUpdates',keywords:'title bar'},
  {tab:'data',name:'Back up workspace',keywords:'backup export history files'},
  {tab:'data',name:'Restore workspace',keywords:'backup recover replace'},
  {tab:'data',name:'Import run report',keywords:'json history'},
  {tab:'data',name:'Open local data folder',keywords:'path directory workspace files'},
  {tab:'logs',name:'Filter local events',keywords:'logs errors problems details search'},
  {tab:'logs',name:'Event type',keywords:'logs category filter count'},
  {tab:'logs',name:'Problems only',keywords:'warnings failures recovery errors'},
  {tab:'logs',name:'Show context',keywords:'nearby events before after'},
  {tab:'logs',name:'Copy shown',keywords:'clipboard events log filtered'},
  {tab:'logs',name:'Export log',keywords:'save events file',target:'[data-log-export]'},
  {tab:'system',name:'Copy system details',keywords:'clipboard support diagnostics'},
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

export function useSettingsSearch(saved:Preferences,draft:Preferences,mac:boolean,working:boolean,navigate:(page:SettingsTab)=>void) {
  const [query,search]=useState('')
  const [index,select]=useState(0)
  const [reviewing,review]=useState(false)
  const panel=useRef<HTMLDivElement>(null)
  const pending=useRef<Setting | null>(null)
  const list=useRef<HTMLDivElement>(null)
  const id=useId()
  const change=(text:string)=>{search(text);select(0)}
  const clear=()=>{change('');review(false)}
  const text=query.trim().toLowerCase()
  const active=reviewing || !!text
  const results=active ? settings.filter(item=>{
    if (reviewing && displayedValue(item,saved,mac)===displayedValue(item,draft,mac)) return false
    return item.shortcut ? matchesShortcut(text,item.shortcut,draft.shortcuts) :
      matchesWords(text,[panels.find(p=>p[0]===item.tab)?.[1],item.name,item.keywords].join(' '))
  })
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
  })
  useLayoutEffect(()=>{list.current?.children[index]?.scrollIntoView({block:'nearest'})},[query,index,reviewing])
  const edits=(count:number)=><span className="settings-edits" role="status">{!!count &&
    <button aria-pressed={reviewing} aria-label="Review unsaved changes" aria-description={label(count,'unsaved section')}
      title="Review unsaved changes" disabled={working}
      onClick={()=>{
        change('')
        review(!reviewing)
        document.getElementById(id+'-field')?.focus()
      }}>{label(count,'unsaved section')}<ChevronDown size={14} aria-hidden/></button>}</span>
  const field=<FilterField label="Search settings" id={id+'-field'} clearLabel="Clear settings search" query={query} change={change}
    autoFocus disabled={working} placeholder={reviewing?'Filter unsaved changes':'Search settings'}
    role="combobox" aria-autocomplete="list" aria-expanded={active} aria-controls={active?id:undefined}
    aria-activedescendant={results[index]?id+'-'+index:undefined} onKeyDown={e=>{
      if (e.key==='Escape' && reviewing) {e.preventDefault();clear();return}
      if (!results.length) return
      if (e.key==='ArrowDown'||e.key==='ArrowUp') {
        e.preventDefault()
        select(Math.min(results.length-1,Math.max(0,index+(e.key==='ArrowDown'?1:-1))))
      } else if (e.key==='Enter') {e.preventDefault();choose(results[index])}
    }}/>
  const matches=active ? <div className="settings-matches">
    <div className="hint" role="status">{results.length?
      label(results.length,reviewing?'unsaved change':'result')+' · Use ↑ ↓ to choose and Enter to focus.' :
      reviewing?'No matching changes. Clear your filter to see all edits.':'No matching settings. Try a setting name or a shortcut.'}</div>
    <div role="listbox" id={id} aria-label={reviewing?'Unsaved settings':'Matching settings'} ref={list}>
      {results.map((entry,i)=><button key={entry.name} role="option" type="button" tabIndex={-1} disabled={working}
        aria-selected={index===i} id={id+'-'+i} onClick={()=>choose(entry)}>
        <span>{entry.name}{reviewing && <span className="settings-difference">
          {displayedValue(entry,saved,mac)} → {displayedValue(entry,draft,mac)}
        </span>}</span>
        {!reviewing && entry.shortcut && <kbd>{displayShortcut(draft.shortcuts[entry.shortcut],mac)}</kbd>}
        <small>{panels.find(p=>p[0]===entry.tab)?.[1]}</small><ChevronRight size={15} aria-hidden/>
      </button>)}
    </div>
  </div> : null
  return {field,matches,clear,panel,edits,choose}
}
