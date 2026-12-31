import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { ArrowLeftRight, ArrowUpRight, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Copy, FolderOpen, Pencil, Pin, PinOff, TriangleAlert } from 'lucide-react'
import { selected, variableReader, variableValue, type BundledPaths, type Capture, type Output, type Pair, type ProcessSpec, type Run, type RunStep, type Sample, type Task } from '../shared/model'
import { sampleTask } from '../shared/quickDiagnosis'
import { validStep } from '../shared/runPlan'
import { commandLinks } from '../shared/command'
import { samplePhase } from '../shared/failureReview'
import { processLabels } from '../shared/processLabels'
import { sampleFields } from '../shared/sampleSearch'
import { formatPreview, hasDigest, outputValue, pairOutputs } from '../shared/outputComparison'
import { OutputComparison } from './OutputComparison'
import { ProcessPreview } from './ProcessIO'
import { RunOnce } from './RunOnce'
import { useSampleFinder } from './SampleFinder'
import { catalog, metric, MiB, summarize, type Descriptor, type Metric } from '../shared/stats'
import { amount, api, Button, dateTime, Disclosure, Dot, fmt, IconButton, Json, label, lineColor, Modal, Select } from './kit'
import { metricLabel } from './Chart'

function CopyValue({ source, text, label }: { source: Capture | Sample; text: string; label: string }) {
  const [feedback, setFeedback] = useState<{ source: Capture | Sample; message: string }>()
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(undefined), 1500)
    return () => clearTimeout(timer)
  }, [feedback])
  const message = feedback?.source === source ? feedback.message : undefined
  return <Button size="sm" look="quiet" icon={Copy} title={label} aria-label={message ?? label} aria-live="polite" onClick={async () => {
    try { await api.copyText(text); setFeedback({source,message:'Copied'}) }
    catch { setFeedback({source,message:'Unavailable'}) }
  }}>{message ?? 'Copy'}</Button>
}

function Result({ value, preview }: { value: Capture | null; preview: boolean }) {
  const [formatted, setFormatted] = useState(false)
  const capture = useRef<HTMLDivElement>(null)
  const original = preview && typeof value?.text==='string' ? value.text : ''
  const expandable = !!value?.bytes && !!original && original.length <= (value.binary ? 8192 : 4096)
  const text = useMemo(() => expandable && formatted ? formatPreview(value) : undefined, [expandable,formatted,value])
  useLayoutEffect(() => {
    const area = capture.current
    if (area?.contains(document.activeElement)) area.querySelector('pre')?.scrollIntoView({block:'nearest'})
  }, [formatted])
  if (!value) return <div className="note">No data captured.</div>
  return <div ref={capture} className="capture">
    <div className="capture-meta">
      <span>{amount(value.bytes)}{value.binary && ' · Hexadecimal'}{value.truncated && preview && ' · First 4 KiB'}</span>
      {expandable && <Button look="quiet" size="sm" onClick={() => setFormatted(!formatted)}>
        {formatted ? 'Show original' : value.binary ? 'Show bytes' : 'Show escapes'}
      </Button>}
    </div>
    {expandable && formatted && <p className="hint">{text === undefined ? 'The saved preview is not valid hexadecimal.' :
      value.binary ? 'Bytes start at 1. Dots mark non-printable bytes. Copy keeps the original hex.' :
        'Spaces appear as \\u0020. Copy keeps the original text.'}</p>}
    <pre key={String(formatted)}>{value.bytes===0 ? 'Empty' : !preview ? 'Previews disabled for this run.' :
      text ?? (original || 'Preview unavailable.')}</pre>
    <div className="digest"><span>SHA-256</span>{hasDigest(value) ? <><code>{value.sha256}</code>
      <CopyValue source={value} text={value.sha256} label="Copy SHA-256"/></> : <span>Unavailable</span>}</div>
  </div>
}

