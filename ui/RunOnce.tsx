import { lazy, memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, ChevronDown, ChevronUp, CircleAlert, CircleCheck, CornerDownRight, ListChecks, ListFilter, LoaderCircle, LocateFixed, Pencil, Play, RotateCw, Search, Square } from 'lucide-react'
import { describeError, selected, type BundledPaths, type ProcessSpec, type RunInfo, type RunStep, type Sample, type Task } from '../shared/model'
import { samplePhase } from '../shared/failureReview'
import { outputValue } from '../shared/outputComparison'
import { processLabels } from '../shared/processLabels'
import { retryComparison, retryPlan, type AttemptPair, type RetryPlan } from '../shared/quickDiagnosis'
import { amount, api, Button, Dot, elapsed, IconButton, label, Modal, Select } from './kit'
import { CopyResult } from './CopyResult'
import { OutputComparison } from './OutputComparison'
import './run-once.css'

const CommandReview = lazy(async () => ({default:(await import('./CommandReview')).CommandReview}))
const IterationReview = lazy(async () => ({default:(await import('./CommandReview')).IterationReview}))

type Check = {
  task: Task
  step?: RunStep
  state: RunInfo['state'] | 'stopping' | 'closing'
  active?: string
  samples: Sample[]
  previews: boolean
  error?: string
}
type Attempt = Check & { original?: Check; referenceOnly?: boolean }
type Platform = { windows: boolean; paths: BundledPaths }
type Change = keyof ReturnType<typeof retryComparison>['groups']
type ResultFilter = 'all' | 'failed' | Change

function inProgress({ state }: Check) {
  return state === 'running' || state === 'stopping' || state === 'closing'
}

function ignoreRepeat(event: React.KeyboardEvent) {
  if (event.repeat && event.key === 'Enter') event.preventDefault()
}

function description(task: Task) {
  const cycling = task.variables.some(v => v.cycle) ? ' Cycling variables use their first value.' : ''
  return 'Each selected command runs once with real input and checks, without warmups.' + cycling +
    ' Commands and validators can change files.'
}

const sources = {result:'Result',stdout:'stdout',stderr:'stderr',exit:'Exit code'}
function CompareOutput({ entries, previews }: {
  entries: { spec: ProcessSpec; sample: Sample; position: number }[]; previews: boolean
}) {
  const [source, setSource] = useState<keyof typeof sources>('result')
  const [left, setLeft] = useState(0)
  const [right, setRight] = useState(() => Math.max(1,entries.findIndex(item => item.sample.errors.length)))
  const options = Object.fromEntries(entries.map(({spec,sample,position},i) =>
    [i,position + ' · ' + spec.name + (sample.errors.length ? ' · Failed' : '')]))
  function side(index: number) {
    const { spec, sample } = entries[index]
    const stream = source === 'result' ? spec.output : source
    const name = stream === 'file' ? 'Output file' : sources[stream]
    return { label:options[index] + ' · ' + name, value:outputValue(sample,stream) }
  }
  const a = side(left), b = side(right)
  return <div className="once-compare" role="group" aria-label="Output comparison">
    <div className="row">
      <Select label="First process" options={options} value={String(left)} set={value => {
        if (+value === right) setRight(left)
        setLeft(+value)
      }}/>
      <Select label="Second process" options={options} value={String(right)} set={value => {
        if (+value === left) setLeft(right)
        setRight(+value)
      }}/>
      <Select label="Compare source" options={sources} value={source} set={setSource}/>
    </div>
    <OutputComparison left={a.value} right={b.value} previews={previews} leftLabel={a.label} rightLabel={b.label}/>
    <div className="hint">Comparing captured output does not change check results.</div>
  </div>
}

function CompareAttempts({ pair, spec, previews, original }: { pair: AttemptPair; spec: ProcessSpec; previews: boolean; original: boolean }) {
  const [open, setOpen] = useState(false)
  const [source, setSource] = useState<keyof typeof sources>('result')
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (open) panel.current?.scrollIntoView({block:'nearest'})
  },[open,source])
  const other = original ? pair.retry : pair.original
  const stream = source === 'result' ? spec.output : source
  const name = stream === 'file' ? 'Output file' : sources[stream]
  function caption(attempt: string, sample: Sample) {
    return attempt + (sample.errors.length ? ' · Failed · ' : ' · Passed · ') + name
  }
  return <>
    <div className="row once-attempt">
      <span>{original ? 'Retry' : 'Original'} {other.errors.length ? 'failed' : 'passed'}</span>
      <Button size="sm" look="quiet" icon={ArrowLeftRight} aria-expanded={open}
        onClick={() => setOpen(!open)}>Compare attempts</Button>
    </div>
    {open && <div ref={panel} className="once-compare" role="group" aria-label="Attempt comparison">
      <div className="row">
        <span className="grow">Original and latest retry</span>
        <Select label="Compare attempts by" options={sources} value={source} set={setSource}/>
      </div>
      <OutputComparison previews={previews} left={outputValue(pair.original,stream)} right={outputValue(pair.retry,stream)}
        leftLabel={caption('Original',pair.original)} rightLabel={caption('Retry',pair.retry)}/>
    </div>}
  </>
}

