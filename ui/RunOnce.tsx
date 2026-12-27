import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, CircleAlert, CircleCheck, ListChecks, ListFilter, LoaderCircle, Pencil, Play, RotateCw, Square } from 'lucide-react'
import { describeError, selected, type BundledPaths, type ProcessSpec, type RunInfo, type Sample, type Task } from '../shared/model'
import { outputValue } from '../shared/outputComparison'
import { retryPlan, type RetryPlan } from '../shared/quickDiagnosis'
import { amount, api, Button, Dot, elapsed, Modal, Select } from './kit'
import { OutputComparison } from './OutputComparison'
import './run-once.css'

const CommandReview = lazy(async () => ({default:(await import('./CommandReview')).CommandReview}))

type Check = {
  task: Task
  state: RunInfo['state'] | 'stopping' | 'closing'
  active?: string
  samples: Sample[]
  previews: boolean
  error?: string
}
type Attempt = Check & { original?: Check; referenceOnly?: boolean }
type Platform = { windows?: boolean; paths?: BundledPaths }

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
  entries: { spec: ProcessSpec; sample: Sample }[]; previews: boolean
}) {
  const [source, setSource] = useState<keyof typeof sources>('result')
  const [left, setLeft] = useState(0)
  const [right, setRight] = useState(() => Math.max(1,entries.findIndex(item => item.sample.errors.length)))
  const options = Object.fromEntries(entries.map(({spec,sample},i) =>
    [i,(i+1) + ' · ' + spec.name + (sample.errors.length ? ' · Failed' : '')]))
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

function Output({ sample, spec, previews }: { sample: Sample; spec: ProcessSpec; previews: boolean }) {
  return <>{(['file','stdout','stderr'] as const).map(source => {
    const capture = sample[source]
    if (!capture || (!capture.bytes && source !== spec.output)) return null
    const name = source === 'file' ? 'Output file' : source
    const title = name + ' · ' + amount(capture.bytes) + (source === spec.output ? ' · Result' : '')
    if (!capture.bytes || !previews) return <span className="muted" key={source}>{title}</span>
    return <details key={source}>
      <summary tabIndex={0}>{title}{capture.binary && ' · Hexadecimal'}{capture.truncated && ' · First 4 KiB'}</summary>
      <pre>{capture.text}</pre>
    </details>
  })}</>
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

const ProcessResult = memo(function ProcessResult({ spec, sample, active, running, interrupted, previews, hidden, edit }: {
  spec: ProcessSpec; sample?: Sample; active: boolean; running: boolean; interrupted: boolean; previews: boolean; hidden: boolean
  edit?: (spec: ProcessSpec) => void
}) {
  return <section aria-label={spec.name} hidden={hidden}>
    <div className="row">
      <Dot color={spec.color}/><strong className="grow">{spec.name}</strong>
      {sample ? <Outcome sample={sample}/>
        : active && running ? <span className="status"><LoaderCircle className="spin" size={15}/>Running</span>
        : <span className="muted">{running ? 'Queued' : !active ? 'Not run' : interrupted ? 'Interrupted' : 'Stopped'}</span>}
      {edit && <Button size="sm" icon={Pencil} aria-label={'Edit process ' + spec.name} aria-haspopup="dialog"
        title="Close these temporary results and edit this process" onClick={() => edit(spec)}>Edit process</Button>}
    </div>
    {sample?.errors.map((message,i) => <div key={i} className="issue">{message}</div>)}
    {sample && <Output sample={sample} spec={spec} previews={previews}/>}
  </section>
})

function Results({ latest, stop, close, repeat, edit, windows, paths }: Platform & {
  latest: Attempt; stop: (dismiss: boolean) => void; close: () => void
  repeat?: (plan?: RetryPlan) => void; edit?: (spec: ProcessSpec) => void
}) {
  const [failuresOnly, filter] = useState(false)
  const [comparing, compare] = useState(false)
  const [original, showOriginal] = useState(false)
  const [review, setReview] = useState<RetryPlan>()
  const body = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // This dialog lives on the board, outside the app's editor and report overlays.
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) return
      if (e.key === 'Enter' || e.key === ' ') e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', shortcuts, true)
    return () => window.removeEventListener('keydown', shortcuts, true)
  }, [])

  const check = original && latest.original ? latest.original : latest
  const { task, samples, state, previews } = check
  const pending = state === 'stopping' || state === 'closing'
  const running = inProgress(check)
  const processes = selected(task)
  const originalCount = !original && latest.original ? selected(latest.original.task).length : 0
  const byId = new Map(samples.map(sample => [sample.processId,sample]))
  const failed = samples.filter(s => s.errors.length).length
  const retry = !running && failed ? retryPlan(task,samples) : undefined
  const summary = (samples.length - failed) + ' passed · ' + failed + ' failed'
  const progress = (pending ? 'Stopping' : 'Running') + ' · ' + samples.length + ' of ' + processes.length + ' complete'
  const status = running ? progress + (failed ? ' · ' + failed + ' failed' : '') :
    state === 'completed' ? summary : (state === 'stopped' ? 'Stopped · ' : 'Interrupted · ') + summary +
      (samples.length < processes.length ? ' · ' + (processes.length - samples.length) + ' unfinished' : '')
  function showFailures(only: boolean) {
    filter(only)
    body.current?.scrollTo(0,0)
  }
  function switchResults(first: boolean) {
    showOriginal(first)
    showFailures(false)
    compare(false)
  }
  function start(plan?: RetryPlan) {
    if (!repeat) return
    heading.current?.focus()
    setReview(undefined)
    switchResults(false)
    repeat(plan)
  }
  return <Modal title="Run once" subtitle={task.name} className="once-dialog" width={760}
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
          title="Review failed processes and any required output reference before running"
          onClick={() => setReview(retry)}>Review retry</Button>}
        <Button icon={RotateCw} disabled={!repeat} title="Run the full original selection once, including those that passed"
          onKeyDown={ignoreRepeat} onClick={() => start()}>Run selection again</Button>
        <Button look="primary" onClick={close}>Back to task</Button>
      </>}</>}>
    <div className="once-status row">
      <h3 role="status" tabIndex={-1} ref={heading} className="grow">{status}</h3>
      {!running && samples.length > 1 && <Button size="sm" icon={ArrowLeftRight} aria-pressed={comparing}
        onClick={() => { compare(!comparing); body.current?.scrollTo(0,0) }}>Compare output</Button>}
      {failed > 0 && processes.length > 1 && <Button size="sm" icon={ListFilter} aria-pressed={failuresOnly}
        onClick={() => showFailures(!failuresOnly)}>Failures only</Button>}
    </div>
    {/* Reserve room for output so the Stop button stays put as samples arrive. */}
    <div className="modal-body" ref={body} style={running ? { height: 90 + processes.length * 70 } : undefined}>
      <p>{!originalCount ? description(task) : processes.length===originalCount
        ? 'This retry covers the full original selection.'
        : 'This retry covers ' + processes.length + ' of ' + originalCount + ' originally selected processes.'}
        {!original && latest.referenceOnly && ' Matches first process has no other output to compare.'}
        {' '}No history entry or output copies.</p>
      {check.error && <div role="alert" className="issue">{check.error}</div>}
      {!!samples.length && !previews && <p>Output previews are off. Failed checks may include snippets.</p>}
      {comparing && <CompareOutput previews={previews} entries={processes.flatMap(spec => {
        const sample = byId.get(spec.id)
        return sample ? [{ spec, sample }] : []
      })}/>}
      {processes.map(spec => {
        const sample = byId.get(spec.id)
        const failure = !!sample?.errors.length
        return <ProcessResult key={original + ':' + spec.id} spec={spec} sample={sample} active={check.active === spec.id}
          running={running} interrupted={state==='interrupted'} previews={!!sample && previews} hidden={failuresOnly && !failure}
          edit={!running && failure ? edit : undefined}/>
      })}
    </div>
    {review && <Suspense fallback={<div className="overlay" role="status" aria-label="Opening retry review"/>}>
      <CommandReview mode="retry" {...review} replacing={!!latest.original} windows={!!windows} paths={paths}
        close={() => setReview(undefined)} confirm={() => start(review)} starting={!repeat}/>
    </Suspense>}
  </Modal>
}

