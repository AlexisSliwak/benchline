import { cycleLength, cyclePeriod, selected, variableReader, type Measurement, type Pair, type Run, type Sample } from './model'

export const metrics = {
  time: { title: 'Time', name: 'Execution time', unit: 'ms' },
  memory: { title: 'Memory', name: 'Peak memory', unit: 'MiB' },
  cpu: { title: 'CPU', name: 'CPU usage', unit: '%' },
  cpuTime: { title: 'CPU time', name: 'Total CPU time', unit: 'ms' },
  user: { title: 'User time', name: 'User CPU time', unit: 'ms' },
  system: { title: 'Kernel time', name: 'Kernel CPU time', unit: 'ms' },
  throughput: { title: 'Throughput', name: 'Throughput', unit: 'units/s' },
  size: { title: 'Output', name: 'Output size', unit: 'B' },
  faults: { title: 'Page faults', name: 'Page faults', unit: '' },
  switches: { title: 'Context switches', name: 'Context switches', unit: '' }
} as const
export type Metric = keyof typeof metrics | `output:${string}`
export interface Descriptor { name: string; title: string; unit: string }
export function catalog(list: Measurement[] = []): Record<Metric, Descriptor> {
  const choices: Record<Metric, Descriptor> = { ...metrics }
  for (const item of list) choices[`output:${item.id}`] = { name:item.name, title:item.name, unit:item.unit }
  return choices
}
export const MiB = 1024 * 1024
const reading = (v: number) => Number.isFinite(v) ? v : null
export function metric(s: Sample, key: Metric, units = 1): number | null {
  if (key === 'time') return s.wallMs
  const cpu = s.userMs === null || s.systemMs === null ? null : reading(s.userMs + s.systemMs)
  switch (key) {
    case 'memory': return s.rss === null ? null : s.rss / MiB
    case 'cpu': return !s.wallMs || cpu === null ? null : reading(100 * cpu / s.wallMs)
    case 'cpuTime': return cpu
    case 'user': return s.userMs
    case 'system': return s.systemMs
    case 'throughput': return !s.wallMs ? null : reading(1000 * units / s.wallMs)
    case 'size': return s.resultBytes
    case 'faults': return s.faults
    case 'switches': return s.switches
    default: {
      const id = key.slice(7)
      return s.reported && Object.hasOwn(s.reported, id) ? reading(s.reported[id]) : null
    }
  }
}
const finite = (v: number | null): v is number => Number.isFinite(v)
export function stats(values: Array<number | null>) {
  const readings = values.filter(finite)
  const data = readings.length > 1 ? new Float64Array(readings).sort() : readings
  const count = data.length
  if (!count) return null
  let sum = 0
  for (let i = 0; i < count; i++) sum += data[i]
  const mean = sum / count
  const quantile = (fraction: number) => {
    const pos = fraction * (count - 1)
    const base = Math.floor(pos)
    return data[base] + (data[Math.ceil(pos)] - data[base]) * (pos - base)
  }
  let squares = 0
  for (let i = 0; i < count; i++) squares += (data[i] - mean) ** 2
  const sd = count > 1 ? Math.sqrt(squares / (count - 1)) : 0
  return { count, mean, min: data[0], max: data[count - 1], median: quantile(.5), p95: quantile(.95),
    sd, cv: mean ? sd / Math.abs(mean) * 100 : null }
}
interface InputGroup {
  values: string[]
  processes: Map<string, Sample[]>
}

/** Combine repeated input tuples even when processes run in unrelated orders. */
export function groupByInput(variables: Pair[], samples: Sample[]) {
  const varying = variables.filter(v => v.cycle)
  const readers = varying.map(variableReader)
  // Repeated list positions reuse the tuple. Different positions can still
  // carry identical values, so group by exact values within the first cycle.
  const period = cyclePeriod(varying.map(v=>cycleLength(v.value,samples.length)),samples.length)
  // Number each distinct long value instead of copying it into every key. A number never matches quoted text.
  const ids = new Map<string, number>()
  const id = (value: string) => {
    if (value.length < 64) return value
    let n = ids.get(value)
    if (n === undefined) ids.set(value, n = ids.size)
    return n
  }
  const groups = new Map<string, InputGroup>()
  const byPosition = new Map<number, InputGroup>()
  for (const sample of samples) {
    if (sample.warmup) continue
    const position = period ? (sample.iteration-1)%period+1 : sample.iteration
    let group = byPosition.get(position)
    if (!group) {
      const values = readers.map(read => read(position))
      const key = JSON.stringify(values.map(id))
      group = groups.get(key)
      if (!group) {
        group = { values, processes:new Map() }
        groups.set(key, group)
      }
      byPosition.set(position,group)
    }
    const list = group.processes.get(sample.processId) ?? []
    list.push(sample)
    group.processes.set(sample.processId,list)
  }
  return { names:varying.map(v => v.key), rows:[...groups.values()] }
}

