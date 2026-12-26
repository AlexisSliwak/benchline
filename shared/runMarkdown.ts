import type { Run } from './model'
import { processResults } from './stats'

export const defaultSummaryColumns = { median:true, p95:false, range:true, variation:false }

/** Code spans stop names from adding Markdown, HTML, links or mentions. Undefined if nothing visible remains. */
function codeSpan(name: string) {
  // Drop line breaks and hidden or reordering characters. Joiners belong to emoji and some scripts.
  const text = name.replace(/(?:(?![\u200c\u200d])[\s\p{C}])+/gu,' ').trim()
  if (!/[^\s\p{C}]/u.test(text)) return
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
  return (ms: number) => {
    const n = ms / scale
    if (!Number.isFinite(n)) return '—'
    if (n >= 1e9) return n.toExponential(2)
    return n > 0 && n < smallest / 2 ? '<' + smallest.toFixed(places) : formats[places].format(n)
  }
}

/** Summarize timings and status only. Everything else in a report can hold private data. */
export function runMarkdown(run: Run, includeNames: boolean, columns = defaultSummaryColumns) {
  const { byId, ranking } = processResults(run)
  const series = [...byId.values()]
  const ended = run.state === 'stopped' ? 'Stopped early' : run.error || run.state === 'interrupted' ? 'Interrupted' : ''
  const clean = !ended && !run.failed && series.every(s => s.complete)
  const fastest = ranking.length > 1 ? ranking[0].time.mean : 0
  const means = series.flatMap(({time}) => time && Number.isFinite(time.mean) ? [time.mean] : [])
  const seconds = means.length > 0 && means.every(mean => mean >= 1000)
  const unit = seconds ? ' (s)' : ' (ms)'

  const timings = ['Mean ± SD' + unit]
  if (columns.median) timings.push('Median' + unit)
  if (columns.p95) timings.push('P95' + unit)
  if (columns.range) timings.push('Min–max' + unit)
  if (columns.variation) timings.push('Variation')
  const head = ['Process',...timings,'Samples']
  if (fastest) head.push('Relative')
  if (!clean) head.push('Status')
  const labels = series.map(({spec},i) => includeNames && codeSpan(spec.name) || 'Process ' + (i + 1))
  const rows = series.map(({samples,time:summary,complete,issue},i) => {
    // Distinct saved names may look the same after removing invisible characters.
    const name = labels[i]
    const row = [labels.indexOf(name) === labels.lastIndexOf(name) ? name : name + ' (Process ' + (i + 1) + ')']
    if (summary && Number.isFinite(summary.mean)) {
      const time = formatter(summary.mean,seconds ? 1000 : 1)
      // One sample has no spread to report.
      row.push(time(summary.mean) + (summary.count > 1 ? ' ± ' + time(summary.sd) : ''))
      if (columns.median) row.push(time(summary.median))
      if (columns.p95) row.push(time(summary.p95))
      if (columns.range) row.push(time(summary.min) + '–' + time(summary.max))
      if (columns.variation) {
        const { cv, count } = summary
        row.push(count > 1 && cv !== null && Number.isFinite(cv) ? formatter(cv,1)(cv) + '%' : '—')
      }
    } else row.push(...timings.map(() => '—'))
    row.push((summary?.count ?? 0) + '/' + run.iterations)
    if (fastest) {
      const ratio = complete && summary ? summary.mean / fastest : undefined
      row.push(ratio === undefined || !Number.isFinite(ratio) ? '—' :
        ratio > 1 && ratio < 1.005 ? '<1.01×' : formatter(ratio,1)(ratio) + '×')
    }
    if (!clean) row.push(!samples.length ? 'Not run' : issue === 'Missing metric values' ? 'Missing times' : issue ?? 'Passed')
    return row
  })

  // Aligned columns keep the plain text readable. A long name only widens its own row.
  const table = [head,...rows]
  const widths = head.map((_,column) => Math.min(20, Math.max(...table.map(row => row[column].length))))
  const text = (column: number) => column === 0 || head[column] === 'Status'
  const lines = table.map(row => '| ' + row.map((cell,i) => text(i) ? cell.padEnd(widths[i]) : cell.padStart(widths[i])).join(' | ') + ' |')
  lines.splice(1,0,'| ' + widths.map((width,i) => text(i) ? '-'.repeat(width) : '-'.repeat(width - 1) + ':').join(' | ') + ' |')

  const executions = run.completed + '/' + run.total + ' executions '
  const status = [ended || 'Completed', executions + (clean ? 'passed' : 'recorded'), run.failed && run.failed + ' failed']
  const notes = ['Wall time per execution, including startup.',
    'Samples are successful timings out of planned iterations, without warmups.']
  if (columns.p95) notes.push('P95 is the 95th percentile.')
  if (columns.variation) notes.push('Variation is the sample standard deviation as a percentage of the mean.')
  if (fastest) notes.push('Relative is mean ÷ lowest mean' +
    (ranking.length < series.length ? ` among the ${ranking.length} processes that passed every execution.` : '.'))
  else if (series.length > 1 && ranking.length < 2) notes.push(ended ? 'This run is incomplete, so its processes are not compared.' :
    'Fewer than two processes passed every execution, so none are compared.')
  return [`**Benchline ${run.example ? 'example data' : 'results'}** · ` + status.filter(Boolean).join(' · '),
    lines.join('\n'), notes.join('\n')].join('\n\n')
}
