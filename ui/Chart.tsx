import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, ChartColumn, ChartLine, ChevronDown, ChevronLeft, ChevronRight, Cpu, Expand, MemoryStick, ScanSearch, Timer, X, ZoomIn } from 'lucide-react'
import type { View } from '../shared/preferences'
import { addChartPoint, adjacentFailure, chartHighlights, chartRequest, shiftRange, zoomRange, type ChartCursor, type ChartPoint, type ChartRange, type ChartReading, type ChartRequest } from '../shared/chartRange'
import { selected, variableReader, type Pair, type ProcessSpec, type Run, type Sample } from '../shared/model'
import { catalog, metric, metrics, stats, type Descriptor, type Metric } from '../shared/stats'
import { Button, Checkbox, Dot, IconButton, Menu, Modal, fmt, label, lineColor, useDialogFocus } from './kit'
import type { ProcessActions } from './Processes'
import './analysis.css'
import './chart-range.css'

interface Series { spec: ProcessSpec; points: Map<number, ChartPoint> }
type ChartJump = 'low' | 'high' | 'previous' | 'next'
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

function LinePlot({ data, metricKey, limit, view, navigate, edit, inspect, variables, highlight, find }: {
  highlight?: string; variables: Pair[]; data: Series[]; metricKey: Descriptor; limit: number
  view:ChartRequest; navigate:(next:ChartRequest)=>void; edit:(value:string)=>void
  find:(target:ChartJump, from?:ChartCursor)=>void
  inspect: (spec: ProcessSpec, sample?: Sample) => void
}) {
  const { ref, w, h } = useSize()
  const [hover, setHover] = useState<number | null>(null)
  const [keyboard, setKeyboard] = useState(false)
  const [offset, setOffset] = useState(0), [room, setRoom] = useState(0), [shift, setShift] = useState(false)
  const {range}=view
  const {start,end}=range
  const iterations=end-start+1
  const zoomed=iterations!==limit
  const press=useRef<{id:number; x:number; y:number; iteration:number} | undefined>(undefined)
  const dragged=useRef(false)
  const [selection,select]=useState<ChartRange>()
  const [exact,selectReading]=useState<Sample>()
  useEffect(()=>{
    // A jump from Averages mounts a fresh plot. Wait for its focusable surface.
    if (view.iteration===undefined || !w || !h) return
    ref.current?.focus()
    setOffset(Math.max(0,data.findIndex(row=>row.spec.id===view.processId)))
    setKeyboard(true)
    setHover(view.iteration)
    selectReading(view.sample)
    navigate({range})
  },[view,range,navigate,data,w,h])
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
  // Keep an active reading even when every process fits or the last page can no longer scroll.
  const last = Math.max(total - shown, data.length - 1)
  const current = Math.min(offset, last)
  const first = Math.min(current, total - shown), more = !!i && shown < total
  const active = current < data.length ? current : first
  const chosen = keyboard && i ? data[active]?.points.get(i) : undefined
  const reading=exact && chosen?.duplicateFailures?.includes(exact) ? exact : chosen?.sample
  const scroll = (rows: number) => {
    const next = Math.max(0, Math.min(total - shown, first + rows))
    if (next !== first) setOffset(next)
  }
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
    setKeyboard(false)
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
    let hit: {spec:ProcessSpec; sample:Sample; distance:number} | undefined
    for (const {spec,points} of data) {
      const point=points.get(i)
      // Only failures have a marker when the metric is missing.
      if (!point || (point.value===null && !point.sample.errors.length)) continue
      const distance=Math.abs(local-(point.value===null ? bottom : y(point.value)))
      if (!hit || distance<hit.distance || (distance===hit.distance && point.sample.errors.length && !hit.sample.errors.length))
        hit={spec,sample:point.sample,distance}
    }
    if (hit) inspect(hit.spec,hit.sample)
  }
  const failed = i && more ? data.filter((d, k) => (k < first || k >= first + shown) && d.points.get(i)?.sample.errors.length).length : 0
  const side = i ? Math.min(16 + Math.min(x(i), w - x(i)), Math.max(0, w - 216)) : 0
  const description=zoomed ? 'iterations '+start+'–'+end+' of '+limit : label(iterations,'iteration')
  return <div ref={ref} className="line-plot" tabIndex={0} aria-keyshortcuts={'e f Shift+f l h' + (limit>1 ? ' g 0 Plus - Shift+ArrowLeft Shift+ArrowRight' : '')}
    aria-label={metricKey.name + ' by iteration. Arrow keys move between iterations and readings. Enter inspects the selected reading. E opens Explore chart. F and Shift F find failures, L and H find the lowest and highest readings.' + (limit>1 ? ' Home and End jump to the range limits. G enters a range, plus and minus zoom, Shift and left or right page, 0 resets.' : '')}
    onKeyDown={e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return
      if (press.current) { e.stopPropagation(); return }
      const key=e.key.toLowerCase()
      const processId=data[active]?.spec.id
      if (key==='g' && limit>1) edit(i ? String(i) : zoomed ? start+'–'+end : '')
      else if (key==='0' && zoomed) { leave(); navigate({range:{start:1,end:limit}}) }
      else if (key==='f' || key==='l' || key==='h') {
        find(key==='l' ? 'low' : key==='h' ? 'high' : e.shiftKey ? 'previous' : 'next',
          i ? {iteration:i,processId:keyboard ? processId : undefined,sample:reading} : undefined)
      } else if ((key==='+' || key==='=' || key==='-') && limit>1) {
        const next=zoomRange(range,limit,key!=='-',i ?? undefined)
        navigate({range:next,iteration:i ?? Math.floor((start+end)/2),processId})
      } else if (key==='home' || key==='end') {
        setKeyboard(true)
        setHover(key==='home' ? start : end)
      } else if (key==='arrowleft' || key==='arrowright') {
        const delta=key==='arrowleft' ? -1 : 1
        if (e.shiftKey && zoomed) {
          const next=shiftRange(range,delta*iterations,limit)
          navigate({range:next,iteration:(i ?? start)+next.start-start,processId})
        } else {
          setKeyboard(true)
          setHover(Math.max(start,Math.min(end,(i ?? start-1)+delta)))
        }
      } else if (i && last && (key==='arrowup' || key==='arrowdown')) {
        setKeyboard(true)
        setOffset(Math.max(0,Math.min(last,current+(key==='arrowup' ? -1 : 1))))
      } else if (more && (key==='pageup' || key==='pagedown')) {
        setKeyboard(true)
        scroll(key==='pageup' ? -shown : shown)
      } else if (key==='enter' && i && active<data.length) {
        const point=data[active].points.get(i)
        if (point) inspect(data[active].spec,reading ?? point.sample)
      } else return
      e.preventDefault()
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
      if (keyboard) { setKeyboard(false); setOffset(first) }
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
          const point=points.get(i)
          return !point || point.value===null || point.sample.errors.length ? null :
            <circle key={spec.id} cx={x(i)} cy={y(point.value)} r="5" fill="var(--surface)" stroke={spec.color} strokeWidth="2.5"/>
        })}
        {chosen && (chosen.value!==null || !!chosen.sample.errors.length) &&
          <g transform={`translate(${x(i)} ${chosen.value===null ? bottom : y(chosen.value)})`}>
            <circle r="8" fill="var(--surface)" stroke={chosen.sample.errors.length ? 'var(--bad)' : data[active].spec.color} strokeWidth="2.5"/>
            {chosen.sample.errors.length ? <path d="M-3 -3L3 3M-3 3L3 -3" stroke="var(--bad)" strokeWidth="2"/> :
              <circle r="3.5" fill={data[active].spec.color}/>}
          </g>}
      </g>}
    </svg>
    {selection && <span className="chart-drag-label">{selection.start}–{selection.end}</span>}
    {plot.empty && <span className="empty-plot">No {metricKey.name.toLowerCase()} data {zoomed ? 'in this range' : 'for this run'}</span>}
    {i && <div className="chart-tooltip" aria-live="polite" style={{ left: x(i) > w / 2 ? undefined : side, right: x(i) > w / 2 ? side : undefined }}>
      <strong>Iteration {i}</strong>
      {Array.from({ length: shown }, (_, k) => {
        const row = first + k, v = cycling[row - data.length]
        if (row >= data.length) return <p className="ellipsis" key={'=' + v.key}>{v.key} = {cycleValue(v, i)}</p>
        const { spec, points } = data[row], point = points.get(i)
        const duplicates=point?.duplicateFailures
        const error=duplicates && duplicates.length>1
          ? 'Error '+(1+duplicates.indexOf(row===active && reading ? reading : duplicates[0]))+'/'+duplicates.length : 'Error'
        return <div key={spec.id} aria-current={keyboard && row===active || undefined}><Dot color={spec.color}/><span className="ellipsis">{spec.name}</span>
          <b className={point?.sample.errors.length ? 'red' : ''}>{point?.sample.errors.length ? error :
            duplicates ? 'Duplicate' : point?.value == null ? '—' : metricLabel(point.value, metricKey)}</b></div>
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
      <p className="hint">Drag across the plot to zoom, or press + and − to zoom around a reading. Shift and the left or right arrow move by one range. Press 0 to reset. Averages and rankings always use the full run.</p>
    </form>
  </Modal>
}

function ExploreChart({data,range,metricKey,hidden,hide,jump,close}:{
  data:Series[]; range:ChartRange; metricKey:Descriptor; hidden:string[]; hide:(ids:string[])=>void
  jump:(sample:Sample)=>void; close:()=>void
}) {
  type Column='failures' | 'low' | 'high'
  const [sort,setSort]=useState<{column:Column; descending:boolean}>()
  const [query,search]=useState('')
  const [failedOnly,filter]=useState(false)
  const rows=useMemo(()=>data.map(row=>({spec:row.spec,...chartHighlights([row],range)})),[data,range])
  const name=query.trim().toLowerCase()
  const matches=rows.filter(row=>(!failedOnly || row.failures.length) && row.spec.name.toLowerCase().includes(name))
  const table=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{ if (table.current) table.current.scrollTop=0 },[query,failedOnly,sort])
  if (sort) {
    const {column,descending}=sort
    const value=(row:typeof rows[number])=>column==='failures' ? row.failures.length : row[column]?.value
    matches.sort((a,b)=>{
      const left=value(a), right=value(b)
      if (left===undefined || right===undefined) return Number(left===undefined)-Number(right===undefined)
      return descending ? right-left : left-right
    })
  }
  const heading=(column:Column,title:string)=>{
    const current=sort?.column===column ? sort : undefined
    const desc=column!=='low'
    const next=!current ? {column,descending:desc} : current.descending===desc ? {column,descending:!desc} : undefined
    const Icon=!current ? ArrowDownUp : current.descending ? ArrowDown : ArrowUp
    return <th scope="col" aria-sort={!current ? undefined : current.descending ? 'descending' : 'ascending'}>
      <button className={current ? 'sorted' : ''} title={next ? 'Sort '+(next.descending ? 'descending' : 'ascending') : 'Restore process order'}
        onClick={()=>setSort(next)}>{title}<Icon size={13} aria-hidden/></button>
    </th>
  }
  const count=data.length-hidden.length
  const canIsolate=!!matches.length && (!!name || failedOnly)
  const onlyMatches=()=>{
    const ids=new Set(matches.map(row=>row.spec.id))
    hide(data.map(row=>row.spec.id).filter(id=>!ids.has(id)))
  }
  const reading=(kind:string, process:string, point?:ChartReading)=>{
    if (!point) return '—'
    const formatted=metricLabel(point.value,metricKey)
    const title=kind+' for '+process+' · '+formatted+' · Iteration '+point.sample.iteration
    return <button className="chart-reading" title={title} aria-label={title} onClick={()=>jump(point.sample)}>
      <span className="ellipsis">{formatted}</span><small>Iteration {point.sample.iteration}</small>
    </button>
  }
  return <Modal title="Explore chart" width={704} close={close} className="chart-browser"
    subtitle={metricKey.name+' · '+(range.start===range.end ? 'Iteration '+range.start : 'Iterations '+range.start+'–'+range.end)}
    footer={<><span className="hint" role="status">{count} of {data.length} shown on chart</span><span className="grow"/>
      <Button onClick={close} look="primary">Done</Button></>}>
    <div className="modal-body">
      <div className="row chart-filters">
        <input autoFocus type="search" aria-label="Find a chart process" aria-description="Press Enter to show only matching processes on the chart." placeholder="Find a process" value={query}
          onChange={e=>search(e.target.value)} onKeyDown={e=>{
            if (e.key==='Enter' && !e.nativeEvent.isComposing && canIsolate) { e.preventDefault(); onlyMatches() }
          }}/>
        <Button size="sm" aria-pressed={failedOnly} onClick={()=>filter(!failedOnly)}>With failures</Button>
        <Button size="sm" disabled={!canIsolate} onClick={onlyMatches}>Show only matches</Button>
        <Button size="sm" disabled={!hidden.length} onClick={()=>hide([])}>Show all</Button>
      </div>
      <div className="chart-readings" ref={table} style={{height:36+data.length*53}}>
        <table aria-label="Chart readings">
          <thead><tr><th scope="col">Process ({matches.length})</th>
            {heading('failures','Failures')}{heading('low','Lowest')}{heading('high','Highest')}
          </tr></thead>
          <tbody>{matches.map(({spec,failures,low,high})=>{
            const on=!hidden.includes(spec.id)
            const first=failures[0]
            return <tr key={spec.id}>
              <td><div className="row">
                <Checkbox label={'Show '+spec.name+' on chart'} value={on} disabled={on && count===1}
                  onChange={next=>hide(next ? hidden.filter(id=>id!==spec.id) : [...hidden,spec.id])}/>
                <Dot color={spec.color}/><span className="ellipsis" title={spec.name}>{spec.name}</span>
                <button className="link" aria-label={'Show only '+spec.name} disabled={on && count===1}
                  onClick={()=>hide(data.map(row=>row.spec.id).filter(id=>id!==spec.id))}>Only</button>
              </div></td>
              <td>{first ? <button className="chart-reading red" aria-label={'First failure for '+spec.name+' · Iteration '+first.iteration+' · '+label(failures.length,'failure')}
                onClick={()=>jump(first)}>{failures.length}<small>Iteration {first.iteration}</small></button> : '0'}</td>
              <td>{reading('Lowest',spec.name,low)}</td>
              <td>{reading('Highest',spec.name,high)}</td>
            </tr>
          })}</tbody>
        </table>
        {!matches.length && <p className="hint" role="status">No matching processes.</p>}
      </div>
      <p className="hint">Select a reading or failure count to jump to its first match. Low and high use successful measurements. Failures exclude warmups.</p>
      <p className="hint">On the plot, press <kbd>L</kbd> or <kbd>H</kbd> for the lowest or highest reading across shown processes. Use <kbd>F</kbd> or <kbd>Shift F</kbd> to step through failures.</p>
    </div>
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
  const full=useMemo(()=>({start:1,end:run.iterations}),[run.iterations])
  const [view,navigate]=useState<ChartRequest>({range:full})
  const [editor,edit]=useState<string>()
  const [exploring,explore]=useState(false)
  const lastJump=useRef<(ChartCursor & {range:ChartRange}) | undefined>(undefined)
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
    // Range controls and Show all can reflow a filtered legend. Only scroll the legend itself.
    const list=legend.current
    if (!list) return
    const reveal=()=>{
      const active=document.activeElement
      const target=active instanceof HTMLButtonElement && list.contains(active) ? active :
        hidden.length ? list.querySelector('[aria-pressed=true]') : null
      if (!target) return
      const item=target.getBoundingClientRect(), box=list.getBoundingClientRect()
      if (item.top<box.top || item.bottom>box.bottom) list.scrollTop+=item.top-box.top-4
    }
    reveal()
    if (!hidden.length) return
    const observer=new ResizeObserver(reveal)
    observer.observe(list)
    return ()=>observer.disconnect()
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
      const points=map.get(sample.processId)?.points
      if (points) addChartPoint(points,sample,metric(sample,key,run.task.options.units))
    }
    return [...map.values()]
  }, [run.task, run.samples, key])
  const visible = useMemo(() => all.filter(row => !hidden.includes(row.spec.id)), [all, hidden])
  const data = visible.length ? visible : all
  const {failures,highlights}=useMemo(()=>{
    // A live chart needs a count, but sorting failure targets can wait for the first jump.
    let failures=0, cache:ReturnType<typeof chartHighlights>
    if (!bars && run.failed) {
      for (const {points} of data) for (const {sample,duplicateFailures} of points.values())
        if (sample.errors.length && sample.iteration>=range.start && sample.iteration<=range.end) failures+=duplicateFailures?.length ?? 1
    }
    return {failures,highlights:()=>cache ??=chartHighlights(data,range)}
  },[bars,run.failed,data,range])
  function jump(sample:Sample) {
    const {iteration,processId}=sample
    if (hidden.includes(processId)) hide(hidden.filter(id=>id!==processId))
    if (bars) setChart({bars:false,metric:key})
    const target={range:bars ? full : range,iteration,processId,sample}
    lastJump.current=target
    navigate(target)
    explore(false)
  }
  function find(target:ChartJump, from?:ChartCursor) {
    const previous=lastJump.current
    const cursor=from ?? (previous?.range===range ? previous : undefined)
    const marks=highlights()
    const sample=target==='low' || target==='high' ? marks[target]?.sample : adjacentFailure(marks.failures,target==='previous',cursor)
    if (sample) jump(sample)
  }
  const highlight = data.some(row => row.spec.id === focused) ? focused : undefined
  const measured = all.some(row => row.points.size)
  const open = (spec: ProcessSpec, sample?: Sample) => inspect(spec, sample, key)
  function isolate(id: string) {
    hide(data.length === 1 && data[0].spec.id === id ? [] : all.map(row => row.spec.id).filter(other => other !== id))
  }
  const panel = <section className={`panel chart-panel ${expanded ? 'expanded' : ''}`} aria-label="Performance"
    onKeyDown={e=>{
      if (!measured || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing || e.key.toLowerCase()!=='e') return
      e.preventDefault()
      explore(true)
    }}>
    <div className="panel-heading chart-heading">
      <h2>{bars ? 'Averages' : 'Iterations'}</h2>
      {picker}
      <span className="grow" />
      <MetricMenu value={key} set={setKey} choices={choices}/>
      <span className="chart-tools">
        <IconButton icon={ChartLine} label="Show iterations" aria-pressed={!bars} onClick={() => setChart({bars:false,metric:key})}/>
        <IconButton icon={ChartColumn} label="Show averages" aria-pressed={bars} onClick={() => setChart({bars:true,metric:key})}/>
        {measured && <button type="button" aria-label="Explore chart" aria-haspopup="dialog" className="chart-explore"
          aria-keyshortcuts="e" title="Explore chart (E) · Find processes, failures and extreme readings" onClick={()=>explore(true)}>
          <ScanSearch size={17} aria-hidden/><span>Explore</span>
        </button>}
        <IconButton icon={expanded ? X : Expand} label={expanded ? 'Close full screen' : 'Expand chart'} onClick={() => { focus(undefined); expand(!expanded) }}/>
      </span>
    </div>
    <div className="chart-body">
      {measured ? bars ? <Bars data={data} highlight={highlight} metricKey={choices[key]} inspect={open}/> : <LinePlot data={data}
        highlight={highlight} variables={run.task.variables} metricKey={choices[key]} limit={run.iterations} view={view} navigate={navigate} edit={edit} inspect={open}
        find={find}/>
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
            navigate({range:full})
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
      {failures>0 && <div className="chart-failures" role="group" aria-label={label(failures,'failure')+' in view'}
        title="Failed measurements in the shown processes and range">
        <IconButton icon={ChevronLeft} size={15} label="Previous chart failure" title="Previous chart failure (Shift+F)" onClick={()=>find('previous')}/>
        <span>{failures}<span> failed</span></span>
        <IconButton icon={ChevronRight} size={15} label="Next chart failure" title="Next chart failure (F)" onClick={()=>find('next')}/>
      </div>}
      {hidden.length > 0 && <button className="show-series" aria-label="Show all chart processes"
        onClick={() => { hide([]); legend.current?.focus({preventScroll:true}) }}>Show all ({all.length})</button>}
    </div>
  </section>
  return <div ref={dialog} className={expanded ? 'overlay chart-overlay' : 'chart-container'}
    role={expanded ? 'dialog' : undefined} aria-modal={expanded || undefined} aria-label={expanded ? 'Expanded chart' : undefined}
    tabIndex={expanded ? -1 : undefined}>
    {panel}
    {exploring && <ExploreChart data={all} hidden={hidden} hide={hide} metricKey={choices[key]}
      range={bars ? full : range} close={()=>explore(false)} jump={jump}/>}
    {editor!==undefined && <RangeDialog initial={editor} range={range} limit={run.iterations} close={()=>edit(undefined)}
      apply={next=>{ navigate(next); edit(undefined) }}/>}
  </div>
}
