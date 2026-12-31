import type { Sample } from './model'

export type ChartRange = {start:number; end:number}
export type ChartRequest = {range:ChartRange; iteration?:number; processId?:string; sample?:Sample}

export function shiftRange(range:ChartRange, delta:number, total:number):ChartRange {
  const span=range.end-range.start
  const start=Math.max(1,Math.min(total-span,range.start+delta))
  return {start,end:start+span}
}

export function chartRequest(value:string, range:ChartRange, total:number):ChartRequest | undefined {
  const match=/^(\d+)(?:\s*[-–—]\s*(\d+))?$/.exec(value.trim())
  if (!match) return
  const start=Number(match[1]), end=Number(match[2] ?? start)
  if (start<1 || end<start || end>total) return
  if (match[2]) return {range:{start,end}}
  // A jump outside the current view keeps the zoom level and centers the target where possible.
  if (start<range.start || start>range.end) {
    const center=range.start+Math.floor((range.end-range.start+1)/2)
    range=shiftRange(range,start-center,total)
  }
  return {range,iteration:start}
}

export function zoomRange(range:ChartRange, total:number, zoomIn:boolean, iteration=Math.floor((range.start+range.end)/2)):ChartRange {
  const width=range.end-range.start+1
  const size=zoomIn ? Math.ceil(width/2) : Math.min(total,width*2)
  const start=Math.max(1,Math.min(total-size+1,iteration-Math.floor(size/2)))
  return {start,end:start+size-1}
}

// Compress only the drawn line, never the readings used by the cursor or
// statistics. Each uninterrupted stretch gets its own path so gaps stay open.
export function denseLine(points:readonly {x:number; y:number}[]) {
  let path=''
  function append(i:number) {
    const {x,y}=points[i]
    path+=(path ? 'L' : 'M')+Math.round(x*100)/100+','+Math.round(y*100)/100
  }
  for (let start=0; start<points.length;) {
    const column=Math.floor(points[start].x)
    let low=start, high=start, end=start+1
    while (end<points.length && Math.floor(points[end].x)===column) {
      if (points[end].y<points[low].y) low=end
      if (points[end].y>points[high].y) high=end
      end++
    }
    if (end-start<=4) {
      for (let i=start;i<end;i++) append(i)
    } else {
      // Keep entry and exit plus the extrema, in their original time order.
      append(start)
      const first=Math.min(low,high), last=Math.max(low,high)
      if (first>start && first<end-1) append(first)
      if (last>first && last<end-1) append(last)
      append(end-1)
    }
    start=end
  }
  return path
}

export type ChartPoint = {sample:Sample; value:number|null; duplicateFailures?:Sample[]}
export type ChartReading = {sample:Sample; value:number}
export type ChartCursor = {iteration:number; processId?:string; sample?:Sample}

// Only a recovered journal can repeat a step. Keep all its errors and never guess a reading.
export function addChartPoint(points:Map<number,ChartPoint>, sample:Sample, value:number|null) {
  const prior=points.get(sample.iteration)
  if (!prior) {
    points.set(sample.iteration,{sample,value})
    return
  }
  prior.value=null
  const errors=prior.duplicateFailures ??= prior.sample.errors.length ? [prior.sample] : []
  if (sample.errors.length) errors.push(sample)
  if (errors.length) prior.sample=errors[0]
}

export function chartHighlights(data:readonly {points:ReadonlyMap<number,ChartPoint>}[], {start,end}:ChartRange) {
  let low:ChartReading|undefined, high:ChartReading|undefined
  const failures:Sample[]=[]
  for (const {points} of data) for (const {sample,value,duplicateFailures} of points.values()) {
    const i=sample.iteration
    if (sample.warmup || i<start || i>end) continue
    if (duplicateFailures) failures.push(...duplicateFailures)
    else if (sample.errors.length) failures.push(sample)
    else if (value!==null && Number.isFinite(value)) {
      if (!low || value<low.value || (value===low.value && i<low.sample.iteration)) low={sample,value}
      if (!high || value>high.value || (value===high.value && i<high.sample.iteration)) high={sample,value}
    }
  }
  // Stable sort keeps simultaneous failures in legend order, even for shuffled or grouped runs.
  failures.sort((a,b)=>a.iteration-b.iteration)
  return {low,high,failures}
}

export function adjacentFailure(failures:readonly Sample[], backwards:boolean, from?:ChartCursor) {
  if (!failures.length) return
  if (from) {
    const index=from.sample ? failures.indexOf(from.sample) :
      failures.findIndex(s=>s.iteration===from.iteration && s.processId===from.processId)
    if (index>=0) return failures.at((index+(backwards ? -1 : 1))%failures.length)
    const target=backwards ? failures.findLast(s=>s.iteration<=from.iteration) : failures.find(s=>s.iteration>=from.iteration)
    if (target) return target
  }
  return failures.at(backwards ? -1 : 0)
}