type Reading = Descriptor & { key: Metric; units: number }
const Statistics = memo(function Statistics({ samples, choices, reading, setKey, jump }: {
  samples: Sample[]; choices: Record<Metric,Descriptor>; reading: Reading; setKey: (key: Metric) => void; jump: (sample: Sample) => void
}) {
  const {key,units} = reading
  const stat = summarize(samples, key, units)
  function value(name: string, v: number | null) {
    if (v === null || !Number.isFinite(v)) return '—'
    if (name === 'Samples') return v
    if (name === 'Variation') return fmt(v) + '%'
    const formatted = metricLabel(v,reading)
    if (name !== 'Minimum' && name !== 'Maximum') return formatted
    const action = 'Inspect ' + name.toLowerCase()
    return <button className="stat-jump" aria-label={action + ' · ' + formatted} title={action + ' · First matching iteration'}
      onClick={() => {
        const first = samples.find(s => !s.warmup && !s.errors.length && metric(s,key,units) === v)
        if (first) jump(first)
      }}><span>{formatted}</span><ArrowUpRight size={14}/></button>
  }
  return <section className="statistics">
    <h3>Run statistics</h3>
    <Select label="Statistics metric" value={key} set={setKey} options={Object.fromEntries(Object.entries(choices).map(([k,value]) => [k, value.name])) as Record<Metric, string>}/>
    {stat ? <>
      <div className="stat-mean"><span>Mean</span><b>{Number.isFinite(stat.mean) ? <>{fmt(stat.mean)} <small>{choices[key].unit}</small></> : '—'}</b></div>
      <dl>{([['Median',stat.median],['95th percentile',stat.p95],['Minimum',stat.min],['Maximum',stat.max],
        ['Std. deviation',stat.sd],['Variation',stat.cv],['Samples',stat.count]] as const).map(([name,v]) =>
        <div key={name}><dt>{name}</dt><dd>{value(name,v)}</dd></div>)}</dl>
      <p className="hint">Statistics include only successful measured iterations, regardless of the sample filter.</p>
    </> : <p className="note">No successful measurements for this metric.</p>}
  </section>
})

