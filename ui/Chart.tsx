import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChartColumn, ChartLine, ChevronDown, Cpu, Expand, MemoryStick, Timer, X } from 'lucide-react'
import type { View } from '../shared/preferences'
import { selected, variableValue, type Pair, type ProcessSpec, type Run, type Sample } from '../shared/model'
import { catalog, metric, metrics, stats, type Descriptor, type Metric } from '../shared/stats'
import { Dot, IconButton, Menu, fmt, lineColor, useDialogFocus } from './kit'

interface Series { spec: ProcessSpec; points: Map<number, { value: number | null; sample: Sample }> }
interface Point { x: number; y: number }
// Each marker paints whole, in point order, as separate elements would, without an element per point.
// Chromium skips markers on a lone moveto, so the last point repeats as an unmarked end.
function Marks({ marker, points }: { marker: string; points: Point[] }) {
  const url = `url(#${marker})`
  return points.length ? <path d={[...points, points.at(-1)!].map(p => `M${p.x},${p.y}`).join('')} markerStart={url} markerMid={url}/> : null
}
function path(points: Point[]) {
  if (points.length > 160) return 'M' + points.map(p => `${p.x},${p.y}`).join('L')
  let d = `M${points[0].x},${points[0].y}`
  // Small horizontal handles at local extrema keep curves within the measured range.
  const offset = (p: Point, q: Point, r: Point) => {
    const l = q.y - p.y, h = r.y - q.y
    return l * h <= 0 ? 0 : Math.sign(l) * Math.min(Math.abs(l), Math.abs(h)) * .26
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const prev = points[i - 2] || a, next = points[i + 1] || b
    const dx = (b.x - a.x) * .26
    d += `C${a.x + dx},${a.y + offset(prev, a, b)} ${b.x - dx},${b.y - offset(a, b, next)} ${b.x},${b.y}`
  }
  return d
}
function axis(data: Series[], count: number) {
  let low = Infinity, high = -Infinity
  for (const {points} of data) for (const {value} of points.values()) {
    if (value === null) continue
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  if (!Number.isFinite(low)) return { empty:true, min: 0, max: 100, ticks: [0, 25, 50, 75, 100] }
  const magnitude = Math.max(Math.abs(high), Math.abs(low))
  const diff = Math.max(high - low, magnitude * .08, magnitude === 0 ? 1 : Number.MIN_VALUE * 100)
  const guess = diff / count
  const exp = 10 ** Math.floor(Math.log10(guess))
  const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(v => v >= guess / exp) ?? 10) * exp
  const min = Math.max(low >= 0 ? 0 : -Infinity, Math.floor((low - diff * .05) / step) * step)
  const max = Math.ceil((high + diff * .04) / step) * step
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step)
  return { min, max, ticks }
}
export function metricLabel(v: number, { unit }: Descriptor, places = 2) {
  return fmt(v, places) + (!unit || unit === '%' ? '' : ' ') + unit
}
const standard = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 5 })
const compact = new Intl.NumberFormat('en-US', { notation:'compact', maximumSignificantDigits: 5 })
function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, set] = useState({ w: 840, h: 218 })
  useLayoutEffect(() => {
    const o = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width && contentRect.height) set({ w: Math.round(contentRect.width), h: Math.round(contentRect.height) })
    })
    o.observe(ref.current!)
    return () => o.disconnect()
  }, [])
  return { ref, ...size }
}