function Output({ sample, spec, previews }: { sample: Sample; spec: ProcessSpec; previews: boolean }) {
  const streams = (['file','stdout','stderr'] as const).map(source => {
    const capture = sample[source]
    if (!capture || (!capture.bytes && source !== spec.output)) return null
    const name = source === 'file' ? 'Output file' : source
    const title = name + ' · ' + amount(capture.bytes) + (source === spec.output ? ' · Result' : '')
    if (!capture.bytes || !previews) return <span className="muted" key={source}>{title}</span>
    return <details key={source} onToggle={e => {
      if (e.currentTarget.open && e.currentTarget.contains(document.activeElement)) e.currentTarget.scrollIntoView({block:'nearest'})
    }}>
      <summary tabIndex={0}>{title}{capture.binary && ' · Hexadecimal'}{capture.truncated && ' · First 4 KiB'}</summary>
      <pre>{capture.text}</pre>
      <div className="row once-output">
        <CopyResult text={capture.text} name={capture.binary ? 'Copy hex preview' : capture.truncated ? 'Copy preview' : 'Copy output'}/>
        <code className="ellipsis grow" title={capture.sha256}>{capture.sha256}</code>
        <CopyResult text={capture.sha256} name="Copy SHA-256"/>
      </div>
    </details>
  })
  return <>
    {spec.output === 'exit' && sample.code !== null &&
      <div className="row once-output"><CopyResult text={String(sample.code)} name="Copy exit code"/></div>}
    {streams}
  </>
}

function Outcome({ sample }: { sample: Sample }) {
  const exit = sample.code === null ? sample.signal : 'Exit ' + sample.code
  const time = sample.wallMs === null ? null : elapsed(sample.wallMs)
  return <>
    <span className="muted">{[exit,time].filter(Boolean).join(' · ')}</span>
    {sample.errors.length ? <span className="status red"><CircleAlert size={15}/>Failed</span>
      : <span className="status good"><CircleCheck size={15}/>Passed</span>}
  </>
}

const ProcessResult = memo(function ProcessResult({ spec, name, sample, active, running, interrupted, previews, hidden, edit,
  current, pair, original, comparePreviews }: {
  spec: ProcessSpec; sample?: Sample; active: boolean; running: boolean; interrupted: boolean; previews: boolean; hidden: boolean
  name: string; current: boolean; pair?: AttemptPair; original: boolean; comparePreviews: boolean
  edit?: (spec: ProcessSpec) => void
}) {
  return <section aria-label={name} hidden={hidden} tabIndex={-1} aria-current={current || undefined}>
    <div className="row">
      <Dot color={spec.color}/><strong className="grow">{name}</strong>
      {sample ? <Outcome sample={sample}/>
        : active && running ? <span className="status"><LoaderCircle className="spin" size={15}/>Running</span>
        : <span className="muted">{running ? 'Queued' : !active ? 'Not run' : interrupted ? 'Interrupted' : 'Stopped'}</span>}
      {edit && <Button size="sm" icon={Pencil} aria-label={'Edit process ' + name} aria-haspopup="dialog"
        title="Close these temporary results and edit this process" onClick={() => edit(spec)}>Edit process</Button>}
    </div>
    {pair ? <CompareAttempts pair={pair} spec={spec} previews={comparePreviews} original={original}/>
      : original && !!sample?.errors.length && <span className="muted">No result in the latest retry</span>}
    {sample?.errors.map((message,i) => <div key={i} className="issue">
      <span className="grow">{message}</span>
      {message && <CopyResult text={message} name="Copy error" compact/>}
    </div>)}
    {sample && <Output sample={sample} spec={spec} previews={previews}/>}
  </section>
})