function sampleName(s: Sample) {
  return samplePhase(s) + (s.errors.length ? ' · Failed' : '')
}
function SamplePicker({ entries, index, choose, color, children, reading, slider }: {
  entries: Sample[]; index: number; choose: (sample: Sample) => void; color: string; children: ReactNode
  reading: Reading; slider: Ref<HTMLDivElement>
}) {
  // The list and timeline share a page. Keyboard navigation spans the whole filter.
  const pageSize = 32
  const start = index - index % pageSize
  const visible = useMemo(() => entries.slice(start, start + pageSize), [entries, start])
  const bars = useMemo(() => {
    const values = visible.map(s => metric(s,reading.key,reading.units))
    // Normalize first so a custom metric spanning ±MAX_VALUE still has a finite range.
    const scale = Math.max(...values.map(v => Math.abs(v ?? 0))) || 1
    const scaled = values.map(v => (v ?? 0) / scale)
    const low = Math.min(0,...scaled), range = Math.max(0,...scaled) - low || 1
    const zero = -low / range
    const time = reading.key === 'time'
    const items = values.map((v,i) => {
      const value = v === null ? time ? 'No time recorded' : 'No reading' : metricLabel(v,reading,time ? 3 : 2)
      const bottom = zero + Math.min(0,scaled[i]) / range
      return { label:sampleName(visible[i]) + ' · ' + value, value, missing:v === null,
        style:{height:Math.abs(scaled[i]) / range * 100 + '%', bottom:'min(' + bottom * 100 + '%, 100% - 3px)'} }
    })
    return { items, zero }
  }, [visible,reading])
  const ranges = useMemo(() => {
    if (entries.length <= pageSize) return
    const options: Record<string, string> = {}
    for (let n = 0; n < entries.length; n += pageSize) {
      const page = entries.slice(n, n + pageSize)
      const first = page[0], last = page[page.length - 1]
      const from = samplePhase(first), to = samplePhase(last)
      const range = from === to ? from : from + '–' + (first.warmup === last.warmup ? last.iteration : to)
      const failures = page.filter(s => s.errors.length).length
      options[n] = range + (failures ? ' · ' + failures + ' failed' : '')
    }
    return options
  }, [entries])
  const rangePicker = useMemo(() => ranges &&
    <Select label="Sample range" value={String(start)} set={n => choose(entries[+n])} options={ranges}/>, [ranges, entries, start, choose])
  function navigate(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    // Up moves back in a list and forward on a slider.
    const up = event.target instanceof HTMLSelectElement ? -1 : 1
    const keys: Record<string, number> = {
      ArrowLeft:index - 1, ArrowRight:index + 1, ArrowDown:index - up, ArrowUp:index + up,
      Home:0, End:entries.length - 1, PageUp:index + up * pageSize, PageDown:index - up * pageSize
    }
    if (!Object.hasOwn(keys,event.key)) return
    event.preventDefault()
    choose(entries[Math.min(entries.length - 1, Math.max(0, keys[event.key]))])
  }
  return <>
    <div className="row sample-picker">
      <h3>Samples</h3>
      <div className="row">
        {children}
        {rangePicker}
        <div className="row" onKeyDown={navigate}>
          <IconButton icon={ChevronLeft} label="Previous sample" onClick={() => choose(entries[index-1])} disabled={index === 0}/>
          {visible.length > 0 && <Select label="Selected sample" value={String(index)} set={n => choose(entries[+n])}
            options={Object.fromEntries(visible.map((s,i) => [start + i, sampleName(s)]))}/>}
          <IconButton icon={ChevronRight} label="Next sample" onClick={() => choose(entries[index+1])} disabled={index+1 >= entries.length}/>
        </div>
      </div>
    </div>
    {visible.length > 0 && <div className="timeline" style={lineColor(color)}>
      <div className="timeline-bars" ref={slider} role="slider" tabIndex={0} aria-label={reading.name + ' by sample'}
        aria-valuemin={1} aria-valuemax={entries.length} aria-valuenow={index + 1} aria-valuetext={bars.items[index - start].label}
        onKeyDown={navigate}>
        {bars.zero > 0 && <div className="timeline-zero" style={{bottom:'calc(3px + (100% - 7px) * ' + bars.zero + ')'}}/>}
        {visible.map((s, i) => <span key={i} title={bars.items[i].label} onClick={() => choose(s)}
          className={[s.warmup ? 'warmup' : '', s.errors.length ? 'failed' : '', start + i === index ? 'current' : ''].join(' ')}>
          <i style={bars.items[i].style} className={bars.items[i].missing ? 'missing' : undefined}/>
        </span>)}
      </div>
      <div className="timeline-caption">
        <span className="ellipsis" title={bars.items[index-start].label}>{reading.name} · {bars.items[index-start].value}</span>
        {visible.some(s=>s.warmup) && <span className="warmup-key">Warmup</span>}
        {visible.some(s=>s.errors.length) && <span className="failed-key">Failed</span>}
        <span className="grow"/>
        <span>{start + 1}{visible.length > 1 && '–' + (start + visible.length)} of {entries.length}</span>
      </div>
    </div>}
  </>
}

function matchingInput(variables: Pair[], iteration: number) {
  const matches = variables.filter(v => v.cycle).map(v => {
    const read = variableReader(v), expected = read(iteration)
    return (s: Sample) => read(s.iteration) === expected
  })
  return (s: Sample) => matches.every(match => match(s))
}

type SampleView = { entries: Sample[]; index: number; choose: (s: Sample) => void; p: ProcessSpec; run: Run }
const sources = (spec: ProcessSpec) => (['stdout','stderr','file','exit'] as const).filter(key => key !== 'file' || spec.output === 'file')
type Pairing = {peer: string | Sample; output?: Output}

