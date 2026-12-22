import { useEffect, useState } from 'react'
import { CircleAlert, CircleCheck, LoaderCircle, Play, Square } from 'lucide-react'
import { describeError, selected, type ProcessSpec, type RunInfo, type Sample, type Task } from '../shared/model'
import { amount, api, Button, Dot, elapsed, Modal } from './kit'
import './run-once.css'

type Check = {
  state: RunInfo['state'] | 'stopping' | 'closing'
  active?: string
  samples: Sample[]
  previews: boolean
  error?: string
}

function description(task: Task) {
  const cycling = task.variables.some(v => v.cycle) ? ' Cycling variables use their first value.' : ''
  return 'Each selected command runs once with real input and checks, without warmups.' + cycling +
    ' Commands and validators can change files.'
}

function errorMessage(error: unknown) {
  return describeError(error).replace(/^Error invoking remote method '[^']+': Error: /,'')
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

function Results({ task, check, stop, close }: { task: Task; check: Check; stop: (dismiss: boolean) => void; close: () => void }) {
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

  const { samples, state, previews } = check
  const pending = state === 'stopping' || state === 'closing'
  const running = state === 'running' || pending
  const processes = selected(task)
  const failed = samples.filter(s => s.errors.length).length
  const summary = (samples.length - failed) + ' passed · ' + failed + ' failed'
  const progress = (pending ? 'Stopping' : 'Running') + ' · ' + samples.length + ' of ' + processes.length + ' complete'
  const status = running ? progress + (failed ? ' · ' + failed + ' failed' : '') :
    state === 'completed' ? summary : (state === 'stopped' ? 'Stopped · ' : 'Interrupted · ') + summary
  return <Modal title="Run once" subtitle={task.name} className="once-dialog" width={630}
    close={() => running ? stop(true) : close()}
    footer={<><span className="muted">{running ? 'Closing stops the run.' : 'Closing discards these results.'} No history entry or output copies.</span><span className="grow"/>
      {running ? <Button look="danger" disabled={pending} onClick={() => stop(false)}><Square size={13} fill="currentColor"/>Stop</Button>
        : <Button look="primary" onClick={close}>Back to task</Button>}</>}>
    {/* Reserve room for output so the Stop button stays put as samples arrive. */}
    <div className="modal-body" style={running ? { height: 122 + processes.length * 70 } : undefined}>
      <p>{description(task)}</p>
      <h3 role="status">{status}</h3>
      {check.error && <div role="alert" className="issue">{check.error}</div>}
      {!!samples.length && !previews && <p>Output previews are off. Failed checks may include snippets.</p>}
      {processes.map(spec => {
        const sample = samples.find(s => s.processId === spec.id)
        const active = check.active === spec.id
        return <section key={spec.id} aria-label={spec.name}>
          <div className="row">
            <Dot color={spec.color}/><strong className="grow">{spec.name}</strong>
            {sample ? <Outcome sample={sample}/>
              : active && running ? <span className="status"><LoaderCircle className="spin" size={15}/>Running</span>
              : <span className="muted">{running ? 'Queued' : active ? 'Stopped' : 'Not run'}</span>}
          </div>
          {sample?.errors.map((message,i) => <div key={i} className="issue">{message}</div>)}
          {sample && <Output sample={sample} spec={spec} previews={previews}/>}
        </section>
      })}
    </div>
  </Modal>
}

export function RunOnce({ task, disabled }: { task: Task; disabled: boolean }) {
  const [check, set] = useState<Check>()
  async function run() {
    if (disabled || check) return
    set({ state: 'running', samples: [], previews: false })
    try {
      const result = await api.runOnce(task, event => set(current => {
        if (!current) return
        if ('active' in event) return { ...current, active: event.active.processId }
        return { ...current, active: undefined, samples: [...current.samples, event.sample], previews: event.previews }
      }))
      set(current => current && current.state !== 'closing' ? { ...current, ...result } : undefined)
    } catch (error) {
      set(current => current && { ...current, state: 'interrupted', error: errorMessage(error) })
    }
  }
  function stop(dismiss: boolean) {
    if (check?.state === 'closing') return
    set(current => current && { ...current, state: dismiss ? 'closing' : 'stopping' })
    void api.stop().catch(error => set(current => current && { ...current, state: 'running', error: errorMessage(error) }))
  }
  return <div className="once-action">
    <Button icon={Play} size="lg" disabled={disabled || !!check} aria-describedby="once-hint" aria-haspopup="dialog"
      onKeyDown={e => { if (e.repeat && e.key === 'Enter') e.preventDefault() }} onClick={run}>Run once</Button>
    <span role="tooltip" id="once-hint">{description(task)} No history entry or output copies.</span>
    {check && <Results task={task} check={check} stop={stop} close={() => set(undefined)}/>}
  </div>
}
