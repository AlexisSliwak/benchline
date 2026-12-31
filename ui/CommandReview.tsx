import { createRef, memo, useState, type RefObject } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert, SlidersHorizontal } from 'lucide-react'
import { expandTokens, missingMessage, missingVariables, outputPath, previewCommand, previewValues, shortValue, variableUses } from '../shared/command'
import { selected, type BundledPaths, type ProcessSpec, type Rule, type RunStep, type Task } from '../shared/model'
import { executionAt, planCounts, selection, validStep } from '../shared/runPlan'
import { samplePhase } from '../shared/failureReview'
import { executionLimitError } from '../shared/validate'
import type { RetryPlan } from '../shared/quickDiagnosis'
import { Button, DialogActions, Disclosure, elapsed, IconButton, Json, label, Modal, Select } from './kit'
import { RunLabel } from './RunLabel'
import { PlanChanges, type PlanComparison } from './PlanChanges'
import { ReviewFinder, type ReviewTarget } from './ReviewFinder'
import './command-review.css'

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

type PlanProps={ task:Task; windows:boolean; paths:BundledPaths }

function PlanDetails({task,windows,paths}:PlanProps) {
  const plan=selection(task)
  const {list}=plan
  const {order,keep,timeoutMs}=task.options
  const {total,delayMs}=planCounts(task.options,list.length)
  const missing=missingVariables(task,variableUses({...task,processes:list},windows))
  const orderName={rotate:'Round robin',grouped:'Grouped by process',random:'Shuffled each iteration'}
  const retention={none:'No full output copies',errors:'Keep full output on failure',all:'Keep all output files'}
  return <>
    <div className="plan-policy">
      <span>{orderName[order]}</span><span title={timeoutMs+' ms per execution'}>{elapsed(timeoutMs)} timeout each</span>
      {delayMs>0 && <span title={delayMs+' ms in total'}>{elapsed(delayMs)} total delay</span>}<span>{retention[keep]}</span>
    </div>
    {plan.fixed && <p className="review-baseline">Output reference · {plan.compare ?
      <>“{visible(list[0].name)}” supplies the reference for each matching iteration.</> :
      'The reference has no selected comparison partner. No output comparison will run.'}</p>}
    {!!missing.length && <p className="issue" role="alert">{missingMessage(missing[0])}
      {missing.length>1 && ' And '+label(missing.length-1,'other unresolved variable')+'.'}</p>}
    {total>0 && <Disclosure title="Preview execution order" className="review-sequence">
      {()=> <Sequence {...{task,windows,paths,plan,total}}/>}
    </Disclosure>}
  </>
}

function Sequence({task,windows,paths,plan,total}:PlanProps & {plan:ReturnType<typeof selection>; total:number}) {
  const [value,set]=useState('1')
  const position=Number(value)
  const step=executionAt(task.options,plan,position)
  return <>
    <div className="row">
      <IconButton label="Previous execution" icon={ChevronLeft} disabled={!step || position===1} onClick={()=>set(String(position-1))}/>
      <label>Execution <input type="number" aria-label="Execution number" value={value} min={1} max={total}
        onChange={event=>set(event.target.value)} aria-invalid={!step}/> of {total.toLocaleString('en-US')}</label>
      <IconButton label="Next execution" icon={ChevronRight} disabled={!step || position===total} onClick={()=>set(String(position+1))}/>
      {task.options.warmups>0 && <button className="link" onClick={()=>set(String(plan.list.length*task.options.warmups+1))}>First measurement</button>}
      <button className="link" onClick={()=>set(String(total))}>Last execution</button>
    </div>
    <div role="status">{!step ? <span className="issue">Enter a whole number from 1 to {total.toLocaleString('en-US')}.</span> : <>
      <strong>{step.warmup ? 'Warmup' : 'Iteration'} {step.iteration} · {step.spec ? visible(step.spec.name) : 'Process chosen at run time'}</strong>
      {step.spec && <code>{visible(previewCommand(step.spec,task,windows,{step,paths}).command)}</code>}
    </>}</div>
  </>
}

type Review = { windows: boolean } & (
  { task: Task; mode: 'import' | 'rerun' | 'restore'; paths: BundledPaths } |
  PlanComparison & { mode:'plan'; paths:BundledPaths; labelRef:RefObject<HTMLInputElement|null>; configure:()=>void } |
  { mode: 'retry'; replacing: boolean; paths?: BundledPaths; step?:RunStep } & RetryPlan
)