function LinePlot({ data, metricKey, iterations, inspect, variables, highlight }: { highlight?: string; variables: Pair[]; data: Series[]; metricKey: Descriptor; iterations: number; inspect: (spec: ProcessSpec, sample?: Sample) => void }) {
  const { ref, w, h } = useSize()
  const [hover, setHover] = useState<number | null>(null)
  const id = useId()
  const plot = useMemo(() => {
    const { min, max, ticks, empty } = axis(data, h > 300 ? 6 : 4)
    const suffix = metricKey.unit === '%' ? '%' : ' ' + metricKey.unit
    const labels = ticks.map(v => (v >= 10000 ? compact : standard).format(v) + suffix)
    const left = Math.max(...labels.map(label => label.length * 7), 36) + 16
    const right = w - 14, bottom = h - 27, top = 12
    const x = (i: number) => iterations === 1 ? (left + right) / 2 : left + (i - 1) * (right - left) / (iterations - 1)
    const y = (v: number) => bottom - (bottom - top) * (v - min) / (max - min)
    const spacing = Math.max(1, Math.ceil(iterations / Math.max(2, (right - left) / (iterations > 1000 ? 50 : 31))))
    const ticksX = [1]
    for (let i = Math.max(2, spacing); iterations - i >= spacing * .65; i += spacing) ticksX.push(i)
    if (iterations > 1) ticksX.push(iterations)
    const graphs = data.map(({ spec, points }, index) => {
      const runs: Array<Point[]> = []
      const errors: Point[] = []
      let previous = -1
      for (const {sample, value} of points.values()) {
        const i = sample.iteration
        if (sample.errors.length) errors.push({ x: x(i), y: value === null ? bottom : y(value) })
        if (value === null || sample.errors.length) continue
        if (previous + 1 !== i) runs.push([])
        runs.at(-1)!.push({ x: x(i), y: y(value) })
        previous = i
      }
      const gradient = id + '-' + index
      return <g key={spec.id} className="series" style={lineColor(spec.color)}>
        {data.length === 1 && <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="currentColor" stopOpacity=".17"/><stop offset="100%" stopColor="currentColor" stopOpacity=".01"/></linearGradient></defs>}
        <defs>
          <marker id={gradient + '-dot'} markerUnits="userSpaceOnUse" overflow="visible"><circle r={iterations > 32 ? 2.2 : 3.1} fill="currentColor" stroke="var(--surface)" strokeWidth={1.1}/></marker>
          <marker id={gradient + '-error'} markerUnits="userSpaceOnUse" overflow="visible"><circle r="5.5" fill="var(--bad)"/><path d="M-2 -2L2 2M-2 2L2 -2" stroke="var(--canvas)" strokeWidth="1.5"/></marker>
        </defs>
        {runs.flatMap((row, i) => {
          // A lone point has no line or area, so consecutive ones share one marker path in the same paint order.
          if (row.length === 1) {
            if (runs[i - 1]?.length === 1) return []
            let end = i + 1
            while (runs[end]?.length === 1) end++
            return [<Marks key={i} marker={gradient + '-dot'} points={runs.slice(i, end).flat()}/>]
          }
          const d = path(row)
          return [
            data.length === 1 && <path key={'area' + i} d={d + `L${row.at(-1)!.x},${bottom}L${row[0].x},${bottom}Z`} fill={`url(#${gradient})`}/>,
            <path key={'line' + i} d={d} stroke="currentColor" strokeWidth={iterations > 200 ? 1.5 : 2.15} fill="none" strokeLinejoin="round" strokeLinecap="round" />,
            iterations <= 55 && <Marks key={'dots' + i} marker={gradient + '-dot'} points={row}/>,
          ]
        })}
        <Marks marker={gradient + '-error'} points={errors}/>
      </g>
    })
    const axes = <>
      {ticks.map((v, j) => <g key={j}>
        <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke="var(--grid)" strokeDasharray={j ? '3 5' : ''}/>
        <text x={left - 15} y={y(v) + 4} textAnchor="end">{labels[j]}</text>
      </g>)}
      {ticksX.map(v => <text key={v} x={x(v)} y={h - 4} textAnchor="middle">{v}</text>)}
    </>
    return { x, y, left, right, bottom, top, axes, graphs, empty }
  }, [w, h, iterations, data, id, metricKey])
  const { x, y, left, right, bottom, top, axes, graphs } = plot
  const indexAt = (clientX: number) => Math.max(1, Math.min(iterations, 1 + Math.round((clientX - ref.current!.getBoundingClientRect().left - left) / (right - left) * (iterations - 1))))
  const click = (i: number, clientY: number) => {
    const local = clientY - ref.current!.getBoundingClientRect().top
    const rows = data.map(d => ({ spec: d.spec, point: d.points.get(i) })).filter(d => d.point)
    const distance = (v?: number | null) => Math.abs(local - (v == null ? bottom : y(v)))
    const hit = rows.sort((a, b) => distance(a.point?.value) - distance(b.point?.value))[0]
    if (hit) inspect(hit.spec, hit.point?.sample)
  }
  const i = hover && Math.min(hover, iterations)
  return <div ref={ref} className="line-plot" tabIndex={0} aria-label={metricKey.name + ' by iteration. Use arrow keys to explore.'}
    onKeyDown={e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setHover(Math.max(1, Math.min(iterations, (i || 0) + (e.key === 'ArrowLeft' ? -1 : 1)))) }
      if (e.key === 'Escape') setHover(null)
      if (e.key === 'Enter' && i) inspect(data[0].spec, data[0].points.get(i)?.sample)
    }}
    onMouseMove={e => setHover(indexAt(e.clientX))} onMouseLeave={() => setHover(null)} onBlur={() => setHover(null)}
    onClick={e => click(indexAt(e.clientX), e.clientY)}>
    <svg width="100%" height="100%" role="img" aria-label={metricKey.name + ' across ' + iterations + ' iterations'}>
      {axes}
      {graphs.map((graph, index) => <g key={data[index].spec.id} opacity={highlight && highlight !== data[index].spec.id ? .18 : 1}>{graph}</g>)}
      {i && <g><line x1={x(i)} x2={x(i)} y1={top} y2={bottom} stroke="var(--muted)" strokeDasharray="3 3"/>
        {data.map(({ spec, points }) => {
          const val = points.get(i)?.value
          return val === null || val === undefined ? null : <circle key={spec.id} cx={x(i)} cy={y(val)} r="5" fill="var(--surface)" stroke={spec.color} strokeWidth="2.5"/>
        })}</g>}
    </svg>
    {plot.empty && <span className="empty-plot">No {metricKey.name.toLowerCase()} data for this run</span>}
    {i && <div className="chart-tooltip" aria-live="polite" style={{ left: x(i) > w / 2 ? undefined : x(i) + 16, right: x(i) > w / 2 ? w - x(i) + 16 : undefined }}>
      <strong>Iteration {i}</strong>
      {variables.filter(v=>v.cycle).map(v=><p className="ellipsis" key={v.key}>{v.key} = {variableValue(v,i)}</p>)}
      {data.map(({ spec, points }) => {
        const point = points.get(i)
        return <div key={spec.id}><Dot color={spec.color}/><span className="ellipsis">{spec.name}</span>
          <b className={point?.sample.errors.length ? 'red' : ''}>{point?.sample.errors.length ? 'Error' : point?.value == null ? '—' : metricLabel(point.value, metricKey)}</b></div>
      })}
    </div>}
  </div>
}
function Bars({ data, metricKey, inspect, highlight }: { highlight?: string; data: Series[]; metricKey: Descriptor; inspect: (spec: ProcessSpec) => void }) {
  const rows = useMemo(() => data.map(({ spec, points }) => ({
    spec, mean: stats(Array.from(points.values(), p => p.sample.errors.length ? null : p.value))?.mean
  })), [data])
  const max = Math.max(1e-10, ...rows.map(r => Math.abs(r.mean ?? 0)))
  return <div className="bars">
    {rows.map(({spec, mean}) => <button key={spec.id} onClick={() => inspect(spec)} style={{...lineColor(spec.color), opacity:highlight && highlight !== spec.id ? .4 : 1}}>
      <span className="ellipsis">{spec.name}</span>
      <span className="track"><span style={{width: Math.abs(mean ?? 0) / max * 100 + '%'}}/></span>
      <span>{mean === undefined ? '—' : metricLabel(mean, metricKey)}</span>
    </button>)}
  </div>
}

