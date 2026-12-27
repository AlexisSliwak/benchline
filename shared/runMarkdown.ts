import { selected, type Run } from './model'
import { processLabels } from './processLabels'
import { metric, metrics, processSeries } from './stats'

export const defaultSummaryColumns = { median:true, p95:false, range:true, variation:false }
type SummaryMetric = keyof typeof metrics
const builtIn = (key: string): key is SummaryMetric => Object.hasOwn(metrics,key)

/** Always allow the original timing report, even when every execution failed. */
export function summaryMetrics(run: Run) {
  const ids = new Set(selected(run.task).map(p => p.id))
  return Object.keys(metrics).filter(builtIn).filter(key => key === 'time' ||
    run.samples.some(s => !s.warmup && !s.errors.length && ids.has(s.processId) &&
      Number.isFinite(metric(s,key,run.task.options.units))))
}

function visibleName(name: string) {
  // Drop line breaks and hidden or reordering characters. Joiners belong to emoji and some scripts.
  const text = name.replace(/(?:(?![\u200c\u200d])[\s\p{C}])+/gu,' ').trim()
  return /[^\s\p{C}]/u.test(text) ? text : ''
}

/** Code spans stop names from adding Markdown, HTML, links or mentions. */
function codeSpan(text: string) {
  const longest = Math.max(0,...Array.from(text.matchAll(/`+/g),([ticks]) => ticks.length))
  const fence = '`'.repeat(longest + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  // Tables split on pipes before reading code. A backslash next to an escaped pipe would undo the escape.
  return fence + pad + text.replace(/\\(?=\|)/g,'\\ ').replaceAll('|','\\|') + pad + fence
}

const formats: Intl.NumberFormat[] = []
/** Two decimals like the rest of the app, three in seconds, or three significant digits for means below one. */
function formatter(mean: number, scale: number) {
  const unit = mean / scale
  const places = unit > 0 && unit < 1 ? Math.min(9, 2 - Math.floor(Math.log10(unit))) : scale > 1 ? 3 : 2
  formats[places] ??= new Intl.NumberFormat('en-US',{ minimumFractionDigits:places, maximumFractionDigits:places })
  const smallest = 10 ** -places
  return (value: number) => {
    const n = value / scale
    if (!Number.isFinite(n)) return '—'
    if (n >= 1e9) return n.toExponential(2)
    return n > 0 && n < smallest / 2 ? '<' + smallest.toFixed(places) : formats[places].format(n)
  }
}

/** Changing presentation or the baseline should never regroup and sort the samples. */
export function prepareSummary(run: Run, requested: SummaryMetric = 'time') {
  // Custom metric labels, units and readings can all contain private data.
  const key = builtIn(requested) ? requested : 'time'
  const ended = run.state === 'stopped' ? 'Stopped early' : run.error || run.state === 'interrupted' ? 'Interrupted' :
    run.state === 'running' ? 'Running' : ''
  const rows = processSeries(run,key).map(({spec,samples,summary,value:{issue,mean}},i) => {
    const status = !samples.length ? 'Not run' : key === 'time' && issue === 'Missing metric values' ? 'Missing times' : issue ?? 'Passed'
    const eligibleMean = run.state === 'completed' && !run.error && !issue ? mean : undefined
    return {id:'p' + (i+1),name:spec.name,summary,status,eligibleMean}
  })
  const eligible = rows.flatMap(row => row.eligibleMean === undefined ? [] : [row.eligibleMean])
  const clean = !ended && !run.failed && eligible.length === rows.length
  const highest = key === 'throughput'
  const reference = eligible.length > 1 ? (highest ? Math.max : Math.min)(...eligible) : 0
  // Zero is a valid reading, but only a positive mean can be the denominator.
  const canCompare = eligible.length > 1 && eligible.some(mean => mean > 0)
  const { example, completed, total, failed, iterations } = run
  return {run:{example,completed,total,failed,iterations},key,rows,clean,ended,reference,highest,canCompare,compared:eligible.length}
}

function summary(data: ReturnType<typeof prepareSummary>, includeNames: boolean, requested: string, encode: (name: string) => string) {
  const automatic = data.highest ? 'Highest mean' : 'Lowest mean'
  const baselines: Record<string,string> = {auto:data.canCompare ? automatic : 'Unavailable'}
  const names = data.rows.map(({id,name,eligibleMean},i) => {
    const visible = includeNames && visibleName(name)
    const number = 'Process ' + (i+1)
    if (data.canCompare && eligibleMean !== undefined && eligibleMean > 0) {
      baselines[id] = visible ? (i+1) + ' · ' + visible : number
    }
    return visible ? encode(visible) : number
  })
  if (data.canCompare) baselines.none = 'No ratios'
  const baseline = Object.hasOwn(baselines,requested) ? requested : 'auto'
  const chosen = data.rows.find(row => row.id === baseline)
  const reference = baseline === 'none' ? 0 : chosen?.eligibleMean ?? data.reference
  const direction = chosen ? 'baseline' : data.highest ? 'highest' : 'lowest'
  // Distinct saved names may look the same after removing invisible characters.
  const labels = processLabels(names,(name,n)=>name+' (Process '+n+')')
  const rows = data.rows.map(({id,summary,status,eligibleMean},i) => {
    const ratio = reference && eligibleMean !== undefined ? eligibleMean / reference : undefined
    return {label:labels[i],summary,status,ratio,isBaseline:id === baseline}
  })
  return {...data,rows,reference,direction,baselines,baseline}
}

export function summaryPreview(data: ReturnType<typeof prepareSummary>, includeNames: boolean, columns = defaultSummaryColumns,
  format: 'markdown' | 'tsv' = 'markdown', baseline = 'auto') {
  const spreadsheet = format === 'tsv'
  const table = summary(data,includeNames,baseline,spreadsheet ? spreadsheetName : codeSpan)
  const text = spreadsheet ? tsv(table,columns) : markdown(table,columns)
  return {text,baselines:table.baselines,baseline:table.baseline,canCompare:data.canCompare}
}

function unitSuffix(key: SummaryMetric) {
  const {unit} = metrics[key]
  return unit ? ' (' + unit + ')' : ''
}

export function runMarkdown(run: Run, includeNames: boolean, columns = defaultSummaryColumns, metric: SummaryMetric = 'time', baseline = 'auto') {
  return summaryPreview(prepareSummary(run,metric),includeNames,columns,'markdown',baseline).text
}

function markdown(data: ReturnType<typeof summary>, columns: typeof defaultSummaryColumns) {
  const {run,key,rows,clean,ended,reference,direction,compared} = data
  const means = rows.flatMap(({summary}) => summary && Number.isFinite(summary.mean) ? [summary.mean] : [])
  const seconds = metrics[key].unit === 'ms' && means.length > 0 && means.every(mean => mean >= 1000)
  const unit = seconds ? ' (s)' : unitSuffix(key)

  const measures = ['Mean ± SD' + unit]
  if (columns.median) measures.push('Median' + unit)
  if (columns.p95) measures.push('P95' + unit)
  if (columns.range) measures.push('Min–max' + unit)
  if (columns.variation) measures.push('Variation')
  const head = ['Process',...measures,'Samples']
  if (reference) head.push('Relative')
  if (!clean) head.push('Status')
  const body = rows.map(({label,summary,status,ratio,isBaseline}) => {
    const row = [label]
    if (summary && Number.isFinite(summary.mean)) {
      const format = formatter(summary.mean,seconds ? 1000 : 1)
      // One sample has no spread to report.
      row.push(format(summary.mean) + (summary.count > 1 ? ' ± ' + format(summary.sd) : ''))
      if (columns.median) row.push(format(summary.median))
      if (columns.p95) row.push(format(summary.p95))
      if (columns.range) row.push(format(summary.min) + '–' + format(summary.max))
      if (columns.variation) {
        const { cv, count } = summary
        row.push(count > 1 && cv !== null && Number.isFinite(cv) ? formatter(cv,1)(cv) + '%' : '—')
      }
    } else row.push(...measures.map(() => '—'))
    row.push((summary?.count ?? 0) + '/' + run.iterations)
    if (reference) {
      row.push(isBaseline ? 'Baseline' : ratio === undefined || !Number.isFinite(ratio) ? '—' :
        ratio > 1 && ratio < 1.005 ? '<1.01×' : ratio < 1 && ratio >= .995 ? '>0.99×' : formatter(1,1)(ratio) + '×')
    }
    if (!clean) row.push(status)
    return row
  })

  // Aligned columns keep the plain text readable. A long name only widens its own row.
  const table = [head,...body]
  const widths = head.map((_,column) => Math.min(20, Math.max(...table.map(row => row[column].length))))
  const text = (column: number) => column === 0 || head[column] === 'Status'
  const lines = table.map(row => '| ' + row.map((cell,i) => text(i) ? cell.padEnd(widths[i]) : cell.padStart(widths[i])).join(' | ') + ' |')
  lines.splice(1,0,'| ' + widths.map((width,i) => text(i) ? '-'.repeat(width) : '-'.repeat(width - 1) + ':').join(' | ') + ' |')

  const executions = run.completed + '/' + run.total + ' executions '
  const title = `**Benchline ${run.example ? 'example data' : 'results'}**`
  const status = [title, key !== 'time' && metrics[key].name, ended || 'Completed',
    executions + (clean ? 'passed' : 'recorded'), run.failed && run.failed + ' failed']
  const notes = key === 'time' ? ['Wall time per execution, including startup.'] : []
  notes.push('Samples are successful ' + (key === 'time' ? 'timings' : 'readings') + ' out of planned iterations, without warmups.')
  if (key === 'throughput') notes.push('Higher throughput means more work units per second.')
  if (key === 'cpu') notes.push('CPU usage can exceed 100% with multiple threads.')
  if (columns.p95) notes.push('P95 is the 95th percentile.')
  if (columns.variation) notes.push('Variation is the sample standard deviation as a percentage of the mean.')
  const qualified = key === 'time' ? 'passed every execution' : 'passed every execution with complete readings'
  if (reference) notes.push('Relative is mean ÷ ' + direction + ' mean' +
    (compared < rows.length ? ' among the ' + compared + ' processes that ' + qualified + '.' : '.'))
  else if (rows.length > 1 && compared < 2) notes.push(ended ? 'This run is incomplete, so its processes are not compared.' :
    'Fewer than two processes ' + qualified + ', so none are compared.')
  else if (compared > 1 && data.baseline === 'auto') notes.push('The ' + direction + ' mean is zero, so ratios are unavailable.')
  return [status.filter(Boolean).join(' · '),lines.join('\n'),notes.join('\n')].join('\n\n')
}

// Keep leading quotes from swallowing delimiters and formula markers from becoming active on paste.
function spreadsheetName(name: string) {
  return /^[\s\p{C}]*[=+@"＝＋－＠-]/u.test(name) ? "'" + name : name
}

/** Unrounded numbers in fixed units, one value per cell. Empty cells mean unavailable. */
export function runTsv(run: Run, includeNames: boolean, columns = defaultSummaryColumns, metric: SummaryMetric = 'time', baseline = 'auto') {
  return summaryPreview(prepareSummary(run,metric),includeNames,columns,'tsv',baseline).text
}

function tsv(data: ReturnType<typeof summary>, columns: typeof defaultSummaryColumns) {
  const {run,key,rows,ended,reference,direction} = data
  const unit = unitSuffix(key)
  const head = ['Process','Metric','Status','Mean' + unit,'SD' + unit]
  if (columns.median) head.push('Median' + unit)
  if (columns.p95) head.push('P95' + unit)
  if (columns.range) head.push('Min' + unit,'Max' + unit)
  if (columns.variation) head.push('Variation (%)')
  head.push('Samples','Planned')
  if (reference) head.push('Mean / ' + direction + ' mean')
  if (direction === 'baseline') head.push('Baseline')
  head.push('Run','Recorded executions','Planned executions','Failed executions')
  const state = (run.example ? 'Example data · ' : '') + (ended || 'Completed')
  const number = (n: number | null | undefined) => Number.isFinite(n) ? String(n) : ''
  const body = rows.map(({label,summary:s,status,ratio,isBaseline}) => {
    const spread = s && s.count > 1 ? s : null
    const row = [label,metrics[key].name,status,number(s?.mean),number(spread?.sd)]
    if (columns.median) row.push(number(s?.median))
    if (columns.p95) row.push(number(s?.p95))
    if (columns.range) row.push(number(s?.min),number(s?.max))
    if (columns.variation) row.push(number(spread?.cv))
    row.push(number(s?.count ?? 0),number(run.iterations))
    if (reference) row.push(number(ratio))
    if (direction === 'baseline') row.push(isBaseline ? 'Yes' : 'No')
    row.push(state,number(run.completed),number(run.total),number(run.failed))
    return row
  })
  return [head,...body].map(row => row.join('\t')).join('\n')
}
