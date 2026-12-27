import { describeError, type Measurement, type Rule, type Source } from './model'
import { byteCheck, byteError, matchPattern, readMetric, textError, type MetricReader, type TextOutput } from './outputChecks'
import { fieldLimit, maxChecks, maxMetrics, ruleError } from './validate'

export type TrialSettings = { rules: Rule[]; metrics?: never } | { metrics: Measurement[]; rules?: never }
export type TrialSamples = Partial<Record<Source, string>>
export type TrialResult = { status: 'Passed' | 'Failed' | 'Skipped'; detail?: string; value?: number }
type TrialEntry = Rule | MetricReader | { skip: string }
export type TrialRequest = { entries: TrialEntry[]; samples: TrialSamples }

export function needsRun({ kind, expand }: Rule) {
  if (expand) return 'Variables are only expanded during a run.'
  switch (kind) {
    case 'custom': return 'A custom validator would run a command.'
    case 'reference': return 'A file comparison would read a file.'
    case 'same': return 'This needs output from the first process.'
    case 'maxTime': case 'maxMemory': return 'This needs a measurement from a run.'
  }
}

function previewRule(rule: Rule): TrialEntry {
  const skip = needsRun(rule)
  if (skip) return { skip }
  const { kind, source } = rule
  const value = kind === 'empty' || kind === 'nonempty' ? '' : rule.value
  const extra = ['pointer','regex','bytes','number'].includes(kind) ? rule.extra : ''
  if (kind === 'regex' && value.length > 4096) return { skip: 'Test patterns up to 4,096 characters.' }
  if (value.length + extra.length > fieldLimit) return { skip: 'Test expectations up to 65,536 characters.' }
  return { kind, source, value, extra, args: [] }
}

function previewMetric({ source, format, selector, min, max, unit }: Measurement): TrialEntry {
  if (format === 'number') selector = ''
  if (selector.length > 4096) return { skip: 'Test selectors up to 4,096 characters.' }
  if (min.length > 50 || max.length > 50 || unit.length > 14) return { skip: 'Shorten the metric bounds or unit.' }
  return { source, format, selector, min, max, unit }
}

// Bound the structured clone before sending anything to a worker. Never send the task or validator arguments.
export function prepareTrial({ rules, metrics }: TrialSettings, text: TrialSamples): TrialRequest {
  if (rules && rules.length > maxChecks) throw Error(`Test up to ${maxChecks} checks.`)
  if (metrics && metrics.length > maxMetrics) throw Error(`Test up to ${maxMetrics} metrics.`)
  const entries = rules ? rules.map(previewRule) : metrics.map(previewMetric)
  const samples: TrialSamples = {}
  for (const entry of entries) {
    if ('skip' in entry) continue
    if (!['result','stdout','stderr'].includes(entry.source)) throw Error('Choose a valid output source.')
    const sample = text[entry.source] ?? ''
    if (sample.length > fieldLimit) throw Error('Use up to 65,536 characters per sample.')
    samples[entry.source] = sample
  }
  return { entries, samples }
}

type SampleText = TextOutput & { encoded?: Uint8Array<ArrayBuffer>; digest?: string }

async function checkSample(rule: Rule, sample: SampleText, cache: WeakMap<Rule, unknown>) {
  const problem = ruleError(rule)
  if (problem) return problem
  if (byteCheck(rule.kind)) {
    const bytes = sample.encoded ??= new TextEncoder().encode(sample.text)
    if (rule.kind === 'sha256' && !sample.digest) {
      const hash = await crypto.subtle.digest('SHA-256', bytes)
      sample.digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('')
    }
    return byteError(rule, bytes.length, sample.digest ?? '')
  }
  const matched = rule.kind === 'regex' && matchPattern(rule.value, rule.extra, sample.text) === true
  return textError(rule, sample, cache, matched)
}

function measureSample(item: MetricReader, sample: SampleText) {
  const { format, selector, min, max } = item
  if (format === 'pointer' && selector && !selector.startsWith('/')) throw Error('Start the metric JSON pointer with /.')
  if (format === 'regex' && !selector) throw Error('Enter the pattern to extract a numeric value.')
  if ([min,max].some(v => v && (!v.trim() || !Number.isFinite(+v))) || (min && max && +min > +max))
    throw Error('Choose valid minimum and maximum metric values.')
  const match = format === 'regex' ? matchPattern(selector, 'm', sample.text, true) : null
  return readMetric(item, sample, match)
}

// Evaluates user patterns. The renderer must call this only inside a disposable worker.
export async function evaluateTrial({ entries, samples }: TrialRequest) {
  const sources: Partial<Record<Source, SampleText>> = {}
  const cache = new WeakMap<Rule, unknown>()
  const rows: TrialResult[] = []
  for (const entry of entries) {
    if ('skip' in entry) {
      rows.push({ status:'Skipped', detail:entry.skip })
      continue
    }
    const sample = sources[entry.source] ??= { text:samples[entry.source] ?? '' }
    try {
      if ('kind' in entry) {
        const error = await checkSample(entry, sample, cache)
        rows.push(error ? { status:'Failed', detail:error.slice(0,900) } : { status:'Passed' })
      } else {
        const { value, error } = measureSample(entry, sample)
        rows.push(error ? { status:'Failed', detail:error, value } : { status:'Passed', value })
      }
    } catch (error) {
      rows.push({ status:'Failed', detail:describeError(error).slice(0,500) })
    }
  }
  return rows
}
