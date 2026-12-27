import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChartColumn, ChartLine, ChevronDown, ChevronLeft, ChevronRight, Cpu, Expand, MemoryStick, Timer, X, ZoomIn } from 'lucide-react'
import type { View } from '../shared/preferences'
import { chartRequest, shiftRange, type ChartRange, type ChartRequest } from '../shared/chartRange'
import { selected, variableReader, type Pair, type ProcessSpec, type Run, type Sample } from '../shared/model'
import { catalog, metric, metrics, stats, type Descriptor, type Metric } from '../shared/stats'
import { Button, Dot, IconButton, Menu, Modal, fmt, label, lineColor, useDialogFocus } from './kit'
import type { ProcessActions } from './Processes'
import './analysis.css'
import './chart-range.css'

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
function axis(data: Series[], count: number, {start,end}:ChartRange) {
  let low = Infinity, high = -Infinity
  for (const {points} of data) for (const {value,sample} of points.values()) {
    if (value === null || sample.iteration<start || sample.iteration>end) continue
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  if (!Number.isFinite(low)) return { empty:true, scale:1, min: 0, max: 100, ticks: [0, 25, 50, 75, 100] }
  const magnitude = Math.max(Math.abs(high), Math.abs(low))
  // Keep padding, tick spacing and SVG positions in range even for ±MAX_VALUE and subnormals.
  const scale = magnitude && (magnitude > 1e100 || magnitude < 1e-100)
    ? 10 ** Math.floor(Math.log10(magnitude)) || Number.MIN_VALUE : 1
  low /= scale
  high /= scale
  const diff = Math.max(high - low, magnitude / scale * .08, magnitude ? 0 : 1)
  const guess = diff / count
  const exp = 10 ** Math.floor(Math.log10(guess))
  const step = Math.max(Number.MIN_VALUE / scale,([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(v => v >= guess / exp) ?? 10) * exp)
  const padding=scale!==1 && high===low ? .5 : 0
  const min = Math.max(low >= 0 ? 0 : -Infinity, Math.floor((low - diff * (.05+padding)) / step) * step)
  const max = Math.ceil((high + diff * (.04+padding)) / step) * step
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step)
    .map(v=>v*scale).filter((v,i,all)=>Number.isFinite(v) && v!==all[i-1])
  return { min, max, ticks, scale }
}
export function metricLabel(v: number, { unit }: Descriptor, places = 2) {
  if (!Number.isFinite(v)) return '—'
  return fmt(v, places) + (!unit || unit === '%' ? '' : ' ') + unit
}
const standard = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 5 })
const compact = new Intl.NumberFormat('en-US', { notation:'compact', maximumSignificantDigits: 5 })
const scientific = new Intl.NumberFormat('en-US', { notation:'scientific', maximumSignificantDigits: 5 })
function tickLabel(value:number) {
  const size=Math.abs(value)
  if (size >= 1e15 || (size > 0 && size < 1e-5)) return scientific.format(value)
  return (size >= 10000 ? compact : standard).format(value)
}
function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, set] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const o = new ResizeObserver(([{ contentRect }]) => {
      const w=Math.round(contentRect.width), h=Math.round(contentRect.height)
      if (w && h) set(old=>old.w===w && old.h===h ? old : {w,h})
    })
    o.observe(ref.current!)
    return () => o.disconnect()
  }, [])
  return { ref, ...size }
}
// Tooltip rows have a fixed height (see .chart-tooltip), so only the rows that fit are rendered.
const ROW = 22, CHROME = 42
const readers = new WeakMap<Pair, (iteration: number) => string>()
function cycleValue(pair: Pair, iteration: number) {
  let read = readers.get(pair)
  if (!read) readers.set(pair, read = variableReader(pair))
  return read(iteration)
}

