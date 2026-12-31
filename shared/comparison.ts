import { selected, type ProcessSpec, type Run, type Sample } from './model'
import { outputsMatch, outputValue } from './outputComparison'
import { catalog, processSeries, type Metric, type Statistic } from './stats'

function comparisonSide(run: Run, key: Metric, statistic: Statistic) {
  const choices = catalog(run.task.measurements)
  const descriptor = Object.hasOwn(choices,key) ? choices[key] : undefined
  const groups = new Map(processSeries(run,descriptor && key,statistic).map(({spec,value,samples}) => {
    if (run.state === 'running') value.issue = 'Run in progress'
    else if (run.state === 'stopped' || run.state === 'interrupted') value.issue = 'Run ' + run.state
    else if (run.state !== 'completed' || run.error) value.issue = 'Run error'
    else if (!descriptor) value.issue = 'Metric not recorded'
    return [spec.id, {spec, hasSamples:!!samples.length, ...value}]
  }))
  return { descriptor, groups }
}

export function comparisonRows(a: Run, b: Run, metric: Metric, statistic: Statistic = 'mean') {
  const left = comparisonSide(a,metric,statistic), right = comparisonSide(b,metric,statistic)
  const differentUnits = !!left.descriptor && !!right.descriptor && left.descriptor.unit !== right.descriptor.unit
  const specs = new Map([...left.groups,...right.groups])
  const rows = [...specs.values()].map(({spec:p}) => {
    const before = left.groups.get(p.id), after = right.groups.get(p.id)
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
  return { rows, metric, statistic, left:left.descriptor, right:right.descriptor, differentUnits }
}

type Rows = ReturnType<typeof comparisonRows>['rows']
export type ComparisonSort = { column:'process'|'before'|'after'|'difference'|'change'; descending:boolean }
export type ComparisonFilter = 'All'|'Faster'|'Slower'|'Higher'|'Lower'|'Same'|'Unavailable'

export function comparisonResults(rows: Rows, metric: Metric, query: string, filter: ComparisonFilter, sort?: ComparisonSort, minimum=0) {
  const speed = metric === 'time' || metric === 'throughput'
  const groups: ComparisonFilter[] = ['All',speed ? 'Slower' : 'Higher',speed ? 'Faster' : 'Lower','Same','Unavailable']
  const counts = Object.fromEntries(groups.map(group => [group,0]))
  const term = query.trim().toLowerCase()
  // Subtraction can put a boundary such as 0.2 → 0.3 just below 50%.
  const tolerance = Number.EPSILON * Math.max(100,minimum)
  let noPercent = 0
  const visible = rows.filter(({before,after,difference,change}) => {
    if (term && ![before,after].some(side => side?.spec.name.toLowerCase().includes(term))) return false
    if (minimum>0) {
      if (change===undefined) { noPercent++; return false }
      if (!change || minimum-Math.abs(change)>tolerance) return false
    }
    // A zero baseline still has a real absolute change, even without a percentage.
    const direction = difference === undefined ? 'Unavailable' : !difference ? 'Same'
      : (metric === 'throughput' ? difference < 0 : difference > 0) ? groups[1] : groups[2]
    counts.All++
    counts[direction]++
    return filter === 'All' || filter === direction
  })
  if (sort) {
    const {column,descending} = sort
    const sign = descending ? -1 : 1
    const reading = (row: Rows[number]) => column === 'before' || column === 'after' ? row[column]?.reading
      : column === 'difference' ? row.difference : row.change
    visible.sort((a,b) => {
      if (column === 'process') return sign * a.p.name.localeCompare(b.p.name)
      const left = reading(a), right = reading(b)
      if (left === undefined || right === undefined) return Number(left === undefined) - Number(right === undefined)
      return sign * (left - right)
    })
  }
  return { visible, groups, counts, noPercent }
}

type Position = {
  warmup:boolean; iteration:number
  // Undefined means missing. Null means a recovered journal has duplicates.
  a?:Sample|null; b?:Sample|null
}
type ProcessPair = {specA?:ProcessSpec; specB?:ProcessSpec}
type ProcessOutputs = ProcessPair & {warmups:Map<number,Position>; measured:Map<number,Position>}
type OutputPair = ProcessPair & Position & {id:string}
export type SavedSource = 'result' | 'stdout' | 'stderr' | 'exit'

// Align the union of recorded steps, including failed samples, independently
// of execution order. Never compare two processes just because names match.
export function savedOutputPairs(a:Run, b:Run) {
  const processes = new Map<string,ProcessOutputs>()
  for (const [run,side,spec] of [[a,'a','specA'],[b,'b','specB']] as const) {
    for (const p of selected(run.task)) {
      const group:ProcessOutputs = processes.get(p.id) ?? {warmups:new Map(),measured:new Map()}
      group[spec] = p
      processes.set(p.id,group)
    }
    for (const sample of run.samples) {
      const group = processes.get(sample.processId)
      if (!group?.[spec]) continue
      const {warmup,iteration} = sample
      const steps = warmup ? group.warmups : group.measured
      const step = steps.get(iteration)
      if (step) step[side] = step[side] === undefined ? sample : null
      else steps.set(iteration,{warmup,iteration,[side]:sample})
    }
  }
  const pairs:OutputPair[] = []
  for (const [id,{specA,specB,warmups,measured}] of processes) {
    for (const steps of [warmups,measured]) {
      for (const {warmup,iteration,a,b} of [...steps.values()].sort((x,y) => x.iteration-y.iteration))
        pairs.push({id,specA,specB,warmup,iteration,a,b})
    }
  }
  return pairs
}

// Changing the stream reuses the aligned records from both journals.
export function savedOutput({specA,specB,a,b}:OutputPair, source:SavedSource) {
  const sourceA = source === 'result' ? specA?.output : source
  const sourceB = source === 'result' ? specB?.output : source
  const left = a && sourceA ? outputValue(a,sourceA) : null
  const right = b && sourceB ? outputValue(b,sourceB) : null
  return {sourceA,sourceB,left,right,match:outputsMatch(left,right)}
}
