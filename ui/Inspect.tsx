import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Copy, FolderOpen, Pencil, TriangleAlert } from 'lucide-react'
import { variableValue, type Capture, type ProcessSpec, type Run, type Sample } from '../shared/model'
import { commandLinks } from '../shared/command'
import { ProcessPreview } from './ProcessIO'
import { catalog, metric, MiB, summarize, type Metric } from '../shared/stats'
import { amount, api, Button, dateTime, Disclosure, Dot, fmt, IconButton, label, lineColor, Modal, Select } from './kit'
import { metricLabel } from './Chart'

function Result({ value, preview }: { value: Capture | null; preview: boolean }) {
  if (!value) return <div className="note">No data captured.</div>
  return <div className="capture">
    <div className="capture-meta">{amount(value.bytes)}{value.binary && ' · Hexadecimal'}{value.truncated && preview && ' · First 4 KiB'}</div>
    <pre>{!value.bytes ? 'Empty' : !preview ? 'Previews disabled for this run.' : value.text}</pre>
    <div className="digest"><span>SHA-256</span><code>{value.sha256}</code></div>
  </div>
}

function Statistics({ samples, task }: { samples: Sample[]; task: Run['task'] }) {
  const choices = catalog(task.measurements)
  const [key, setKey] = useState<Metric>('time')
  const stat = useMemo(() => summarize(samples, key, task.options.units), [samples, key, task.options.units])
  return <section className="statistics">
    <h3>Run statistics</h3>
    <Select label="Statistics metric" value={key} set={setKey} options={Object.fromEntries(Object.entries(choices).map(([k,value]) => [k, value.name])) as Record<Metric, string>}/>
    {stat ? <>
      <div className="stat-mean"><span>Mean</span><b>{fmt(stat.mean)} <small>{choices[key].unit}</small></b></div>
      <dl>{([['Median',stat.median],['95th percentile',stat.p95],['Minimum',stat.min],['Maximum',stat.max],
        ['Std. deviation',stat.sd],['Variation',stat.cv],['Samples',stat.count]] as const).map(([name,v]) =>
        <div key={name}><dt>{name}</dt><dd>{v === null ? '—' : name === 'Samples' ? v : name === 'Variation' ? fmt(v) + '%' : metricLabel(v,choices[key])}</dd></div>)}</dl>
      <p className="hint">Statistics include only successful measured iterations, regardless of the sample filter.</p>
    </> : <p className="note">No successful measurements for this metric.</p>}
  </section>
}

function sampleName(s: Sample) {
  return (s.warmup ? 'Warmup ' : 'Iteration ') + s.iteration + (s.errors.length ? ' · Failed' : '')
}
function sampleTime(s: Sample) {
  return sampleName(s) + ' · ' + (s.wallMs === null ? 'No time recorded' : fmt(s.wallMs, 3) + ' ms')
}

// Keep each bar large enough to select even in a report with thousands of executions.
function SampleTimeline({ entries, index, choose, color }: {
  entries: Sample[]; index: number; choose: (sample: Sample) => void; color: string
}) {
  const pageSize = 32
  const start = Math.floor(index / pageSize) * pageSize
  const visible = entries.slice(start, start + pageSize)
  const max = Math.max(...visible.map(s => s.wallMs ?? 0))
  return <div className="timeline" style={lineColor(color)}>
    <div className="timeline-bars" role="slider" tabIndex={0} aria-label="Execution time by sample"
      aria-valuemin={1} aria-valuemax={entries.length} aria-valuenow={index + 1} aria-valuetext={sampleTime(entries[index])}
      onKeyDown={event => {
        const keys: Record<string, number> = {
          ArrowLeft:index - 1, ArrowRight:index + 1, ArrowDown:index - 1, ArrowUp:index + 1,
          Home:0, End:entries.length - 1, PageUp:index + pageSize, PageDown:index - pageSize
        }
        if (!Object.hasOwn(keys,event.key)) return
        event.preventDefault()
        choose(entries[Math.min(entries.length - 1, Math.max(0, keys[event.key]))])
      }}>
      {visible.map((s, i) => <span key={i} title={sampleTime(s)} onClick={() => choose(s)}
        className={[s.warmup ? 'warmup' : '', s.errors.length ? 'failed' : '', start + i === index ? 'current' : ''].join(' ')}>
        <i style={{height:(max && s.wallMs ? s.wallMs / max * 100 : 0) + '%'}}/>
      </span>)}
    </div>
    <div className="timeline-caption">
      <span>Execution time</span>
      {visible.some(s=>s.warmup) && <span className="warmup-key">Warmup</span>}
      {visible.some(s=>s.errors.length) && <span className="failed-key">Failed</span>}
      <span className="grow"/>
      <span>{start + 1}{visible.length > 1 && '–' + (start + visible.length)} of {entries.length}</span>
    </div>
  </div>
}

