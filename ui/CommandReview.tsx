import { useState, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { expandTokens, outputPath, previewValues, shortValue } from '../shared/command'
import { selected, type BundledPaths, type ProcessSpec, type Rule, type Task } from '../shared/model'
import { DialogActions, label, Modal } from './kit'
import './command-review.css'

// Keep sensitive values and potentially large details out of the DOM until requested.
function Disclosure({ title, children }: { title: ReactNode; children: () => ReactNode }) {
  const [open,setOpen] = useState(false)
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{title}</summary>
    {open && children()}
  </details>
}

// A directional override in an imported filename must not disguise its suffix.
function visible(value: string) {
  return value.replace(/\p{Bidi_Control}/gu,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
}
function word(raw: string) {
  const value = visible(raw)
  if (!value || /[\r\n\t"]/.test(value)) return JSON.stringify(value)
  return /\s/.test(value) ? '"' + value + '"' : value
}

const custom = (rule: Rule) => rule.kind==='custom'
const limit = 240
const inputNames = {none:'Off',text:'Task text',file:'Task file'}
const results = {stdout:'Stdout',stderr:'Stderr',exit:'Exit code'}

export function CommandReview({ task, mode, windows, paths, close, confirm }: {
  task: Task; mode: 'import' | 'rerun' | 'restore'; windows: boolean; paths: BundledPaths
  close: () => void; confirm: () => void
}) {
  const active = selected(task)
  const inactive = task.processes.filter(p=>!p.selected)
  const {warmups,iterations} = task.options
  const total = active.length * (warmups + iterations)
  const validators = task.checks.filter(custom)
  const specific = active.flatMap(p=>p.checks.filter(custom).map(rule=>({p,rule})))
  const count = validators.length + specific.length
  const skipped = inactive.reduce((n,p)=>n+p.checks.filter(custom).length,0)
  const importing = mode==='import'
  const values = previewValues(task,undefined,undefined,paths)
  const cycles = new Map(task.variables.filter(v=>v.cycle && v.value.includes('\n')).map(v=>[v.key,v.value]))
  const steps = Math.max(iterations,warmups)
  const changes = new Set<string>()
  const skippedChanges = new Set<string>()
  const resolve = (key: string, p?: ProcessSpec) => key==='process'
    ? p?.name ?? (active.length===1 ? active[0].name : undefined)
    : values.get(key)?.value

  // Collect changes from the bounded preview only. Clipped fields have their own full details.
  function preview(value: string, p?: ProcessSpec, changing = p?.selected===false ? skippedChanges : changes) {
    const text = shortValue(value,limit)
    if (!text.includes('{{')) return text
    return expandTokens(text,windows,key=>{
      if ((steps>1 && (key==='iteration' || cycles.has(key))) ||
        (key==='phase' && warmups) || (key==='process' && !p && active.length>1)) changing.add(key)
      const resolved = resolve(key,p)
      return resolved===undefined ? '{{'+key+'}}' : shortValue(resolved,limit)
    })
  }
  // Show each source value once, even when many arguments reference the same input.
  function substitutions(fields: string[], p?: ProcessSpec) {
    const names = new Set<string>()
    for (const field of fields) expandTokens(field,windows,key=>{ names.add(key); return '' })
    return showValues(names,p)
  }
  function showValues(names: Set<string>, p?: ProcessSpec) {
    return [...names].map(key=>{
      let value = cycles.get(key)?.split(/\r?\n/,steps).map(word).join(' → ') ?? resolve(key,p)
      if (key==='process' && !p) value = active.map(spec=>spec.name).join('\n')
      if (key==='phase' && warmups) value = 'warmup, measure'
      if (key==='iteration') value = '1–'+iterations+' measured'+(warmups ? ', 1–'+warmups+' warmup' : '')
      return value!==undefined && <div key={key}>
        <dt>{key}{cycles.has(key) && ' (cycles)'}</dt><dd><code>{visible(value) || '""'}</code></dd>
      </div>
    })
  }
  function changingValues(names: Set<string>) {
    return names.size>0 && <Disclosure title="Changing values in arguments and paths">
      {()=><dl className="review-args">{showValues(names)}</dl>}
    </Disclosure>
  }
  function path(value: string, p?: ProcessSpec) {
    const text = visible(preview(value,p))
    return value.length>limit || text.length>limit
      ? <Disclosure title={<code>{shortValue(text,100)}</code>}>{()=><>
        <code>{visible(value)}</code><dl className="review-args">{substitutions([value],p)}</dl>
      </>}</Disclosure>
      : <code>{text}</code>
  }
  function program(command: string, args: string[], p?: ProcessSpec) {
    const varies = new Set<string>()
    const executable = word(preview(command,p,varies))
    let tail = ''
    let clipped = command.length>limit || executable.length>limit
    for (const arg of args) {
      tail += ' ' + word(preview(arg,p))
      if (arg.length>limit || tail.length>limit) {
        clipped = true
        break
      }
    }
    return <>
      <code className="review-program"><bdi>{shortValue(executable,limit)}</bdi>{shortValue(tail,limit)}</code>
      {(clipped || varies.size>0) && <Disclosure title={varies.size ? 'Executable can change · Show values' : 'Full command · '+label(args.length,'argument')}>
        {()=><dl className="review-args">
          <div><dt>Executable</dt><dd><code>{word(command)}</code></dd></div>
          {args.map((arg,i)=><div key={i}><dt>Arg {i+1}</dt><dd><code>{word(arg)}</code></dd></div>)}
          {substitutions([command,...args],p)}
        </dl>}
      </Disclosure>}
    </>
  }
  function references(rules: Rule[], p?: ProcessSpec) {
    return rules.map((rule,i)=>rule.kind==='reference' && <div key={i}>Reference file {path(rule.value,p)}</div>)
  }
  function processRow(p: ProcessSpec) {
    const input = p.stdin.type==='task' ? inputNames[task.input.type] :
      p.stdin.type==='file' ? path(p.stdin.value,p) : p.stdin.type==='none' ? 'Off' : 'Text'
    const result = p.output!=='file' ? results[p.output] : p.file===outputPath ? 'New temporary file' : path(p.file,p)
    return <article key={p.id}>
      <strong>{visible(p.name)}</strong>
      {program(p.command,p.args,p)}
      <div className="review-io">
        <div><span>Working directory</span> {p.cwd ? path(p.cwd,p) : 'Task folder'}</div>
        <div><span>Stdin</span> {input}</div>
        <div><span>Result</span> {result}</div>
      </div>
      <div>Environment {p.inheritEnv ? 'inherited' : 'not inherited'}{p.env.length>0 && <> · Overrides <code>{p.env.map(pair=>pair.key).join(', ')}</code></>}</div>
      {references(p.checks,p)}
      {!p.selected && p.checks.filter(custom).map((rule,i)=><div key={i}>Custom validator{program(rule.value,rule.args,p)}</div>)}
    </article>
  }
  return <Modal title={importing ? 'Review imported task' : 'Run saved configuration?'} subtitle={visible(task.name)}
    width={880} className="command-review" close={close}
    footer={<DialogActions close={close} title={importing ? 'Import task' : 'Run again'} confirm={confirm}/>}>
    <div className="modal-body">
      <div className="info-box"><CircleAlert size={17}/><div>
        <strong>{importing ? 'Import creates a separate task and runs nothing.' : mode==='restore'
          ? 'This starts a new run and adds the saved task to your workspace.'
          : 'This starts a new run with the saved settings. Your current task stays unchanged.'}</strong>
        {!importing && ' Programs and files on this computer may have changed.'}
        {' '}Only run programs and validators you trust. They run with your permissions.
      </div></div>
      <div className="review-plan">
        <strong>{total.toLocaleString('en-US')} {total===1 ? 'execution' : 'executions'}</strong>
        <span>{active.length} of {task.processes.length} selected</span>
        <span>{label(warmups,'warmup')} + {label(iterations,'iteration')} each</span>
        {!count && <span>0 custom validators</span>}
      </div>
      <p className="hint">Commands show the first measured iteration. Cycles restart after warmups. Paths in double braces are set at run time.</p>
      <div className="review-columns">
        <section aria-label="Selected processes" tabIndex={0}>
          <h3>Selected processes</h3>
          {active.length ? active.map(processRow) : <p>No processes selected.</p>}
        </section>
        {count>0 && <section aria-label="Custom validators" tabIndex={0}>
          <h3>Custom validators <small>{count}</small></h3>
          <p>{active.length ? 'After timing, validators use the process working directory and environment.' : 'None will run until you select a process.'}</p>
          {validators.map((rule,i)=><article key={i}><strong>All selected processes</strong>{program(rule.value,rule.args)}</article>)}
          {specific.map(({p,rule},i)=><article key={i}><strong>{visible(p.name)} only</strong>{program(rule.value,rule.args,p)}</article>)}
        </section>}
      </div>
      <div className="review-files">
        <div>Task folder {task.cwd ? path(task.cwd) : <span>Home folder</span>}</div>
        <div>{task.input.type==='file' ? <>Task input file {path(task.input.value)}</> : <>Task input <span>{task.input.type==='text' ? 'Text' : 'None'}</span></>}</div>
        {references(task.checks)}
      </div>
      {changingValues(changes)}
      {inactive.length>0 && <Disclosure title={label(inactive.length,'process','processes')+' not selected'+(skipped ? ' · '+label(skipped,'custom validator') : '')}>
        {()=><>{inactive.map(processRow)}{changingValues(skippedChanges)}</>}
      </Disclosure>}
      <Disclosure title="Full configuration as JSON · includes environment values">
        {()=><pre>{visible(JSON.stringify(task,null,2))}</pre>}
      </Disclosure>
    </div>
  </Modal>
}