export function CommandReview({ close, confirm, starting, error, ...review }: Review & {
  close: () => void; confirm: () => void; starting:boolean; error?:string
}) {
  const importing = review.mode==='import', retry = review.mode==='retry', plan=review.mode==='plan'
  const {task}=review
  const total=plan && planCounts(task.options,selected(task).length).total
  const problem=plan ? total ? executionLimitError(total) : 'Select at least one process.' : undefined
  const title=plan ? 'Review run plan' : importing ? 'Review imported task' : retry ? 'Review retry' : 'Run saved configuration?'
  return <Modal title={title} subtitle={visible(task.name)}
    width={880} className={'command-review'+(retry ? ' retry-review' : plan ? ' plan-review' : '')} close={close}
    footer={<>
      {plan && <>
        <Button icon={SlidersHorizontal} disabled={starting} onClick={review.configure}>Configure</Button>
        {!problem && <RunLabel field={review.labelRef} history={review.history} disabled={starting}/>}
      </>}
      <DialogActions close={close} title={plan ? 'Run benchmark' : importing ? 'Import task' : retry ? 'Run retry' : 'Run again'}
        confirm={confirm} disabled={starting || !!problem} error={error || problem}/>
    </>}>
    <ReviewBody {...review}/>
  </Modal>
}

type Trial = PlanProps & {mode:'once'; step:RunStep; saved:boolean; previews:boolean}

function reviewNotice(review: Review | Trial) {
  switch (review.mode) {
    case 'once': return review.saved ? 'This uses the saved configuration and current files on this computer.' : 'Each selected process runs once with the chosen input.'
    case 'plan': return 'Review the current selection before running.'
    case 'retry': return 'The original results and task selection stay unchanged.'
    case 'import': return 'Import creates a separate task and runs nothing.'
    case 'restore': return 'This starts a new run and adds the saved task to your workspace.'
    case 'rerun': return 'This starts a new run with the saved settings. Your current task stays unchanged.'
  }
}

export function IterationReview({task,windows,paths,previews,sample,confirm,close,disabled}:PlanProps & {
  previews:boolean; sample?:RunStep; confirm:(step:RunStep)=>void; close:()=>void; disabled:boolean
}) {
  const [warmup,setWarmup] = useState(sample?.warmup ?? false)
  const [value,setValue] = useState(String(sample?.iteration ?? 1))
  const step = {warmup,iteration:Number(value)}
  const {iterations,warmups} = task.options
  const max = warmup ? warmups : iterations
  const valid = validStep(step,task.options)
  const title = sample ? 'Run sample' : warmup ? 'Run warmup' : 'Run iteration'
  return <Modal title={sample ? 'Review sample run' : 'Run one iteration'} subtitle={visible(task.name)}
    width={880} className="command-review retry-review" close={close}
    onKeyDown={e=>{ if (e.key==='Enter' && (e.repeat || e.ctrlKey || e.metaKey)) e.preventDefault() }}
    footer={<DialogActions close={close} title={title} confirm={()=>valid && confirm(step)} disabled={disabled || !valid}/>}>
    {!sample && <div className="row trial-step">
      {warmups ? <Select label="Trial phase" value={warmup ? 'warmup' : 'measure'} options={{measure:'Iteration',warmup:'Warmup'}}
        set={phase=>{
          setWarmup(phase==='warmup')
          if (step.iteration>(phase==='warmup' ? warmups : iterations)) setValue('1')
        }}/> : <b>Iteration</b>}
      <IconButton label="Previous trial number" icon={ChevronLeft} disabled={!valid || step.iteration===1}
        onClick={()=>setValue(String(step.iteration-1))}/>
      <input type="number" min={1} max={max} autoFocus aria-label="Trial number" value={value} aria-invalid={!valid}
        onFocus={event=>event.target.select()} onChange={event=>setValue(event.target.value)}/>
      <span>of {max.toLocaleString('en-US')}</span>
      <IconButton label="Next trial number" icon={ChevronRight} disabled={!valid || step.iteration===max}
        onClick={()=>setValue(String(step.iteration+1))}/>
      <button type="button" className="link" onClick={()=>setValue(String(max))}>Last {warmup ? 'warmup' : 'iteration'}</button>
    </div>}
    {valid ? <ReviewBody mode="once" task={task} windows={windows} paths={paths} step={step} saved={!!sample} previews={previews}/> :
      <div className="modal-body" role="alert">Enter a whole number from 1 to {max.toLocaleString('en-US')}.</div>}
  </Modal>
}

