import { selected, variableReader, type Measurement, type Pair, type Run, type Sample } from './model'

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
export function metric(s: Sample, key: Metric, units = 1): number | null {
  const cpu = s.userMs === null || s.systemMs === null ? null : s.userMs + s.systemMs
  switch (key) {
    case 'time': return s.wallMs
    case 'memory': return s.rss === null ? null : s.rss / MiB
    case 'cpu': return !s.wallMs || cpu === null ? null : 100 * cpu / s.wallMs
    case 'cpuTime': return cpu
    case 'user': return s.userMs
    case 'system': return s.systemMs
    case 'throughput': return !s.wallMs ? null : 1000 * units / s.wallMs
    case 'size': return s.resultBytes
    case 'faults': return s.faults
    case 'switches': return s.switches
    default: return s.reported?.[key.slice(7)] ?? null
  }
}
export function stats(values: Array<number | null>) {
  const data = values.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b)
  if (!data.length) return null
  const count = data.length
  const mean = data.reduce((sum, v) => sum + v, 0) / count
  const quantile = (fraction: number) => {
    const pos = fraction * (count - 1)
    const base = Math.floor(pos)
    return data[base] + (data[Math.ceil(pos)] - data[base]) * (pos - base)
  }
  const variance = count > 1 ? data.reduce((s, v) => s + (v - mean) ** 2, 0) / (count - 1) : 0
  return { count, mean, min: data[0], max: data[count - 1], median: quantile(.5), p95: quantile(.95),
    sd: Math.sqrt(variance), cv: mean ? Math.sqrt(variance) / Math.abs(mean) * 100 : null }
}
interface InputGroup {
  values: string[]
  processes: Map<string, Sample[]>
}

/** Combine repeated input tuples even when processes run in unrelated orders. */
export function groupByInput(variables: Pair[], samples: Sample[]) {
  const varying = variables.filter(v => v.cycle)
  const readers = varying.map(variableReader)
  // Number each distinct long value instead of copying it into every key. A number never matches quoted text.
  const ids = new Map<string, number>()
  const id = (value: string) => {
    if (value.length < 64) return value
    let n = ids.get(value)
    if (n === undefined) ids.set(value, n = ids.size)
    return n
  }
  const groups = new Map<string, InputGroup>()
  const byIteration = new Map<number, InputGroup>()
  for (const sample of samples) {
    if (sample.warmup) continue
    let group = byIteration.get(sample.iteration)
    if (!group) {
      const values = readers.map(read => read(sample.iteration))
      const key = JSON.stringify(values.map(id))
      group = groups.get(key)
      if (!group) {
        group = { values, processes:new Map() }
        groups.set(key, group)
      }
      byIteration.set(sample.iteration,group)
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

/** Rank the recorded selection, even when the editable task has since changed. */
export function processResults(run: Run) {
  const groups = new Map<string, Sample[]>()
  for (const sample of run.samples) {
    const group = groups.get(sample.processId)
    if (group) group.push(sample)
    else groups.set(sample.processId, [sample])
  }
  const results = selected(run.task).map(spec => {
    const samples = groups.get(spec.id) ?? []
    const errors = samples.filter(s => s.errors.length)
    return {
      spec, samples, errors: errors.length, firstError: errors[0],
      measured: samples.filter(s => !s.warmup).length,
      time: summarize(samples, 'time'), memory: summarize(samples, 'memory')?.max,
      cpu: summarize(samples, 'cpu')?.mean
    }
  })
  const ranking = results.flatMap(({spec, time, errors}) =>
    run.state === 'completed' && !run.error && !errors && time?.count === run.iterations && Number.isFinite(time.mean)
      ? [{spec, time}] : []
  ).sort((a, b) => a.time.mean - b.time.mean)
  return { byId: new Map(results.map(result => [result.spec.id, result])), ranking }
}
export type ProcessResults = ReturnType<typeof processResults>