export function summarize(samples: Sample[], key: Metric, units = 1) {
  return stats(samples.filter(s => !s.warmup && !s.errors.length).map(s => metric(s, key, units)))
}

// Repeated or out-of-range entries leave a gap.
function complete(samples: Sample[], expected: number) {
  if (samples.length !== expected) return false
  if (samples.every((s,i) => s.iteration === i + 1)) return true
  const seen = new Uint8Array(expected)
  for (const s of samples) seen[s.iteration - 1] = 1
  return !seen.includes(0)
}

export const statistics = { mean: 'Mean', median: 'Median', p95: '95th percentile' }
export type Statistic = keyof typeof statistics

export function processSeries(run: Run, key?: Metric, statistic: Statistic = 'mean') {
  const groups = new Map(selected(run.task).map(spec => [spec.id, {spec, samples:new Array<Sample>()}]))
  for (const s of run.samples) groups.get(s.processId)?.samples.push(s)
  return [...groups.values()].map(({spec, samples}) => {
    const warmups = samples.filter(s => s.warmup)
    const measured = warmups.length ? samples.filter(s => !s.warmup) : samples
    const errors = samples.filter(s => s.errors.length)
    const passed = errors.length ? measured.filter(s => !s.errors.length) : measured
    const failed = measured.length - passed.length
    const summary = key ? stats(passed.map(s => metric(s,key,run.task.options.units))) : null
    const count = summary?.count ?? 0
    const mean = summary && Number.isFinite(summary.mean) ? summary.mean : undefined
    // A mean can overflow even when both percentiles are finite, or vice versa.
    const selectedValue = summary?.[statistic]
    const reading = Number.isFinite(selectedValue) ? selectedValue : undefined
    let issue
    if (errors.length > failed) issue = failed ? 'Warmup and iteration errors' : 'Warmup failed'
    else if (failed) issue = failed + (failed === 1 ? ' failed iteration' : ' failed iterations')
    else if (!complete(measured,run.iterations)) issue = 'Incomplete iterations'
    else if (!complete(warmups,run.task.options.warmups)) issue = 'Incomplete warmups'
    else if (count !== run.iterations) issue = 'Missing metric values'
    else if (reading === undefined) issue = statistics[statistic] + ' unavailable'
    const value = {mean, reading, count, expected:run.iterations, issue}
    return {spec, samples, errors, measured:measured.length, passed, summary, value}
  })
}

export function processResults(run: Run) {
  const results = processSeries(run,'time').map(({spec,samples,errors,measured,passed,summary:time,value}) => {
    let memory, sum = 0, count = 0
    for (const s of passed) {
      if (finite(s.rss)) memory = Math.max(memory ?? -Infinity, s.rss / MiB)
      const cpu = metric(s,'cpu')
      if (!finite(cpu)) continue
      sum += cpu
      count++
    }
    return { spec, samples, errors:errors.length, firstError:errors[0], measured, time, memory,
      cpu: count ? sum / count : undefined, complete: !value.issue, issue:value.issue }
  })
  const ranking = run.state !== 'completed' || run.error ? [] : results
    .flatMap(({spec, time, complete}) => complete && time ? [{spec, time}] : [])
    .sort((a, b) => a.time.mean - b.time.mean)
  return { byId: new Map(results.map(result => [result.spec.id, result])), ranking }
}
export type ProcessResults = ReturnType<typeof processResults>

// Estimate the unfinished commands, including an active one in full, and the gaps between them.
// Grouped runs can have many samples for one process before we know anything about the next.
export function estimatedWork(run:Run, results:ProcessResults) {
  const left=run.total-run.completed
  if (run.state!=='running' || run.failed || run.error || left<=0 || results.byId.size!==run.processes) return
  let commands=0, ms=(left-1)*run.task.options.delayMs
  for (const {measured,time,errors} of results.byId.values()) {
    if (errors || !time || time.count!==measured || measured>run.iterations) return
    const count=run.iterations-measured
    ms+=count*time.mean
    commands+=count
  }
  if (commands===left && Number.isFinite(ms) && ms>=0) return ms
}
