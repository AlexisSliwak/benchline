import type { Measurement, Operator, Rule } from './model'

export type TextOutput = { text: string; json?: unknown }
const snippet = (text: string) => JSON.stringify(text.length > 140 ? text.slice(0, 140) + '…' : text)

// Only call from a worker that can be terminated if the pattern backtracks too long.
export function matchPattern(pattern: string, flags: string, text: string, extract = false) {
  const regex = new RegExp(pattern, flags)
  if (!extract) return regex.test(text)
  const match = regex.exec(text)
  return match ? (match[1] ?? match[0]) : null
}

function readPointer(data: unknown, path: string) {
  if (path === '') return data
  for (const part of path.slice(1).split('/')) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
    if (!data || typeof data !== 'object' || (Array.isArray(data) && !/^(0|[1-9]\d*)$/.test(key)) ||
        !Object.hasOwn(data, key)) throw Error(`Missing JSON value at ${path}.`)
    data = Reflect.get(data, key)
  }
  return data
}

function checkJson(source: TextOutput): unknown {
  if (source.json === undefined) source.json = JSON.parse(source.text)
  return source.json
}
// JSON numbers have a single zero. Objects compare by key, arrays by position.
function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length &&
    left.every((v: unknown,i) => sameJson(v,right[i]))
  if (Array.isArray(right)) return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right,key) && sameJson(Reflect.get(left,key), Reflect.get(right,key)))
}

export type MetricReader = Omit<Measurement, 'id' | 'name'>
export function readMetric(item: MetricReader, output: TextOutput, match: string | boolean | null) {
  let raw: unknown = output.text
  if (item.format === 'pointer') raw = readPointer(checkJson(output), item.selector)
  if (item.format === 'regex') raw = match
  if (!(typeof raw === 'number' || (typeof raw === 'string' && raw.trim())) || !Number.isFinite(+raw))
    throw Error('Expected a finite number in ' + item.source + '.')
  // Keep out-of-range readings in the report as well as the preview.
  const value = +raw
  if (item.min && value < +item.min) return { value, error: `Expected at least ${item.min}, received ${value} ${item.unit}.` }
  if (item.max && value > +item.max) return { value, error: `Expected at most ${item.max}, received ${value} ${item.unit}.` }
  return { value }
}

export function byteCheck(kind: Operator) {
  return kind === 'empty' || kind === 'nonempty' || kind === 'bytes' || kind === 'sha256'
}
export function byteError({ kind, value, extra }: Rule, bytes: number, sha256: string) {
  switch (kind) {
    case 'empty': return bytes ? `Expected no output, received ${bytes} bytes.` : undefined
    case 'nonempty': return !bytes ? 'Output is empty.' : undefined
    case 'bytes':
      if ((value && bytes < +value) || (extra && bytes > +extra))
        return `Expected ${value || 0} to ${extra || 'unlimited'} bytes, received ${bytes}.`
      return
    case 'sha256':
      if (sha256 !== value.trim().toLowerCase()) return `Expected ${value}, received ${sha256}.`
      return
  }
}

export function textError(rule: Rule, item: TextOutput, cache: WeakMap<Rule, unknown>, matched: boolean) {
  const { kind, value, extra } = rule
  const { text } = item
  switch (kind) {
    case 'exact':
    case 'trim': {
      const expected = kind === 'trim' ? value.trim() : value
      const actual = kind === 'trim' ? text.trim() : text
      if (actual !== expected) {
        let i = 0
        while (i < expected.length && i < actual.length && expected[i] === actual[i]) i++
        const start = Math.max(i - 25, 0)
        return `Mismatch at character ${i + 1}. Expected ${snippet(expected.slice(start))}, received ${snippet(actual.slice(start))}.`
      }
      return
    }
    case 'contains': if (!text.includes(value)) return `Missing ${snippet(value)} in ${snippet(text)}.`; return
    case 'excludes': if (text.includes(value)) return `Unexpected ${snippet(value)} in output.`; return
    case 'regex': if (!matched) return `No match for /${value}/${extra} in ${snippet(text)}.`; return
    case 'number':
      if (!text.trim() || !Number.isFinite(+text) || Math.abs(+text - +value) > Number(extra || 0))
        return `Expected ${value} ± ${extra || 0}, received ${snippet(text)}.`
      return
    case 'json':
    case 'pointer': {
      const expected: unknown = cache.has(rule) ? cache.get(rule) : JSON.parse(value)
      cache.set(rule,expected)
      const actual = readPointer(checkJson(item), kind === 'pointer' ? extra : '')
      if (!sameJson(actual, expected)) return `Expected ${snippet(value)}, received ${snippet(JSON.stringify(actual))}.`
      return
    }
    default: throw Error('This check needs a real run.')
  }
}