function SampleDetail({ sample: s, p, run, openArtifacts }: { sample: Sample; p: ProcessSpec; run: Run; openArtifacts: () => void }) {
  const [source, setSource] = useState(p.output)
  const [copyState, setCopyState] = useState('Copy')
  const capture = source === 'exit' ? null : s[source]
  const result = source === 'exit' ? String(s.code ?? '—') : capture?.text ?? ''
  const details = [
    ['Time',s.wallMs === null ? '—' : fmt(s.wallMs,3) + ' ms'],
    ['Peak memory',s.rss ? fmt(s.rss / MiB) + ' MiB' : '—'],
    ['CPU usage',metric(s, 'cpu') === null ? '—' : fmt(metric(s,'cpu'),1) + '%'],
    ['Exit code',s.signal || s.code || (s.code === 0 ? '0' : '—')],
    ['User CPU',s.userMs == null ? '—' : fmt(s.userMs,3) + ' ms'],
    ['Kernel CPU',s.systemMs == null ? '—' : fmt(s.systemMs,3) + ' ms'],
    ['Page faults',s.faults ?? '—'], ['Context switches',s.switches ?? '—'],
    ...(run.task.measurements || []).map(m => [m.name,s.reported?.[m.id] == null ? '—' : fmt(s.reported[m.id]) + ' ' + m.unit])
  ]
  return <div className="sample-detail">
    <div className="sample-title"><span className={`status ${s.errors.length ? 'red' : 'good'}`}>
      {s.errors.length ? <><CircleAlert size={15}/>Failed</> : <><CircleCheck size={15}/>Passed</>}</span>
      <span className="muted">{dateTime(s.startedAt, true)}</span>
      {s.artifact && !run.filesUnavailable && <Button look="quiet" size="sm" icon={FolderOpen} onClick={openArtifacts}>Output files</Button>}
    </div>
    {s.artifact && run.filesUnavailable && <p className="hint">Full output files aren’t part of an imported JSON report. Restore the original workspace backup to access them.</p>}
    {s.errors.map((error, i) => <div key={i} className="issue"><TriangleAlert size={16}/><span>{error}</span></div>)}
    {run.task.variables.length > 0 && <div className="sample-values">
      {run.task.variables.map(pair => <span key={pair.key}>{pair.key} = <code>{variableValue(pair,s.iteration)}</code></span>)}
    </div>}
    <div className="stat-grid">{details.map(([key,v]) => <div key={key}><span>{key}</span><b>{v}</b></div>)}</div>
    <div className="output-tabs">{(['stdout','stderr','file','exit'] as const).filter(kind => kind !== 'file' || p.output === 'file').map(kind =>
      <button key={kind} onClick={() => setSource(kind)} className={kind === source ? 'active' : ''}>
        {kind === 'exit' ? 'Exit code' : kind === 'file' ? 'Output file' : kind}{kind === p.output && <small>Result</small>}
      </button>)}
      <span className="grow"/>
      {result && <Button size="sm" look="quiet" icon={Copy} onClick={async () => {
        try { await navigator.clipboard.writeText(result); setCopyState('Copied') } catch { setCopyState('Unavailable') }
        setTimeout(() => setCopyState('Copy'), 1500)
      }}>{copyState}</Button>}
    </div>
    {source === 'exit' ? <pre>{result}</pre> : <Result value={capture} preview={run.previews}/>}
  </div>
}

