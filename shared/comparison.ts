import { selected, type Run, type Sample } from './model'
import { catalog, summarize, type Metric } from './stats'

// A recovered journal can repeat an iteration while omitting another.
function complete(samples: Sample[], expected: number) {
  return samples.length === expected && samples.every(s => s.iteration >= 1 && s.iteration <= expected) &&
    new Set(samples.map(s => s.iteration)).size === expected
}

function comparisonSide(run: Run, metric: Metric) {
  const choices = catalog(run.task.measurements)
  const descriptor = Object.hasOwn(choices,metric) ? choices[metric] : undefined
  const processes = selected(run.task)
  const groups = new Map<string, Sample[]>()
  for (const p of processes) groups.set(p.id, [])
  for (const sample of run.samples) groups.get(sample.processId)?.push(sample)

  function measure(id: string) {
    const samples = groups.get(id)
    if (!samples) return
    const warmups = samples.filter(s => s.warmup)
    const measured = samples.filter(s => !s.warmup)
    const summary = descriptor && summarize(measured,metric,run.task.options.units)
    const count = summary?.count ?? 0
    const mean = summary && Number.isFinite(summary.mean) ? summary.mean : undefined
    const failed = measured.filter(s => s.errors.length).length
    // A sibling's failures do not disqualify a complete series.
    let issue
    if (run.state === 'running') issue = 'Run in progress'
    else if (run.state !== 'completed') issue = 'Run ' + run.state
    else if (run.error) issue = 'Run error'
    else if (!descriptor) issue = 'Metric not recorded'
    else if (warmups.some(s => s.errors.length)) issue = failed ? 'Warmup and iteration errors' : 'Warmup failed'
    else if (failed) issue = failed + (failed === 1 ? ' failed iteration' : ' failed iterations')
    else if (!complete(measured,run.iterations)) issue = 'Incomplete iterations'
    else if (!complete(warmups,run.task.options.warmups)) issue = 'Incomplete warmups'
    else if (count !== run.iterations) issue = 'Missing metric values'
    else if (mean === undefined) issue = 'Mean unavailable'
    return { mean, count, expected:run.iterations, issue }
  }
  return { descriptor, processes, measure }
}

export function comparisonRows(a: Run, b: Run, metric: Metric) {
  const left = comparisonSide(a,metric), right = comparisonSide(b,metric)
  const differentUnits = !!left.descriptor && !!right.descriptor && left.descriptor.unit !== right.descriptor.unit
  const specs = new Map([...left.processes,...right.processes].map(p => [p.id,p]))
  const rows = [...specs.values()].map(p => {
    const before = left.measure(p.id), after = right.measure(p.id)
    let reason = !before ? 'Only in B' : !after ? 'Only in A' : differentUnits ? 'Units differ' :
      [before.issue && 'A · ' + before.issue, after.issue && 'B · ' + after.issue].filter(Boolean).join('\n')
    let difference, change
    if (!reason && before?.mean !== undefined && after?.mean !== undefined) {
      const delta = after.mean - before.mean
      if (Number.isFinite(delta)) difference = delta
      if (before.mean === 0) reason = 'Zero baseline'
      else {
        const percent = delta / Math.abs(before.mean) * 100
        if (Number.isFinite(percent)) change = percent
        else reason = 'Change out of range'
      }
    }
    return { p, before, after, difference, change, reason }
  })
  return { rows, left:left.descriptor, right:right.descriptor, differentUnits }
}