function Results({ latest, stop, close, repeat, edit, windows, paths, fromSample }: Platform & {
  latest: Attempt; stop: (dismiss: boolean) => void; close: () => void
  fromSample:boolean
  repeat?: (plan?: RetryPlan) => void; edit?: (spec: ProcessSpec) => void
}) {
  const [filter, setFilter] = useState<ResultFilter>('all')
  const [comparing, compare] = useState(false)
  const [original, showOriginal] = useState(false)
  const [review, setReview] = useState<RetryPlan>()
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<string>()
  const search = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // This dialog lives on the board, outside the app's editor and report overlays.
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) return
      if (!review && search.current && !e.isComposing && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        search.current.focus()
        search.current.select()
      }
      if (e.key === 'Enter' || e.key === ' ') e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', shortcuts, true)
    return () => window.removeEventListener('keydown', shortcuts, true)
  }, [review])

  const check = original && latest.original ? latest.original : latest
  const { task, samples, state, previews, step } = check
  const pending = state === 'stopping' || state === 'closing'
  const running = inProgress(check)
  // Keep duplicate names and their process numbers stable when retrying a subset in a different order.
  const firstTask = latest.original?.task ?? task
  const identities = useMemo(() => {
    const all = selected(firstTask)
    const names = processLabels(all.map(spec => spec.name),(name,n) => n + ' · ' + name)
    return new Map(all.map((spec,i) => [spec.id,{name:names[i],position:i+1}]))
  },[firstTask])
  const processes = useMemo(() => selected(task),[task])
  const originalCount = !original && latest.original ? identities.size : 0
  const byId = useMemo(() => new Map(samples.map(sample => [sample.processId,sample])),[samples])
  const failures = useMemo(() => new Set(samples.filter(s => s.errors.length).map(s => s.processId)),[samples])
  const failed = failures.size
  const retry = useMemo(() => !running && failed ? retryPlan(task,samples,step) : undefined,[task,samples,running,failed,step])
  const comparison = useMemo(() => latest.original && !inProgress(latest)
    ? retryComparison(latest.original.samples,latest.samples) : undefined,[latest])
  const groups = comparison?.groups
  const shown = filter === 'all' ? undefined : filter === 'failed' ? failures : groups?.[filter]
  const summary = (samples.length - failed) + ' passed · ' + failed + ' failed'
  const progress = (pending ? 'Stopping' : 'Running') + ' · ' + samples.length + ' of ' + processes.length + ' complete'
  const status = running ? progress + (failed ? ' · ' + failed + ' failed' : '') :
    state === 'completed' ? summary : (state === 'stopped' ? 'Stopped · ' : 'Interrupted · ') + summary +
      (samples.length < processes.length ? ' · ' + (processes.length - samples.length) + ' unfinished' : '')
  const term = query.trim().toLowerCase()
  const matches = useMemo(() => processes.filter(spec => {
    const sample = byId.get(spec.id)
    if (shown && !shown.has(spec.id)) return false
    return !term || identities.get(spec.id)?.name.toLowerCase().includes(term) ||
      sample?.errors.some(message => message.toLowerCase().includes(term))
  }),[processes,byId,term,identities,shown])
  const index = Math.max(term ? 0 : -1,matches.findIndex(spec => spec.id === target))
  const current = matches[index]?.id
  function reveal(focus = false) {
    const area = body.current
    const row = area?.querySelector<HTMLElement>('section[aria-current=true]')
    if (!row || !area) return
    if (focus) row.focus({preventScroll:true})
    // Keep the process name in view unless the matching error is in a result taller than the panel.
    const issue = term && row.offsetHeight > area.clientHeight &&
      [...row.querySelectorAll<HTMLElement>('.issue>.grow')].find(el => el.textContent?.toLowerCase().includes(term))
    const anchor = issue || row
    anchor.scrollIntoView({block:anchor.offsetHeight > area.clientHeight ? 'start' : 'nearest'})
  }
  useLayoutEffect(() => { if (current) reveal() },[current,term,original,filter])
  function find(value: string) {
    setQuery(value)
    setTarget(undefined)
  }
  function move(by: number) {
    if (!matches.length) return
    const start = index < 0 && by < 0 ? 0 : index
    const next = matches[(start + by + matches.length) % matches.length].id
    if (next === current) reveal()
    setTarget(next)
  }
  function showResults(next: ResultFilter) {
    setFilter(next)
    setTarget(undefined)
    body.current?.scrollTo(0,0)
  }
  function changeButton(change: Change, text: string) {
    if (!groups?.[change].size) return null
    return <button type="button" aria-pressed={filter===change} className={change}
      title={change === 'missing' ? 'Find original failures without a completed retry' : 'Show only these processes'}
      onClick={() => {
        if (change === 'missing') { showOriginal(true); compare(false) }
        showResults(filter===change ? 'all' : change)
      }}>{text}</button>
  }
  function switchResults(first: boolean) {
    showOriginal(first)
    setFilter('all')
    body.current?.scrollTo(0,0)
    compare(false)
  }
  function start(plan?: RetryPlan) {
    if (!repeat) return
    heading.current?.focus()
    setReview(undefined)
    find('')
    switchResults(false)
    repeat(plan)
  }
  return <Modal title="Run once" subtitle={step ? samplePhase(step)+' · '+task.name : task.name} className="once-dialog" width={760}
    close={() => review ? setReview(undefined) : running ? stop(true) : close()}
    navigation={latest.original && <nav aria-label="Temporary results">
      <Button size="sm" look="quiet" disabled={running} aria-pressed={original}
        onClick={() => !original && switchResults(true)}>Original results</Button>
      <Button size="sm" look="quiet" aria-pressed={!original}
        onClick={() => original && switchResults(false)}>Retry results</Button>
    </nav>}
    footer={<><span className="muted grow">{running ? 'Closing stops the run.' : 'Closing or rerunning the full selection clears these results.'}</span>
      {running ? <Button look="danger" disabled={pending} onClick={() => {
        heading.current?.focus()
        stop(false)
      }}><Square size={13} fill="currentColor"/>Stop</Button> : <>
        {retry && <Button icon={ListChecks} disabled={!repeat} aria-haspopup="dialog"
          title="Review all failures from this attempt and any required output reference before running"
          onClick={() => setReview(retry)}>Review retry</Button>}
        <Button icon={RotateCw} disabled={!repeat} title="Run the full original selection once, including those that passed"
          onKeyDown={ignoreRepeat} onClick={() => start()}>Run selection again</Button>
        <Button look="primary" onClick={close}>{fromSample ? 'Back to sample' : 'Back to task'}</Button>
      </>}</>}>
    <div className="once-status row">
      <h3 role="status" tabIndex={-1} ref={heading} className="grow">{status}</h3>
      {running && processes.length > 1 && <Button size="sm" icon={LocateFixed} disabled={!check.active || pending}
        title="Show the running process and clear result filters" onClick={() => {
          setFilter('all')
          setQuery('')
          setTarget(check.active)
          if (current === check.active) reveal()
        }}>Show running</Button>}
      {!running && samples.length > 1 && <Button size="sm" icon={ArrowLeftRight} aria-pressed={comparing}
        onClick={() => { compare(!comparing); body.current?.scrollTo(0,0) }}>Compare output</Button>}
      {failed > 0 && processes.length > 1 && <Button size="sm" icon={ListFilter} aria-pressed={filter==='failed'}
        onClick={() => showResults(filter==='failed' ? 'all' : 'failed')}>Failures only</Button>}
    </div>
    {identities.size > 1 && <div className="once-find row" role="search" aria-label="Run once results">
      <div className="search-field">
        <Search size={15} aria-hidden/>
        <input ref={search} type="search" aria-label="Find results" aria-keyshortcuts="Control+F Meta+F"
          placeholder="Find a process or error" value={query} spellCheck={false} autoComplete="off"
          title="Enter for next, Shift+Enter for previous" onChange={e => find(e.target.value)} onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape' && query) { e.preventDefault(); find('') }
            if (e.key === 'Enter') { e.preventDefault(); move(e.shiftKey ? -1 : 1) }
          }}/>
      </div>
      <span aria-live="polite">{!matches.length ? 'No matches' : index < 0 ? label(matches.length,'process','processes') :
        (index+1) + ' of ' + matches.length}</span>
      <IconButton icon={ChevronUp} label="Previous matching result" disabled={!matches.length} onClick={() => move(-1)}/>
      <IconButton icon={ChevronDown} label="Next matching result" disabled={!matches.length} onClick={() => move(1)}/>
      <IconButton icon={CornerDownRight} label="Focus result" disabled={!current} onClick={() => reveal(true)}/>
    </div>}
    {/* Reserve room for output so the Stop button stays put as samples arrive. */}
    <div className="modal-body" ref={body} style={running ? { height: 90 + processes.length * 70 } : undefined}>
      <p>{step && <strong>{samplePhase(step)} only. </strong>}
        {!originalCount ? step ? 'Each process runs once with real input and checks.' : description(task) : processes.length===originalCount
        ? 'This retry covers the full original selection.'
        : 'This retry covers ' + processes.length + ' of ' + originalCount + ' originally selected processes.'}
        {!original && latest.referenceOnly && ' Matches first process has no other output to compare.'}
        {' '}No history entry or retained output files.</p>
      {groups && <div className="once-changes" role="group" aria-label="Latest retry compared with original">
        <strong>Latest retry</strong>
        {changeButton('recovered',groups.recovered.size + ' now passing')}
        {changeButton('persistent',groups.persistent.size + ' still failing')}
        {changeButton('regressed',label(groups.regressed.size,'new failure'))}
        {changeButton('missing',groups.missing.size + ' without a retry result')}
      </div>}
      {retry && filter!=='all' && filter!=='failed' &&
        <p className="hint">Review retry includes every failed process from this attempt, even when hidden.</p>}
      {check.error && <div role="alert" className="issue">{check.error}</div>}
      {!!samples.length && !previews && <p>Output previews are off. Failed checks may include snippets.</p>}
      {comparing && <CompareOutput previews={previews} entries={processes.flatMap((spec,i) => {
        const sample = byId.get(spec.id)
        return sample ? [{ spec, sample, position:identities.get(spec.id)?.position ?? i+1 }] : []
      })}/>}
      {processes.map(spec => {
        const sample = byId.get(spec.id)
        const failure = !!sample?.errors.length
        return <ProcessResult key={original + ':' + spec.id} spec={spec} sample={sample} active={check.active === spec.id}
          name={identities.get(spec.id)?.name ?? spec.name} current={current===spec.id} original={original}
          pair={comparison?.pairs.get(spec.id)} comparePreviews={!!latest.original?.previews && latest.previews}
          running={running} interrupted={state==='interrupted'} previews={!!sample && previews} hidden={!!shown && !shown.has(spec.id)}
          edit={!running && failure ? edit : undefined}/>
      })}
    </div>
    {review && <Suspense fallback={<div className="overlay" role="status" aria-label="Opening retry review"/>}>
      <CommandReview mode="retry" {...review} step={step} replacing={!!latest.original} windows={windows} paths={paths}
        close={() => setReview(undefined)} confirm={() => start(review)} starting={!repeat}/>
    </Suspense>}
  </Modal>
}