function LinePlot({ data, metricKey, limit, view, navigate, edit, inspect, variables, highlight }: {
  highlight?: string; variables: Pair[]; data: Series[]; metricKey: Descriptor; limit: number
  view:ChartRequest; navigate:(next:ChartRequest)=>void; edit:(value:string)=>void
  inspect: (spec: ProcessSpec, sample?: Sample) => void
}) {
  const { ref, w, h } = useSize()
  const [hover, setHover] = useState<number | null>(null)
  const [offset, setOffset] = useState(0), [room, setRoom] = useState(0), [shift, setShift] = useState(false)
  const {range}=view
  const {start,end}=range
  const iterations=end-start+1
  const zoomed=iterations!==limit
  const press=useRef<{id:number; x:number; y:number; iteration:number} | undefined>(undefined)
  const dragged=useRef(false)
  const [selection,select]=useState<ChartRange>()
  useEffect(()=>{
    if (view.iteration===undefined) return
    ref.current?.focus()
    setOffset(0)
    setHover(view.iteration)
    navigate({range})
  },[view,range,navigate])
  const id = useId()
  const plot = useMemo(() => {
    // Wait for the real panel size before computing or painting sample positions.
    if (!w || !h) return
    const { min, max, ticks, empty, scale } = axis(data, h > 300 ? 6 : 4,range)
    const suffix = metricKey.unit === '%' ? '%' : ' ' + metricKey.unit
    const labels = ticks.map(v => tickLabel(v) + suffix)
    const left = Math.min(w - 15,Math.max(...labels.map(label => label.length * 7), 36) + 16)
    const right = w - 14, bottom = h - 27, top = 12
    const x = (i: number) => iterations === 1 ? (left + right) / 2 : left + (i - start) * (right - left) / (iterations - 1)
    const y = (v: number) => bottom - (bottom - top) * ((v / scale - min) / (max - min))
    const spacing = Math.max(1, Math.ceil(iterations / Math.max(2, (right - left) / (end > 1000 ? 50 : 31))))
    const ticksX = [start]
    const firstTick = start === 1 ? Math.max(2, spacing) : start + spacing
    for (let i = firstTick; end - i >= spacing * .65; i += spacing) ticksX.push(i)
    if (iterations > 1) ticksX.push(end)
    const graphs = data.map(({ spec, points }, index) => {
      const runs: Array<Point[]> = []
      const errors: Point[] = []
      let previous = -1
      for (const {sample, value} of points.values()) {
        const i = sample.iteration
        if (i<start || i>end) continue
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
  }, [w, h, range, iterations, data, id, metricKey])
  const i = selection ? null : hover && Math.max(start,Math.min(hover, end))
  // Readings come before cycling variables. Rows that do not fit stay reachable by scrolling.
  const cycling = variables.filter(v => v.cycle), total = data.length + cycling.length
  const fits = Math.max(1, Math.floor((room - CHROME) / ROW))
  // Reserve a line for the range, and another when a reading at this iteration failed.
  const reserve = total <= fits ? 0 : i && data.some(d => d.points.get(i)?.sample.errors.length) ? 2 : 1
  const shown = reserve ? Math.max(1, fits - reserve) : total
  const first = Math.max(0, Math.min(offset, total - shown)), more = !!i && shown < total
  const scroll = (rows: number) => setOffset(Math.max(0, Math.min(total - shown, first + rows)))
  const origin = useRef<number | undefined>(undefined)
  const pointing = hover !== null
  const leave = () => {
    if (press.current) {
      press.current=undefined
      dragged.current=true
      select(undefined)
    }
    origin.current=undefined
    setHover(null)
    setOffset(0)
  }
  useLayoutEffect(() => {
    if (!pointing) return
    const el=ref.current!
    function measure() {
      const rect=el.getBoundingClientRect()
      origin.current=rect.left
      const panel=el.closest('.panel')!.getBoundingClientRect()
      setRoom(Math.min(panel.bottom, innerHeight) - rect.top - 12)
      const main=el.closest('main')
      setShift(!el.closest('.expanded') && !!main && main.scrollHeight > main.clientHeight)
    }
    // A pointer tooltip may be open with focus on a different chart control.
    function escape(e:KeyboardEvent) {
      if (e.key!=='Escape' || e.defaultPrevented || document.querySelector('.menu') ||
          el.closest('[role="dialog"]')!==document.activeElement?.closest('[role="dialog"]')) return
      e.preventDefault()
      leave()
    }
    measure()
    document.addEventListener('scroll',measure,true)
    window.addEventListener('resize',measure)
    document.addEventListener('keydown',escape,true)
    return ()=>{
      document.removeEventListener('scroll',measure,true)
      window.removeEventListener('resize',measure)
      document.removeEventListener('keydown',escape,true)
    }
  }, [pointing,w,h])
  useEffect(() => {
    if (!more) return
    const el = ref.current!
    let delta = 0
    const wheel = (e: WheelEvent) => {
      // Chromium may report Shift+wheel as horizontal movement.
      const dy = e.shiftKey ? e.deltaY || e.deltaX : e.deltaY
      if (e.ctrlKey || (shift && !e.shiftKey) || !dy || (dy < 0 ? first === 0 : first + shown >= total)) return
      e.preventDefault()
      delta += e.deltaMode ? dy * ROW : dy
      if (Math.abs(delta) >= ROW) scroll(Math.trunc(delta / ROW))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [more, first, shown, total, shift])
  if (!plot) return <div ref={ref} className="line-plot"/>
  const { x, y, left, right, bottom, top, axes, graphs } = plot
  const indexAt = (clientX: number) => {
    origin.current ??= ref.current!.getBoundingClientRect().left
    return Math.max(start, Math.min(end, start + Math.round((clientX - origin.current - left) / (right - left) * (iterations - 1))))
  }
  const drag = (clientX:number, clientY:number) => {
    const p=press.current
    if (!p) return
    // Tolerate a little movement on clicks. A vertical drag should never open the inspector.
    if (Math.abs(clientY-p.y)>=5) dragged.current=true
    if (Math.abs(clientX-p.x)<5) return
    dragged.current=true
    const n=indexAt(clientX)
    if (n!==p.iteration) return {start:Math.min(p.iteration,n),end:Math.max(p.iteration,n)}
  }
  const click = (i: number, clientY: number) => {
    const local = clientY - ref.current!.getBoundingClientRect().top
    const rows = data.map(d => ({ spec: d.spec, point: d.points.get(i) })).filter(d => d.point)
    const distance = (v?: number | null) => Math.abs(local - (v == null ? bottom : y(v)))
    const hit = rows.sort((a, b) => distance(a.point?.value) - distance(b.point?.value))[0]
    if (hit) inspect(hit.spec, hit.point?.sample)
  }
  const failed = i && more ? data.filter((d, k) => (k < first || k >= first + shown) && d.points.get(i)?.sample.errors.length).length : 0
  const side = i ? Math.min(16 + Math.min(x(i), w - x(i)), Math.max(0, w - 216)) : 0
  const description=zoomed ? 'iterations '+start+'–'+end+' of '+limit : label(iterations,'iteration')
  return <div ref={ref} className="line-plot" tabIndex={0} aria-keyshortcuts={limit>1 ? 'g 0' : undefined}
    aria-label={metricKey.name + ' by iteration. Use arrow keys to explore, Home and End to jump.' + (limit>1 ? ' G to enter an iteration or range, 0 to reset.' : '')}
    onKeyDown={e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing || press.current) return
      const rows: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, PageUp: -shown, PageDown: shown }
      if (e.key.toLowerCase()==='g' && limit>1) { e.preventDefault(); edit(i ? String(i) : zoomed ? start+'–'+end : '') }
      if (e.key==='0' && zoomed) { e.preventDefault(); leave(); navigate({range:{start:1,end:limit}}) }
      if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); setHover(e.key === 'Home' ? start : end) }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setHover(Math.max(start, Math.min(end, (i ?? start-1) + (e.key === 'ArrowLeft' ? -1 : 1)))) }
      if (more && rows[e.key]) { e.preventDefault(); scroll(rows[e.key]) }
      if (e.key === 'Enter' && i && first < data.length) {
        const point = data[first].points.get(i)
        if (point) inspect(data[first].spec, point.sample)
      }
    }}
    onPointerDown={e=>{
      if (!e.isPrimary || e.button!==0) return
      dragged.current=false
      const iteration=indexAt(e.clientX)
      press.current={id:e.pointerId,x:e.clientX,y:e.clientY,iteration}
      e.currentTarget.setPointerCapture(e.pointerId)
      setHover(iteration)
    }}
    onPointerMove={e=>{
      if (press.current?.id!==e.pointerId) return
      const next=drag(e.clientX,e.clientY)
      if (next?.start!==selection?.start || next?.end!==selection?.end) select(next)
    }}
    onMouseMove={e=>{
      if (press.current || e.buttons) return
      const n=indexAt(e.clientX)
      if (n!==i) setHover(n)
    }}
    onPointerUp={e=>{
      if (press.current?.id!==e.pointerId) return
      const next=drag(e.clientX,e.clientY)
      press.current=undefined
      if (!dragged.current) return
      select(undefined)
      leave()
      if (next) navigate({range:next})
    }}
    onLostPointerCapture={e=>{ if (press.current?.id===e.pointerId) leave() }}
    onPointerLeave={()=>{ if (!press.current) leave() }} onBlur={leave}
    onClick={e => { if (!dragged.current) click(indexAt(e.clientX), e.clientY) }}>
    <svg width="100%" height="100%" role="img" aria-label={metricKey.name + ' across ' + description}>
      {axes}
      {graphs.map((graph, index) => <g key={data[index].spec.id} opacity={highlight && highlight !== data[index].spec.id ? .18 : 1}>{graph}</g>)}
      {selection && <rect className="chart-range-selection" x={x(selection.start)} y={top} width={x(selection.end)-x(selection.start)} height={bottom-top}/>}
      {i && <g style={{ willChange: 'transform' }}><line x1={x(i)} x2={x(i)} y1={top} y2={bottom} stroke="var(--muted)" strokeDasharray="3 3"/>
        {data.map(({ spec, points }) => {
          const val = points.get(i)?.value
          return val === null || val === undefined ? null : <circle key={spec.id} cx={x(i)} cy={y(val)} r="5" fill="var(--surface)" stroke={spec.color} strokeWidth="2.5"/>
        })}</g>}
    </svg>
    {selection && <span className="chart-drag-label">{selection.start}–{selection.end}</span>}
    {plot.empty && <span className="empty-plot">No {metricKey.name.toLowerCase()} data {zoomed ? 'in this range' : 'for this run'}</span>}
    {i && <div className="chart-tooltip" aria-live="polite" style={{ left: x(i) > w / 2 ? undefined : side, right: x(i) > w / 2 ? side : undefined }}>
      <strong>Iteration {i}</strong>
      {Array.from({ length: shown }, (_, k) => {
        const row = first + k, v = cycling[row - data.length]
        if (row >= data.length) return <p className="ellipsis" key={'=' + v.key}>{v.key} = {cycleValue(v, i)}</p>
        const { spec, points } = data[row], point = points.get(i)
        return <div key={spec.id}><Dot color={spec.color}/><span className="ellipsis">{spec.name}</span>
          <b className={point?.sample.errors.length ? 'red' : ''}>{point?.sample.errors.length ? 'Error' : point?.value == null ? '—' : metricLabel(point.value, metricKey)}</b></div>
      })}
      {failed > 0 && <small><span className="red">{failed} hidden {failed === 1 ? 'error' : 'errors'}</span></small>}
      {more && <small>{first + 1}–{first + shown} of {total} · {shift ? 'Shift+scroll' : 'Scroll'} or ↑↓</small>}
    </div>}
  </div>
}
function Bars({ data, metricKey, inspect, highlight }: { highlight?: string; data: Series[]; metricKey: Descriptor; inspect: (spec: ProcessSpec) => void }) {
  const rows = useMemo(() => data.map(({ spec, points }) => {
    const mean=stats(Array.from(points.values(), p => p.sample.errors.length ? null : p.value))?.mean
    return {spec,mean:Number.isFinite(mean) ? mean : undefined}
  }), [data])
  const max = Math.max(...rows.map(r => Math.abs(r.mean ?? 0))) || 1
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
function RangeDialog({initial,range,limit,apply,close}:{
  initial:string; range:ChartRange; limit:number; apply:(next:ChartRequest)=>void; close:()=>void
}) {
  const [value,setValue]=useState(initial)
  const id=useId()
  const choice=chartRequest(value,range,limit)
  const invalid=!!value.trim() && !choice
  return <Modal title="Go to iteration or range" width={420} close={close} footer={<>
    <Button look="quiet" onClick={close}>Cancel</Button>
    <Button form={id} type="submit" disabled={!choice} look="primary">{choice?.iteration ? 'Go to iteration' : 'Zoom to range'}</Button>
  </>}>
    <form id={id} className="modal-body form" onSubmit={e=>{ e.preventDefault(); if (choice) apply(choice) }}>
      <div className="field">
        <label className="field-title" htmlFor={id+'-input'}>Iteration or range</label>
        <input id={id+'-input'} autoFocus onFocus={e=>e.currentTarget.select()} value={value} onChange={e=>setValue(e.target.value)}
          placeholder={'1 or 1–'+limit} aria-invalid={invalid} aria-describedby={id+'-hint'}/>
        <p id={id+'-hint'} className={invalid ? 'form-error' : 'hint'} aria-live="polite">
          {invalid ? 'Use whole numbers from 1 to '+limit+', with the lower number first.'
            : 'Enter a number from 1 to '+limit+' to jump, or two numbers separated by a dash to zoom.'}
        </p>
      </div>
      <p className="hint">You can also drag across the plot to zoom. Press 0 on the plot to reset. Averages and rankings always use the full run.</p>
    </form>
  </Modal>
}

export function Chart({ run, inspect, picker, chart, setChart }: {
  run: Run; inspect: ProcessActions['inspect']; picker: ReactNode
  chart?:View['chart']; setChart:(chart:View['chart'])=>void
}) {
  const current = (chart?.metric || 'time') as Metric
  const choices = useMemo(() => catalog(run.task.measurements), [run.task.measurements])
  const key = Object.hasOwn(choices,current) ? current : 'time'
  const [hidden, hide] = useState<string[]>([])
  const [view,navigate]=useState<ChartRequest>({range:{start:1,end:run.iterations}})
  const [editor,edit]=useState<string>()
  const rangeButton=useRef<HTMLButtonElement>(null)
  const {range}=view
  const span=range.end-range.start+1
  const zoomed=span<run.iterations
  const rangeText=range.start+'–'+range.end
  function page(delta:number) {
    const next=shiftRange(range,delta,run.iterations)
    if (next.start===1 || next.end===run.iterations) rangeButton.current?.focus()
    navigate({range:next})
  }
  const legend = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // Showing the reset button can wrap the focused process onto a different row.
    const active = document.activeElement
    if (active instanceof HTMLButtonElement && legend.current?.contains(active))
      active.scrollIntoView({block:'nearest',inline:'nearest'})
  }, [hidden])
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
  const open = (spec: ProcessSpec, sample?: Sample) => inspect(spec, sample, key)
  function isolate(id: string) {
    hide(data.length === 1 && data[0].spec.id === id ? [] : all.map(row => row.spec.id).filter(other => other !== id))
  }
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
      {measured ? bars ? <Bars data={data} highlight={highlight} metricKey={choices[key]} inspect={open}/> : <LinePlot data={data}
        highlight={highlight} variables={run.task.variables} metricKey={choices[key]} limit={run.iterations} view={view} navigate={navigate} edit={edit} inspect={open}/>
        : <div className="waiting">{run.state === 'running' ? 'Waiting for the first measured iteration…' : 'No measured iterations'}</div>}
    </div>
    <div className="chart-legend">
      {!bars && measured && run.iterations>1 && <div className="chart-range" role="group" aria-label={zoomed ? 'Iterations '+rangeText+' of '+run.iterations : 'Iteration range'}>
        {zoomed && <IconButton icon={ChevronLeft} label="Previous chart range" size={15} disabled={range.start===1} onClick={()=>page(-span)}/>}
        <button type="button" ref={rangeButton} className="range-trigger" aria-label="Go to iteration or range" aria-haspopup="dialog"
          title="Go to iteration or range (G) · Drag across the plot to zoom" onClick={()=>edit(zoomed ? rangeText : '')}>
          <ZoomIn size={14} aria-hidden/>{zoomed ? rangeText : 'Range'}
        </button>
        {zoomed && <>
          <IconButton icon={ChevronRight} label="Next chart range" size={15} disabled={range.end===run.iterations} onClick={()=>page(span)}/>
          <IconButton icon={X} label="Reset chart range" size={14} onClick={()=>{
            rangeButton.current?.focus()
            navigate({range:{start:1,end:run.iterations}})
          }}/>
        </>}
      </div>}
      <div className="legend" ref={legend} role="group" aria-label="Chart processes" tabIndex={-1}>
        {all.map(({spec}) => {
          const on = !visible.length || !hidden.includes(spec.id)
          const only = on && data.length === 1
          return <button key={spec.id} style={lineColor(spec.color)} className={on ? '' : 'inactive'} aria-pressed={on}
            title={only ? 'Show all processes' : (on ? 'Hide ' : 'Show ') + spec.name + ' · Shift-click to show only this process'}
            aria-keyshortcuts="Shift+Enter"
            onMouseEnter={() => focus(spec.id)} onMouseLeave={() => focus(undefined)}
            onFocus={() => focus(spec.id)} onBlur={() => focus(undefined)}
            onKeyDown={e => {
              if (e.key !== 'Enter' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
              e.preventDefault()
              if (!e.repeat) isolate(spec.id)
            }}
            onClick={e => {
              if (e.shiftKey) isolate(spec.id)
              else hide(only ? [] : on ? [...hidden, spec.id] : hidden.filter(id => id !== spec.id))
            }}>
            <span className="legend-line"/><span className="ellipsis">{spec.name}</span>
          </button>
        })}
      </div>
      {hidden.length > 0 && <button className="show-series" aria-label="Show all chart processes"
        onClick={() => { hide([]); legend.current?.focus({preventScroll:true}) }}>Show all ({all.length})</button>}
    </div>
  </section>
  return <div ref={dialog} className={expanded ? 'overlay chart-overlay' : 'chart-container'}
    role={expanded ? 'dialog' : undefined} aria-modal={expanded || undefined} aria-label={expanded ? 'Expanded chart' : undefined}
    tabIndex={expanded ? -1 : undefined}>
    {panel}
    {editor!==undefined && <RangeDialog initial={editor} range={range} limit={run.iterations} close={()=>edit(undefined)}
      apply={next=>{ navigate(next); edit(undefined) }}/>}
  </div>
}
