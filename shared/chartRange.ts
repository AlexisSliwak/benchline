export type ChartRange = {start:number; end:number}
export type ChartRequest = {range:ChartRange; iteration?:number}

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
