import type { Run } from './model'
import { catalog, processSeries, type Metric, type Statistic } from './stats'

function comparisonSide(run: Run, key: Metric, statistic: Statistic) {
  const choices = catalog(run.task.measurements)
  const descriptor = Object.hasOwn(choices,key) ? choices[key] : undefined
  const groups = new Map(processSeries(run,descriptor && key,statistic).map(({spec,value}) => {
    if (run.state === 'running') value.issue = 'Run in progress'
    else if (run.state !== 'completed') value.issue = 'Run ' + run.state
    else if (run.error) value.issue = 'Run error'
    else if (!descriptor) value.issue = 'Metric not recorded'
    return [spec.id, {spec, value}]
  }))
  return { descriptor, groups }
}

export function comparisonRows(a: Run, b: Run, metric: Metric, statistic: Statistic = 'mean') {
  const left = comparisonSide(a,metric,statistic), right = comparisonSide(b,metric,statistic)
  const differentUnits = !!left.descriptor && !!right.descriptor && left.descriptor.unit !== right.descriptor.unit
  const specs = new Map([...left.groups,...right.groups])
  const rows = [...specs.values()].map(({spec:p}) => {
    const before = left.groups.get(p.id)?.value, after = right.groups.get(p.id)?.value
    let reason = !before ? 'Only in B' : !after ? 'Only in A' : differentUnits ? 'Units differ' :
      [before.issue && 'A · ' + before.issue, after.issue && 'B · ' + after.issue].filter(Boolean).join('\n')
    let difference, change
    if (!reason && before?.reading !== undefined && after?.reading !== undefined) {
      const delta = after.reading - before.reading
      if (Number.isFinite(delta)) difference = delta
      if (before.reading === 0) reason = 'Zero baseline'
      else {
        const percent = delta / Math.abs(before.reading) * 100
        if (Number.isFinite(percent)) change = percent
        else reason = 'Change out of range'
      }
    }
    return { p, before, after, difference, change, reason }
  })
  return { rows, left:left.descriptor, right:right.descriptor, differentUnits }
}