export function Inspector({ run, spec, initial, close, edit, notify }: {
  run: Run; spec: ProcessSpec; initial?: Sample; close: () => void; edit?: () => void; notify: (e: unknown) => void
}) {
  const samples = useMemo(() => run.samples.filter(s => s.processId === spec.id), [spec.id, run.samples])
  const [filter, setFilter] = useState<'all' | 'measured' | 'warmup' | 'failed'>('all')
  const [chosen, set] = useState(initial || samples.find(s => s.errors.length) || samples.find(s => !s.warmup) || samples[0])
  const entries = samples.filter(s => filter === 'all' || (filter === 'warmup' ? s.warmup : filter === 'failed' ? s.errors.length : !s.warmup))
  const i = Math.max(0, entries.findIndex(s => s.iteration === chosen?.iteration && s.warmup === chosen?.warmup))
  const sample = entries[i]
  const windows = run.machine.platform.startsWith('Windows')
  const failed = samples.filter(s => s.errors.length)
  return <Modal className="inspection" width={1120} close={close} title={<><Dot color={spec.color}/><span className="ellipsis" title={spec.name}>{spec.name}</span></>}
    subtitle={run.name + ' · ' + (run.example ? 'Example run' : dateTime(run.startedAt, true))}
    footer={<><span className="muted">{label(samples.length,'execution')} · {label(failed.length,'error')}</span><span className="grow"/>
      {edit && <Button icon={Pencil} onClick={edit}>Edit process</Button>}<Button onClick={close}>Done</Button></>}>
    <div className="inspection-body">
      <Statistics task={run.task} samples={samples}/>
      <section className="modal-body form inspector" aria-label="Sample details">
        {failed.length > 0 && <button className="issue" onClick={() => { setFilter('failed'); set(failed[0]) }}><CircleAlert size={16}/>
          {label(failed.length, 'execution')} failed. View failed samples <ChevronRight size={15}/></button>}
        <div className="row sample-picker">
          <h3>Samples</h3><span className="grow"/>
          <Select label="Filter samples" value={filter} set={setFilter} options={{all:'All samples',measured:'Measured',warmup:'Warmups',failed:'Failures'}}/>
          <IconButton icon={ChevronLeft} label="Previous sample" onClick={() => set(entries[i-1])} disabled={i === 0}/>
          {entries.length > 0 && <Select label="Selected sample" value={String(i)} set={n => set(entries[+n])}
            options={Object.fromEntries(entries.map((s,i) => [String(i), sampleName(s)]))}/>}
          <IconButton icon={ChevronRight} label="Next sample" onClick={() => set(entries[i+1])} disabled={i+1 >= entries.length}/>
        </div>
        {sample ? <>
          <SampleTimeline entries={entries} index={i} choose={set} color={spec.color}/>
          <ProcessPreview task={run.task} spec={spec} sample={sample} windows={windows} links={commandLinks(spec,windows)}/>
          <SampleDetail sample={sample} p={spec} run={run} openArtifacts={() => {
            void api.openFolder('artifacts',run.id,run.samples.indexOf(sample)).catch(notify)
          }}/>
        </> : <p className="note">No samples match this filter.</p>}
        <Disclosure className="snapshot" title="Saved process configuration">{() => <pre>{JSON.stringify(spec,null,2)}</pre>}</Disclosure>
      </section>
    </div>
  </Modal>
}