export function RunOnce({ task, disabled, edit, windows, paths }: Platform & {
  task: Task; disabled: boolean; edit: (spec: ProcessSpec) => void
}) {
  const [check, set] = useState<Attempt>()
  async function run(plan?: RetryPlan) {
    if (disabled || (check && inProgress(check))) return
    // Keep one full selection and one retry separate. Never mix samples between attempts.
    const first = check?.original ?? check
    const target = plan?.task ?? first?.task ?? task
    set({ task:target, original:plan ? first : undefined, referenceOnly:!!plan?.reference && !plan.compares,
      state:'running', samples:[], previews:false })
    try {
      const result = await api.runOnce(target, event => set(current => {
        if (!current) return
        if ('active' in event) return { ...current, active: event.active.processId }
        return { ...current, active: undefined, samples: [...current.samples, event.sample], previews: event.previews }
      }))
      set(current => current && current.state !== 'closing' ? { ...current, ...result } : undefined)
    } catch (error) {
      set(current => current && { ...current, state: 'interrupted', error: describeError(error) })
    }
  }
  function stop(dismiss: boolean) {
    if (!check || !inProgress(check) || check.state === 'closing') return
    set(current => current && { ...current, state: dismiss ? 'closing' : 'stopping' })
    if (check.state === 'stopping') return
    void api.stop().catch(error => set(current => current && (current.state === 'stopping' || current.state === 'closing')
      ? { ...current, state: 'running', error: describeError(error) } : current))
  }
  return <div className="once-action">
    <Button icon={Play} size="lg" disabled={disabled || !!check} aria-describedby="once-hint" aria-haspopup="dialog"
      onKeyDown={ignoreRepeat} onClick={() => run()}>Run once</Button>
    <span role="tooltip" id="once-hint">{description(task)} No history entry or output copies.</span>
    {check && <Results latest={check} windows={windows} paths={paths} stop={stop} close={() => set(undefined)}
      repeat={disabled ? undefined : run} edit={disabled ? undefined : spec => { set(undefined); edit(spec) }}/>}
  </div>
}