function CompareOutput({ entries, index, choose, p, run, source, pairing, set }: SampleView & {
  source: Output; pairing: Pairing; set: (next: Pairing) => void
}) {
  const panel = useRef<HTMLElement>(null)
  const choices = useMemo(() => {
    const list = selected(run.task)
    const labels=processLabels(list.map(p=>p.name),(name,n)=>name+' · Process '+n)
    const options = new Map(list.map((spec,i) => [spec.id,labels[i]]))
    const peers = list.filter(spec => spec.id !== p.id)
    return {peers, options:Object.fromEntries(peers.map(spec => [spec.id,options.get(spec.id) ?? spec.name])), name:options.get(p.id) ?? p.name}
  }, [run.task,p])
  const pinned = typeof pairing.peer === 'string' ? undefined : pairing.peer
  const sameInput = useMemo(() => pinned && matchingInput(run.task.variables,pinned.iteration), [pinned,run.task.variables])
  const peer = pinned ? p : choices.peers.find(spec => spec.id === pairing.peer) ?? choices.peers[0]
  // Result checks can legitimately compare one process's stdout with a different process's file.
  const target = pairing.output ?? (source === p.output && source !== 'exit' ? peer.output : source)
  const targets = sources(peer)
  const { matching, compared, differences } = useMemo(() =>
    pairOutputs(run.samples,pinned ?? peer.id,entries,source,target), [run.samples,pinned,peer.id,entries,source,target])
  const sample = entries[index], other = matching(sample)
  const previous = differences.findLast(i => i < index), next = differences.find(i => i > index)
  // An excerpt can grow after a jump. Leave the timeline in place when navigating from there.
  useLayoutEffect(() => {
    const area = panel.current
    if (area?.parentElement?.contains(document.activeElement)) area.scrollIntoView({block:'nearest'})
  }, [index,source,pinned,peer.id,target])
  return <section ref={panel} className="inspect-comparison" aria-label="Output comparison">
    <div className="row">
      {pinned ? <>
        <b className="row"><Pin size={14}/>Pinned · {sampleName(pinned)}</b>
        <Button size="sm" look="quiet" aria-disabled={sample === pinned}
          onClick={() => sample !== pinned && set({...pairing,peer:sample})}>Pin current instead</Button>
      </> : <>
        <span>Compare with</span>
        <Select label="Compare with process" value={peer.id} set={id => set({peer:id})} options={choices.options}/>
      </>}
      <Select<string> label="Compare with output" value={target} set={name => set({peer:pairing.peer,output:targets.find(k => k === name)})}
        options={Object.fromEntries(targets.map(k => [k,sampleFields[k] + (k === peer.output ? ' · Result' : '')]))}/>
    </div>
    <div className="row comparison-steps">
      <b aria-live="polite">{samplePhase(sample)}</b>
      <span>{label(differences.length,'difference')} · {compared} of {entries.length} comparable</span>
      <div className="row">
        <IconButton label="Previous difference" icon={ChevronLeft} aria-disabled={previous === undefined}
          onClick={() => previous !== undefined && choose(entries[previous])}/>
        <IconButton label="Next difference" icon={ChevronRight} aria-disabled={next === undefined}
          onClick={() => next !== undefined && choose(entries[next])}/>
      </div>
    </div>
    {pinned === sample && source === target ?
      <span>Choose another sample or jump to a difference to check for changes.</span> :
      other ? <>
      {sameInput && !sameInput(sample) && <span>Cycling variable values differ from the pinned sample.</span>}
      {!pinned && other.errors.length > 0 && <span className="red">The other process failed on this execution.</span>}
      <OutputComparison left={outputValue(sample,source)} right={outputValue(other,target)} previews={run.previews}
        leftLabel={(pinned ? samplePhase(sample) : choices.name) + ' · ' + sampleFields[source]}
        rightLabel={(pinned ? 'Pinned · ' + samplePhase(pinned) : choices.options[peer.id]) + ' · ' + sampleFields[target]}/>
    </> : <p className="hint" role="status">{other === null ? 'Several records match this execution. There is no unique comparison.' :
      run.state === 'running' ? 'The other sample has not arrived yet.' : 'The other process has no sample for this execution.'}</p>}
  </section>
}