export function MetricMenu({ value, set, choices }: { value: Metric; set: (metric: Metric) => void; choices: Record<Metric, Descriptor> }) {
  const others = (Object.keys(choices) as Metric[]).slice(3)
  const more = others.includes(value)
  return <div className="metric-menu" role="group" aria-label="Chart metric">
    {([['time', Timer], ['memory', MemoryStick], ['cpu', Cpu]] as const).map(([id, Icon]) => <button key={id} aria-pressed={value === id}
      className={value === id ? 'current' : ''} onClick={() => set(id)}><Icon size={15}/>{metrics[id].title}</button>)}
    <Menu label="More metrics" className={more ? 'current' : ''} trigger={<>{more && <span className="ellipsis">{choices[value].title}</span>}<ChevronDown size={14}/></>}
      items={others.map(id => ({ name: choices[id].name, action: () => set(id), active: value === id, divider:id === others[7] }))}/>
  </div>
}
export function Chart({ run, inspect, picker, chart, setChart }: {
  run: Run; inspect: (spec: ProcessSpec, sample?: Sample) => void; picker: ReactNode
  chart?:View['chart']; setChart:(chart:View['chart'])=>void
}) {
  const current = (chart?.metric || 'time') as Metric
  const choices = useMemo(() => catalog(run.task.measurements), [run.task.measurements])
  const key = Object.hasOwn(choices,current) ? current : 'time'
  const [hidden, hide] = useState<string[]>([])
  const [expanded, expand] = useState(false)
  const [focused, focus] = useState<string>()
  const bars = chart?.bars ?? false
  const setKey = (metric:Metric) => setChart({metric,bars})
  const dialog = useDialogFocus(() => expand(false), expanded)
  const all = useMemo(() => {
    const map = new Map<string, Series>(selected(run.task).map(spec => [spec.id, { spec, points: new Map() }]))
    for (const sample of run.samples) {
      if (sample.warmup) continue
      map.get(sample.processId)?.points.set(sample.iteration, { value: metric(sample, key, run.task.options.units), sample })
    }
    return [...map.values()]
  }, [run.task, run.samples, key])
  const visible = useMemo(() => all.filter(row => !hidden.includes(row.spec.id)), [all, hidden])
  const data = visible.length ? visible : all
  const highlight = data.some(row => row.spec.id === focused) ? focused : undefined
  const measured = all.some(row => row.points.size)
  const panel = <section className={`panel chart-panel ${expanded ? 'expanded' : ''}`} aria-label="Performance">
    <div className="panel-heading chart-heading">
      <h2>{bars ? 'Averages' : 'Iterations'}</h2>
      {picker}
      <span className="grow" />
      <MetricMenu value={key} set={setKey} choices={choices}/>
      <span className="chart-tools">
        <IconButton icon={ChartLine} label="Show iterations" aria-pressed={!bars} onClick={() => setChart({bars:false,metric:key})}/>
        <IconButton icon={ChartColumn} label="Show averages" aria-pressed={bars} onClick={() => setChart({bars:true,metric:key})}/>
        <IconButton icon={expanded ? X : Expand} label={expanded ? 'Close full screen' : 'Expand chart'} onClick={() => { focus(undefined); expand(!expanded) }}/>
      </span>
    </div>
    <div className="chart-body">
      {measured ? bars ? <Bars data={data} highlight={highlight} metricKey={choices[key]} inspect={inspect}/> : <LinePlot data={data} highlight={highlight} variables={run.task.variables} metricKey={choices[key]} iterations={run.iterations} inspect={inspect}/>
        : <div className="waiting">{run.state === 'running' ? 'Waiting for the first measured iteration…' : 'No measured iterations'}</div>}
    </div>
    <div className="legend">
      {all.map(({spec}) => {
        const on = !visible.length || !hidden.includes(spec.id)
        return <button key={spec.id} style={lineColor(spec.color)} className={on ? '' : 'inactive'} aria-pressed={on}
          title={on ? data.length === 1 ? 'Show all processes' : 'Hide ' + spec.name : 'Show ' + spec.name}
          onMouseEnter={() => focus(spec.id)} onMouseLeave={() => focus(undefined)}
          onFocus={() => focus(spec.id)} onBlur={() => focus(undefined)}
          onClick={() => hide(on ? data.length > 1 ? [...hidden, spec.id] : [] : hidden.filter(id => id !== spec.id))}>
          <span className="legend-line"/><span className="ellipsis">{spec.name}</span>
        </button>
      })}
    </div>
  </section>
  return <div ref={dialog} className={expanded ? 'overlay chart-overlay' : 'chart-container'}
    role={expanded ? 'dialog' : undefined} aria-modal={expanded || undefined} aria-label={expanded ? 'Expanded chart' : undefined}
    tabIndex={expanded ? -1 : undefined}>{panel}</div>
}