export function RunOnce({ task, disabled, edit, windows, paths, review }: Platform & {
  task: Task; disabled: boolean; edit?: (spec: ProcessSpec) => void
  review?: { sample?:RunStep; previews:boolean; close:()=>void }
}) {
  const [check, set] = useState<Attempt>()
  const closing = useRef(false)
  const close = () => review ? review.close() : set(undefined)
  async function run(plan?: RetryPlan, step=check?.step) {
    if (disabled || (check && inProgress(check))) return
    closing.current = false
    // Keep one full selection and one retry separate. Never mix samples between attempts.
    const first = check?.original ?? check
    const target = plan?.task ?? first?.task ?? task
    set({ task:target, step, original:plan ? first : undefined, referenceOnly:!!plan?.reference && !plan.compares,
      state:'running', samples:[], previews:false })
    try {
      const result = await api.runOnce(target, event => set(current => {
        if (!current) return
        if ('active' in event) return { ...current, active: event.active.processId }
        return { ...current, active: undefined, samples: [...current.samples, event.sample], previews: event.previews }
      }),step)
      if (closing.current) close()
      else set(current => current && { ...current, ...result })
    } catch (error) {
      set(current => current && { ...current, state: 'interrupted', error: describeError(error) })
    }
  }
  function stop(dismiss: boolean) {
    if (!check || !inProgress(check) || check.state === 'closing') return
    closing.current = dismiss
    set(current => current && { ...current, state: dismiss ? 'closing' : 'stopping' })
    if (check.state === 'stopping') return
    void api.stop().catch(error => {
      closing.current = false
      set(current => current && (current.state === 'stopping' || current.state === 'closing')
        ? { ...current, state: 'running', error: describeError(error) } : current)
    })
  }
  const results = check && <Results latest={check} windows={windows} paths={paths} stop={stop} close={close} fromSample={!!review?.sample}
    repeat={disabled ? undefined : run} edit={disabled || !edit ? undefined : spec => { if (!review) set(undefined); edit(spec) }}/>
  if (review) return results ?? <Suspense fallback={<div className="overlay" role="status" aria-label="Opening trial review"/>}>
    <IterationReview {...{task,windows,paths,disabled}} {...review} confirm={step=>run(undefined,step)}/>
  </Suspense>
  return <div className="once-action">
    <Button icon={Play} size="lg" disabled={disabled || !!check} aria-describedby="once-hint" aria-haspopup="dialog"
      onKeyDown={ignoreRepeat} onClick={() => run()}>Run once</Button>
    <span role="tooltip" id="once-hint">{description(task)} No history entry or retained output files.</span>
    {results}
  </div>
}