const ReviewBody = memo(function ReviewBody(review: Review | Trial) {
  const { task, mode, windows, paths } = review
  const retry = mode==='retry' ? review : undefined
  const trial = mode==='once' ? review : undefined
  const step = trial?.step ?? retry?.step
  const once = !!trial || !!retry
  const plan = trial && selection(task)
  const reference = plan?.fixed ? plan.list[0] : retry?.reference
  const active = selected(task)
  const inactive = once ? [] : task.processes.filter(p=>!p.selected)
  const {warmups,iterations} = task.options
  const total = once ? active.length : active.length * (warmups + iterations)
  // Keep task checks in order and expand only the validators that vary by process.
  const validators = task.checks.filter(custom).flatMap(rule=>{
    const varies = once && (rule.value.includes('{{process}}') || rule.args.some(arg=>arg.includes('{{process}}')))
    return (varies ? active : [undefined]).map(p=>({p,rule}))
  })
  const specific = active.flatMap(p=>p.checks.filter(custom).map(rule=>({p,rule})))
  const count = validators.length + specific.length
  const skipped = inactive.reduce((n,p)=>n+p.checks.filter(custom).length,0)
  const importing = mode==='import'
  const previews=mode==='plan' || mode==='once' ? review.previews : task.preview
  const values = previewValues(task,undefined,step,paths)
  const cycles = new Map(task.variables.filter(v=>!once && v.cycle && v.value.includes('\n')).map(v=>[v.key,v.value]))
  const steps = once ? 1 : Math.max(iterations,warmups)
  const changes = new Set<string>()
  const skippedChanges = new Set<string>()
  const targets: ReviewTarget[] = []
  const resolve = (key: string, p?: ProcessSpec) => key==='process'
    ? p?.name ?? (active.length===1 ? active[0].name : undefined)
    : values.get(key)?.value

  const directChange = (key: string, p?: ProcessSpec) => (steps>1 && (key==='iteration' || cycles.has(key))) ||
    (key==='phase' && !once && warmups>0) || (key==='process' && !p && active.length>1)
  // The runner resolves the task file and its base folder before expanding the program.
  // Text input and variable values remain literal, even when they contain braces.
  const fileKeys = new Set<string>()
  if (task.input.type==='file') for (const path of [task.cwd,task.input.value]) {
    if (path.includes('{{')) expandTokens(path,windows,key=>{ fileKeys.add(key); return '' })
  }
  const filePath = (key:string) => task.input.type==='file' && (key==='input' || key==='inputFile')
  const changingPath = [...fileKeys].some(key=>key!=='process' && directChange(key))
  const changesDuringRun = (key:string,p?:ProcessSpec) => directChange(key,p) ||
    (filePath(key) && (changingPath || (fileKeys.has('process') && directChange('process',p))))

  // Collect changes from the bounded preview. Clipped fields have their own full details.
  function preview(value: string, p?: ProcessSpec, changing = p?.selected===false ? skippedChanges : changes) {
    const text = shortValue(value,limit)
    if (!text.includes('{{')) return text
    return expandTokens(text,windows,key=>{
      if (changesDuringRun(key,p)) changing.add(key)
      const resolved = resolve(key,p)
      return resolved===undefined ? '{{'+key+'}}' : shortValue(resolved,limit)
    })
  }
  // Show each source value once, even when many arguments reference the same input.
  function substitutions(fields: string[], p?: ProcessSpec) {
    const names = new Set<string>()
    for (const field of fields) expandTokens(field,windows,key=>{
      names.add(key)
      if (filePath(key)) fileKeys.forEach(part=>names.add(part))
      return ''
    })
    return showValues(names,p)
  }
  function showValues(names: Set<string>, p?: ProcessSpec) {
    return [...names].map(key=>{
      let value = cycles.get(key)?.split(/\r?\n/,steps).map(word).join(' → ') ?? resolve(key,p)
      if (filePath(key)) value=task.input.value
      if (key==='process' && !p) value = active.map(spec=>spec.name).join('\n')
      if (key==='phase' && !once && warmups) value = 'warmup, measure'
      if (key==='iteration' && !once) value = '1–'+iterations+' measured'+(warmups ? ', 1–'+warmups+' warmup' : '')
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
  function program(command: string, args: string[], p?: ProcessSpec, validator=false) {
    const varies = new Set<string>()
    const executable = word(preview(command,p,varies))
    // A variable can straddle the cutoff. Check the original tokens without expanding their values.
    if (!varies.size && command.length>limit && command.includes('{{')) expandTokens(command,windows,key=>{
      if (changesDuringRun(key,p)) varies.add(key)
      return ''
    })
    let tail = ''
    let clipped = command.length>limit || executable.length>limit
    for (const arg of args) {
      tail += ' ' + word(preview(arg,p))
      if (arg.length>limit || tail.length>limit) {
        clipped = true
        break
      }
    }
    const head = shortValue(executable,limit)
    const rest = shortValue(tail,limit)
    const anchor = createRef<HTMLElement>()
    // Index only the bounded text shown in the two columns, never the source configuration.
    if (p?.selected!==false) targets.push({
      anchor, text: visible(p?.name ?? 'All selected processes') + '\n' + head + rest,
      changing: varies.size>0, clipped, validator, overrides: !validator && !!p?.env.length, file: !validator && p?.output==='file'
    })
    return <>
      <code className="review-program" ref={anchor} tabIndex={-1}><bdi>{head}</bdi>{rest}</code>
      {(clipped || varies.size>0 || once) && <Disclosure title={varies.size ? 'Executable can change · Show values' : 'Full command · '+label(args.length,'argument')}>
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
      {p===reference && <span className="review-reference">Output reference</span>}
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
  const columns = <div className="review-columns">
    <section aria-label="Selected processes" tabIndex={0}>
      <h3>Selected processes</h3>
      {active.length ? active.map(processRow) : <p>No processes selected.</p>}
    </section>
    {count>0 && <section aria-label="Custom validators" tabIndex={0}>
      <h3>Custom validators <small>{count}</small></h3>
      <p>{active.length ? 'After timing, validators use the process working directory and environment.' : 'None will run until you select a process.'}</p>
      {validators.map(({p,rule},i)=><article key={i}><strong>{p ? visible(p.name) : 'All selected processes'}</strong>
        {once && <> · Task check · {rule.source}</>}{program(rule.value,rule.args,p,true)}</article>)}
      {specific.map(({p,rule},i)=><article key={i}><strong>{visible(p.name)}{!once && ' only'}</strong>
        {once && <> · Process check · {rule.source}</>}{program(rule.value,rule.args,p,true)}</article>)}
    </section>}
  </div>
  return <>
    {targets.length>1 && <ReviewFinder targets={targets}/>}
    <div className="modal-body">
      <div className="info-box"><CircleAlert size={17}/><div>
        <strong>{reviewNotice(review)}</strong>
        {once ? <>
          {retry?.replacing && ' A new retry replaces the previous retry results.'}
          {' '}Commands and validators can change files.{trial?.saved && ' Only run commands you trust.'}
        </> : <>
          {!importing && mode!=='plan' && ' Programs and files on this computer may have changed.'}
          {' '}Only run programs and validators you trust. They run with your permissions.
        </>}
      </div></div>
      <div className="review-plan">
        <strong>{total.toLocaleString('en-US')} {total===1 ? 'execution' : 'executions'}</strong>
        {once ? <>
          {retry && <span>{label(retry.failed,'failed process','failed processes')}{active.length>retry.failed && ' + output reference'}</span>}
          <span>{step ? samplePhase(step)+' only' : 'Once each · No warmups'}</span>
        </> : <>
          <span>{active.length} of {task.processes.length} selected</span>
          <span>{label(warmups,'warmup')} + {label(iterations,'iteration')} each</span>
        </>}
        <span>Output previews {previews===undefined ? 'follow Settings' : previews ? 'on' : 'off'}</span>
        {!count && <span>0 custom validators</span>}
      </div>
      {mode==='plan' && <PlanDetails task={task} windows={windows} paths={review.paths}/>}
      {mode==='plan' && !!review.history.length && <PlanChanges {...review}/>}
      {reference && <p className="review-baseline">Matches first process · {plan?.compare || retry?.compares
        ? <>“{visible(reference.name)}” runs first to provide fresh output.</>
        : 'No other process in this '+(retry ? 'retry' : 'selection')+' uses the reference. No comparison will run.'}</p>}
      <p className="hint">{once ? (step ? '' : 'Iteration 1 only. ')+'No history entry or output copies.' : 'Commands show the first measured iteration. Cycles restart after warmups.'} Paths in double braces are set at run time.</p>
      {step && task.variables.some(v=>v.cycle) && <Disclosure title={'Cycling values · '+samplePhase(step)}>
        {()=> <dl className="review-args">{showValues(new Set(task.variables.filter(v=>v.cycle).map(v=>v.key)))}</dl>}
      </Disclosure>}
      {columns}
      <div className="review-files">
        <div>Task folder {task.cwd ? path(task.cwd) : <span>Home folder</span>}</div>
        <div>{task.input.type==='file' ? <>Task input file {path(task.input.value)}</> : <>Task input <span>{task.input.type==='text' ? 'Text' : 'None'}</span></>}</div>
        {references(task.checks)}
      </div>
      {changingValues(changes)}
      {inactive.length>0 && <Disclosure title={label(inactive.length,'process','processes')+' not selected'+(skipped ? ' · '+label(skipped,'custom validator') : '')}>
        {()=><>{inactive.map(processRow)}{changingValues(skippedChanges)}</>}
      </Disclosure>}
      {!once && <Disclosure title="Full configuration as JSON · includes environment values">
        {()=><Json value={task} format={visible}/>}
      </Disclosure>}
    </div>
  </>
})