function SampleDetail({ entries, index, choose, p, run, total, openArtifacts }: SampleView & {total: number; openArtifacts: () => void}) {
  const s = entries[index]
  const [source, setSource] = useState(p.output)
  const [pairing, compare] = useState<Pairing>()
  // Keep the pin and output tab when a search temporarily has no matches.
  if (!s) return <p className="note">No samples match this filter.</p>
  const pinned = typeof pairing?.peer === 'object'
  const firstPeer = run.task.processes.find(spec => spec.selected && spec.id !== p.id)
  const capture = source === 'exit' ? null : s[source]
  const result = source === 'exit' ? String(s.code ?? '') :
    run.previews && capture?.bytes && typeof capture.text==='string' ? capture.text : ''
  const details = [
    ['Time',s.wallMs === null ? '—' : fmt(s.wallMs,3) + ' ms'],
    ['Peak memory',s.rss === null ? '—' : fmt(s.rss / MiB) + ' MiB'],
    ['CPU usage',metric(s, 'cpu') === null ? '—' : fmt(metric(s,'cpu'),1) + '%'],
    ['Exit code',s.signal || s.code || (s.code === 0 ? '0' : '—')],
    ['User CPU',s.userMs == null ? '—' : fmt(s.userMs,3) + ' ms'],
    ['Kernel CPU',s.systemMs == null ? '—' : fmt(s.systemMs,3) + ' ms'],
    ['Page faults',s.faults ?? '—'], ['Context switches',s.switches ?? '—'],
    ...(run.task.measurements || []).map(m => {
      const value=metric(s,`output:${m.id}`)
      return [m.name,value===null ? '—' : fmt(value) + ' ' + m.unit]
    })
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
    <div className="output-tabs">{sources(p).map(kind =>
      <button key={kind} onClick={() => {
        if (pairing && source !== kind) compare({peer:pairing.peer})
        setSource(kind)
      }} className={kind === source ? 'active' : ''} aria-pressed={kind === source}>
        {sampleFields[kind]}{kind === p.output && <small>Result</small>}
      </button>)}
      <span className="grow"/>
      {firstPeer && <Button size="sm" look="quiet" icon={ArrowLeftRight} aria-expanded={!!pairing && !pinned}
        title="Compare with another process at this iteration"
        onClick={() => compare(pairing && !pinned ? undefined : {peer:firstPeer.id})}>Compare output</Button>}
      {total > 1 && <Button size="sm" look="quiet" icon={pinned ? PinOff : Pin} aria-expanded={pinned}
        title={pinned ? 'End the comparison' : 'Compare other executions of this process with this sample'}
        onClick={() => compare(pinned ? undefined : {peer:s})}>{pinned ? 'Unpin sample' : 'Pin sample'}</Button>}
      {result && <CopyValue source={capture ?? s} text={result} label={capture?.truncated ? 'Copy preview' : 'Copy'}/>}
    </div>
    {pairing && <CompareOutput {...{entries,index,choose,p,run,source,pairing}} set={compare}/>}
    {source === 'exit' ? <pre>{result || '—'}</pre> : <Result value={capture} preview={run.previews}/>}
  </div>
}

export function Inspector({ run, spec, initial, initialMetric = 'time', close, edit, notify, trial }: {
  run: Run; spec: ProcessSpec; initial?: Sample; initialMetric?: Metric; close: () => void; edit?: () => void; notify: (e: unknown) => void
  trial?:{windows:boolean; paths:BundledPaths; previews:boolean}
}) {
  const [review,setReview] = useState<{task:Task; step:RunStep}>()
  const [key, setKey] = useState(initialMetric)
  const choices = useMemo(() => catalog(run.task.measurements), [run.task.measurements])
  const units = run.task.options.units
  const reading = useMemo(() => ({...choices[key], key, units}), [choices,key,units])
  const slider = useRef<HTMLDivElement>(null)
  const groups = useMemo(() => {
    const all = run.samples.filter(s => s.processId === spec.id)
    return { all, measured:all.filter(s => !s.warmup), warmup:all.filter(s => s.warmup), failed:all.filter(s => s.errors.length) }
  }, [spec.id, run.samples])
  const { all:samples, failed, measured } = groups
  const [filter, setFilter] = useState<keyof typeof groups>('all')
  const [input, setInput] = useState<number>()
  // A recovered journal may contain several records for the same iteration.
  const [chosen, set] = useState(initial ?? failed[0] ?? measured[0] ?? samples[0])
  const filtered = useMemo(() => {
    if (input === undefined) return groups[filter]
    return groups[filter].filter(matchingInput(run.task.variables,input))
  }, [groups,filter,input,run.task.variables])
  const { entries, index:i, sample, button, panel, clear } = useSampleFinder(filtered,chosen,set,run.previews,spec.output === 'file')
  const jump = useCallback((s: Sample) => {
    setFilter('all')
    setInput(undefined)
    clear()
    set(s)
    // A filter with no matches has no timeline until the selection renders.
    requestAnimationFrame(() => slider.current?.focus())
  }, [clear])
  const windows = run.machine.platform.startsWith('Windows')
  const links = useMemo(()=>commandLinks(spec,windows),[spec,windows])
  function reviewSample() {
    if (!sample || !validStep(sample,run.task.options)) return
    const task=sampleTask(run,sample.processId)
    if (task) setReview({task,step:{iteration:sample.iteration,warmup:sample.warmup}})
  }
  return <Modal className="inspection" width={1120} close={close} title={<><Dot color={spec.color}/><span className="ellipsis" title={spec.name}>{spec.name}</span></>}
    subtitle={run.name + ' · ' + (run.example ? 'Example run' : dateTime(run.startedAt, true))}
    footer={<><span className="muted">{label(samples.length,'execution')} · {label(failed.length,'error')}</span><span className="grow"/>
      {trial && sample && validStep(sample,run.task.options) && spec.selected &&
        <Button aria-haspopup="dialog" onClick={reviewSample} title="Review the saved command and any required reference before running once">Review sample run</Button>}
      {edit && <Button icon={Pencil} onClick={edit}>Edit process</Button>}<Button onClick={close}>Done</Button></>}>
    {review && trial && <RunOnce task={review.task} windows={trial.windows} paths={trial.paths} disabled={false}
      review={{close:()=>setReview(undefined),sample:review.step,previews:review.task.preview ?? trial.previews}}/>}
    <div className="inspection-body">
      <Statistics samples={samples} choices={choices} reading={reading} setKey={setKey} jump={jump}/>
      <section className="modal-body form inspector" aria-label="Sample details">
        {failed.length > 0 && <button className="issue" onClick={() => { setFilter('failed'); setInput(undefined); clear(); set(failed[0]) }}><CircleAlert size={16}/>
          {label(failed.length, 'execution')} failed. View failed samples <ChevronRight size={15}/></button>}
        {panel}
        <SamplePicker entries={entries} index={i} choose={set} color={spec.color} reading={reading} slider={slider}>
          {button}
          <Select label="Filter samples" value={filter} set={setFilter} options={{all:'All samples',measured:'Measured',warmup:'Warmups',failed:'Failures'}}/>
          {run.task.variables.some(v => v.cycle) && <Button size="sm" aria-pressed={input !== undefined}
            title="Match all cycling variable values of this sample" disabled={!sample && input === undefined}
            onClick={() => {
              if (input !== undefined) setInput(undefined)
              else if (sample) { set(sample); setInput(sample.iteration) }
            }}>Same input</Button>}
        </SamplePicker>
        {sample && <ProcessPreview task={run.task} spec={spec} sample={sample} windows={windows} links={links}/>}
        <SampleDetail entries={entries} index={i} choose={set} p={spec} run={run} total={samples.length} openArtifacts={() => {
          void api.openFolder('artifacts',run.id,run.samples.indexOf(sample)).catch(notify)
        }}/>
        <Disclosure className="snapshot" title="Saved process configuration">{() => <Json value={spec}/>}</Disclosure>
      </section>
    </div>
  </Modal>
}
