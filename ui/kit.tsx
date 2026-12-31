import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEventHandler, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownUp, Braces, Check, ChevronDown, CircleAlert, CircleCheck, Cpu, Database, File, FileArchive, FileImage, FileSearch, Hash, Terminal, X, type LucideIcon } from 'lucide-react'
import type { Bridge, Run, RunInfo, TaskIcon } from '../shared/model'

declare global { interface Window { benchline: Bridge } }
export const api = window.benchline
export const taskIcons: Record<TaskIcon, LucideIcon> = { sort: ArrowDownUp, code: Braces, archive: FileArchive, search: FileSearch, terminal: Terminal, database: Database, image: FileImage, hash: Hash, file: File, cpu: Cpu }
export function Logo() {
  return <svg className="brand-mark" width="29" height="29" viewBox="0 0 32 32" aria-hidden>
    <path d="M1 26 6.2 12h6.3L7.3 26zm9.3 0L18 5h6.3l-7.7 21zm9.3 0 5.1-14h6.4L26 26z" fill="currentColor"/>
  </svg>
}
const dates: Intl.DateTimeFormat[] = []
export function dateTime(ms: number, seconds = false) {
  const format = dates[Number(seconds)] ??= new Intl.DateTimeFormat(undefined, {
    month:'short', day:'numeric', hour:'numeric', minute:'2-digit', second:seconds ? '2-digit' : undefined
  })
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? date.toString() : format.format(date)
}
export function elapsed(ms: number) {
  if (ms < 1000) return Math.round(ms) + ' ms'
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' s'
  const seconds = Math.round(ms / 1000)
  return Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
}
const numbers: Intl.NumberFormat[] = []
export function fmt(n: number | undefined | null, places = 2) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  if (n && Math.abs(n) < .01 && places >= 2) return n.toPrecision(2)
  if (Math.abs(n) > 1e8) return n.toExponential(2)
  numbers[places] ??= new Intl.NumberFormat('en-US', { maximumFractionDigits: places, minimumFractionDigits: places })
  return numbers[places].format(n)
}
export function amount(n: number) {
  if (n < 1024) return n + ' B'
  if (n < 1048576) return fmt(n / 1024, 1) + ' KiB'
  if (n < 1073741824) return fmt(n / 1048576, 1) + ' MiB'
  return fmt(n / 1073741824, 1) + ' GiB'
}
export function label(count: number, one: string, many = one + 's') {
  return count + ' ' + (count === 1 ? one : many)
}
export const lineColor = (color: string) => ({ '--line': color }) as CSSProperties
export const Dot = ({ color }: { color: string }) => <span aria-hidden className="dot" style={lineColor(color)} />

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon; look?: 'primary' | 'outline' | 'quiet' | 'danger' | 'text'; size?: 'sm' | 'md' | 'lg' }
export function Button({ look = 'outline', size = 'md', icon: Icon, className = '', children, ...props }: ButtonProps) {
  return <button type="button" className={`button ${look} ${size} ${className}`} {...props}>
    {Icon && <Icon size={size === 'sm' ? 15 : 17} aria-hidden />}{children}
  </button>
}
export function IconButton({ icon: Icon, label, size = 17, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {icon: LucideIcon; label: string; size?: number}) {
  return <button type="button" title={label} aria-label={label} className={`icon-button ${className}`} {...props}><Icon size={size} aria-hidden /></button>
}
export function Checkbox({ value, mixed, onChange, label, disabled }: { value: boolean; mixed?: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="checkbox" disabled={disabled} aria-checked={mixed ? 'mixed' : value} aria-label={label}
    className={`check ${mixed || value ? 'checked' : ''}`} onClick={event => { event.stopPropagation(); onChange(!value) }}>
    {mixed ? <span /> : value ? <Check size={12} strokeWidth={3.2}/> : null}
  </button>
}
export function Toggle({ value, onChange, label, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" disabled={disabled} aria-checked={value} aria-label={label} className={`toggle ${value ? 'on' : ''}`} onClick={() => onChange(!value)}><span/></button>
}
export function Field({ title, hint, children, className = '' }: {title: ReactNode; hint?: ReactNode; children: ReactNode; className?: string}) {
  return <div className={`field ${className}`}><div className="field-title">{title}</div>{children}{hint && <div className="hint">{hint}</div>}</div>
}
// Textareas normalize newlines to LF. Keep the configured bytes on edits.
export function lineMode(value: string) {
  if (!value.includes('\r')) return 'lf'
  if (/\r(?!\n)/.test(value)) return 'mixed'
  return /(^|[^\r])\n/.test(value) ? 'mixed' : 'crlf'
}
export function enteredText(previous: string, next: string) {
  return lineMode(previous) === 'crlf' ? next.replaceAll('\n','\r\n') : next
}
export function Select<T extends string>({ label, value, set, options, disabled }: {
  label: string; value: T; set: (v: T) => void; options: Record<T, string>; disabled?: boolean
}) {
  return <div className="select"><select aria-label={label} value={value} disabled={disabled} onChange={event => set(event.target.value as T)}>
    {Object.entries(options).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}
  </select><ChevronDown size={15}/></div>
}

type MenuItem = { name: string; icon?: LucideIcon; color?: string; action: () => void; danger?: boolean; active?: boolean; divider?: boolean; disabled?: boolean; note?: string }
export function Menu({ label, description, trigger, items, className = '', align = 'right', disabled }: {
  label: string; description?:string; trigger: ReactNode; items: MenuItem[]; className?: string; align?: 'left' | 'right'; disabled?: boolean
}) {
  const [show, setShow] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!show || !button.current || !list.current) return
    const r = button.current.getBoundingClientRect()
    const m = list.current
    m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, align === 'right' ? r.right - m.offsetWidth : r.left)) + 'px'
    const below = innerHeight - r.bottom
    const above = below < m.offsetHeight + 10 && r.top > below
    m.style.maxHeight = Math.min(380, (above ? r.top : below) - 14) + 'px'
    m.style.top = (above ? r.top - m.offsetHeight - 5 : r.bottom + 5) + 'px'
    function outside(e: Event) { if (!button.current?.contains(e.target as Node) && !m.contains(e.target as Node)) setShow(false) }
    function moved(e: Event) {
      const now = button.current?.getBoundingClientRect()
      // A scroll event queued before the click can arrive after the menu opens.
      if (!now || Math.abs(now.left - r.left) > .5 || Math.abs(now.top - r.top) > .5) outside(e)
    }
    let prefix = '', lastTyped = 0
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' || e.key === 'Tab') {
        // Let Tab continue from the trigger in document order, outside the portal.
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation() }
        setShow(false)
        button.current?.focus()
        return
      }
      if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
      const typing = e.key.length===1 && e.key!==' '
      if (!typing && !['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      const buttons = Array.from(m.querySelectorAll<HTMLButtonElement>('button:enabled'))
      const i = buttons.findIndex(b => b===document.activeElement)
      if (typing) {
        const letter=e.key.toLowerCase()
        prefix = e.timeStamp-lastTyped<700 && prefix!==letter ? prefix+letter : letter
        lastTyped=e.timeStamp
        // Repeating the first letter cycles through matching items, skipping disabled actions.
        const ordered = buttons.slice(i+1).concat(buttons.slice(0,i+1))
        ordered.find(b=>b.textContent?.trim().toLowerCase().startsWith(prefix))?.focus()
        return
      }
      prefix=''
      const next = e.key==='Home' ? 0 : e.key==='End' ? -1 : e.key==='ArrowDown' ? i+1 : Math.max(0,i)-1
      buttons[(next+buttons.length)%buttons.length]?.focus()
    }
    const close = () => setShow(false)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    document.addEventListener('scroll', moved, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', close)
    }
  }, [show, align])
  return <><button type="button" ref={button} disabled={disabled} className={`menu-button ${className}`} title={label} aria-label={label} aria-haspopup="menu"
    aria-description={description} aria-expanded={show} onClick={e => { e.stopPropagation(); setShow(s => !s) }}>{trigger}</button>
    {show && createPortal(<div className="menu" ref={list} role="menu" aria-label={label} onClick={e => e.stopPropagation()}>
      {items.map(({ name, action, danger, active, disabled, icon: Icon, color, divider, note }, i) => <div key={name + i}>
        {divider && <hr/>}
        <button type="button" role="menuitem" aria-current={active || undefined} className={`${danger ? 'red' : ''} ${active ? 'chosen' : ''}`} disabled={disabled}
          onClick={() => {
            // Capture the persistent trigger as the opener before a dialog mounts.
            button.current?.focus({preventScroll:true})
            setShow(false)
            action()
          }}>
          {Icon && <Icon size={15}/>}{color && <Dot color={color}/>}<span>{name}{note && <small>{note}</small>}</span>{active && <Check size={15}/>}
        </button></div>)}
    </div>, document.body)}</>
}
const dialogOpeners = new WeakMap<Element,Element>()
export function useDialogFocus(close: () => void, active = true) {
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(close)
  // Capture the opener before a new dialog's autoFocus runs. The chart
  // stays mounted, so it takes its opener when it enters full screen.
  const [opener] = useState(() => active ? document.activeElement : null)
  latest.current = close
  useEffect(() => {
    if (!active) return
    const el = ref.current!
    // When Edit replaces Inspect, its trigger has left the page with Inspect.
    // Carry forward the original row. Nested dialogs keep their own trigger.
    const trigger = opener ?? document.activeElement
    const replaced = trigger && !trigger.isConnected ? trigger.closest('[role="dialog"]') : null
    const previous = replaced ? dialogOpeners.get(replaced) : trigger
    if (previous) dialogOpeners.set(el,previous)
    const topDialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1)
    if (!el.contains(document.activeElement)) el.focus()
    function keys(e: KeyboardEvent) {
      if (topDialog() !== el || document.querySelector('.menu') || e.isComposing) return
      if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); latest.current() }
      if (e.key === 'Tab') {
        const items = [...el.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, select:enabled, [tabindex="0"]')].filter(b => b.getClientRects().length > 0)
        const focused = document.activeElement
        if (!el.contains(focused) || focused === el || focused === (e.shiftKey ? items[0] : items.at(-1))) {
          e.preventDefault()
          const next = e.shiftKey ? items.at(-1) : items[0]
          next?.focus()
        }
      }
    }
    document.addEventListener('keydown', keys)
    return () => {
      document.removeEventListener('keydown', keys)
      const parent = topDialog()
      if (previous instanceof HTMLElement && previous.isConnected && (!parent || parent.contains(previous))) previous.focus()
      // Inserting a variable can replace the button that opened its picker.
      if (parent && !parent.contains(document.activeElement)) parent.focus()
    }
  }, [active,opener])
  return ref
}
export function Modal({ title, subtitle, close, footer, children, width, className = '', navigation, onKeyDown }: {
  title: ReactNode; subtitle?: ReactNode; close: () => void; footer?: ReactNode; children: ReactNode; width?: number; className?: string; navigation?: ReactNode
  onKeyDown?:KeyboardEventHandler<HTMLDivElement>
}) {
  const ref = useDialogFocus(close)
  const titleId = useId()
  return createPortal(<div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1} style={{width}} className={`modal ${className}`} onKeyDown={onKeyDown}>
      <header className="modal-top"><div><h2 id={titleId}>{title}</h2>{subtitle && <div className="sub">{subtitle}</div>}</div>{navigation}<IconButton icon={X} label="Close" onClick={close}/></header>
      {children}
      {footer && <footer className="modal-actions">{footer}</footer>}
    </div>
  </div>, document.body)
}
export function DialogActions({ close, confirm, title, danger, error, disabled }: { close: () => void; confirm: () => void; title: string; danger?: boolean; error?: string; disabled?: boolean }) {
  return <>{error && <div className="form-error" role="alert"><CircleAlert size={16}/>{error}</div>}<span className="grow"/>
    <Button look="quiet" onClick={close}>Cancel</Button>
    <Button look={danger ? 'danger' : 'primary'} disabled={disabled} onClick={confirm}>{title}</Button></>
}
// Keep sensitive values and potentially large details out of the DOM until requested.
export function Disclosure({ title, className, children }: { title: ReactNode; className?: string; children: () => ReactNode }) {
  const [open, setOpen] = useState(false)
  return <details className={className} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{title}</summary>
    {open && children()}
  </details>
}
export const Json = memo(function Json({ value,format }: { value: object; format?:(text:string)=>string }) {
  const raw = JSON.stringify(value, null, 2)
  const text = format ? format(raw) : raw
  const size = 8192
  if (text.length <= size) return <pre>{text}</pre>
  // Keep the whole string selectable. Only lay out sections near the viewport.
  const sections = []
  let graphemes: Intl.Segments | undefined
  for (let start = 0, end = 0; start < text.length; start = end) {
    end = Math.min(start + size, text.length)
    const slice = text.slice(start, end)
    if (end < text.length) {
      const line = slice.lastIndexOf('\n')
      if (line >= 0) end = start + line + 1
      else {
        const space = slice.lastIndexOf(' ')
        if (space > size - 256) end = start + space + 1
        // Adjacent ASCII characters on a JSON line always form separate graphemes.
        if (text.charCodeAt(end - 1) > 127 || text.charCodeAt(end) > 127) {
          graphemes ??= new Intl.Segmenter().segment(text)
          const at = graphemes.containing(end - 1)
          if (at) end = at.index + at.segment.length
        }
      }
    }
    const part = text.slice(start, end)
    // Keep multiline blocks at their natural height. Only estimate long wrapped lines.
    sections.push(<span key={start} className={part.includes('\n') ? undefined : 'wrapped'}>{part}</span>)
  }
  // Lazy sections can change height during Chromium's animated keyboard scroll.
  return <pre className="json" tabIndex={0} onKeyDown={event=>{
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key==='Home' || event.key==='End') {
      event.preventDefault()
      const box=event.currentTarget
      box.scrollIntoView({block:'nearest'})
      box.scrollTop=event.key==='Home' ? 0 : box.scrollHeight
    }
  }}>{sections}</pre>
})
export function Status({ run }: { run: Run | RunInfo }) {
  const passed = run.state === 'completed' && !run.failed && !run.error
  const ended = run.state === 'stopped' ? 'Stopped' : run.error || run.state === 'interrupted' ? 'Interrupted' : ''
  const errors = run.failed ? label(run.failed, 'error') : ''
  return <span className={`status ${run.failed || run.error ? 'red' : passed ? 'good' : 'muted'}`}>
    {passed ? <CircleCheck size={15}/> : <CircleAlert size={15}/>}
    {[ended, errors].filter(Boolean).join(' · ') || (passed ? 'Passed' : 'Running')}
  </span>
}
