import type { Capture, Output, Sample } from './model'

export type OutputValue = Capture | number | null

export function outputValue(sample: Sample, source: Output): OutputValue {
  return (source === 'exit' ? sample.code : sample[source]) ?? null
}

// Equality uses the full capture even if no preview was saved. Exit codes have no saved digest.
export function outputsMatch(left: OutputValue, right: OutputValue) {
  if (left === null || right === null) return null
  if (typeof left === 'number' || typeof right === 'number')
    return typeof left === typeof right ? left === right : null
  return left.bytes === right.bytes && left.sha256 === right.sha256
}

export function pairOutputs(samples: Sample[], peer: string, entries: Sample[], source: Output, target: Output) {
  // A recovered journal can have duplicate records. Do not silently choose one as the reference.
  const position = (s: Sample) => s.warmup ? -s.iteration : s.iteration
  const byStep = new Map<number,Sample | null>()
  for (const s of samples) if (s.processId === peer) {
    const step = position(s)
    byStep.set(step,byStep.has(step) ? null : s)
  }
  const matching = (s: Sample) => byStep.get(position(s))
  const differences: number[] = []
  let compared = 0
  for (const [index,s] of entries.entries()) {
    const other = matching(s)
    if (!other) continue
    const equal = outputsMatch(outputValue(s,source),outputValue(other,target))
    if (equal !== null) compared++
    if (equal === false) differences.push(index)
  }
  return { matching, differences, compared }
}

// A 4 KiB preview can end in the middle of a UTF-8 character. Never mark its replacement
// character as a difference, or infer the end of the output from a clipped prefix.
function preview(value: Capture, hex: boolean) {
  const { text, truncated, binary, bytes } = value
  if (binary) {
    if (text.length > 8192 || text.length % 2 || !/^[a-f0-9]*$/i.test(text)) return
    if (truncated ? text.length / 2 >= bytes : text.length / 2 !== bytes) return
    return text.toLowerCase().match(/../g) ?? []
  }
  if (text.length > 4096 || /[\ud800-\udfff]/u.test(text)) return
  const prefix = truncated && text.endsWith('\ufffd') ? text.slice(0,-1) : text
  const encoded = new TextEncoder().encode(prefix)
  if (encoded.length > 4096 || (truncated ? encoded.length >= bytes : encoded.length !== bytes)) return
  return hex ? Array.from(encoded,byte => byte.toString(16).padStart(2,'0')) : Array.from(prefix)
}

function excerpt(chars: string[], at: number, hex: boolean) {
  const surrounding = hex ? 6 : 16
  const show = (values: string[]) => hex ? values.join(' ') :
    JSON.stringify(values.join('')).slice(1,-1).replace(/[\u007f-\u00a0\u00ad\u061c\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff]/g,
      ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4,'0'))
  const before = show(chars.slice(Math.max(0,at-surrounding),at))
  const after = show(chars.slice(at+1,at+1+surrounding))
  return {
    before:(at>surrounding ? '…' : '') + before + (hex && before ? ' ' : ''),
    value:at === chars.length ? 'End of output' : chars[at] === ' ' ? 'Space' : show([chars[at]]),
    after:(hex && after ? ' ' : '') + after + (at+1+surrounding<chars.length ? '…' : '')
  }
}

export function firstDifference(left: Capture, right: Capture, previews: boolean) {
  if (!previews || outputsMatch(left,right)) return
  const hex = left.binary || right.binary
  const a = preview(left,hex), b = preview(right,hex)
  if (!a || !b) return
  let at = 0, line = 1, column = 1
  while (at < a.length && a[at] === b[at]) {
    if (a[at] === '\n') { line++; column = 1 }
    else column++
    at++
  }
  if ((at === a.length && (left.truncated || at === b.length)) || (at === b.length && right.truncated)) return
  return {
    location:hex ? 'Byte ' + (at+1) + ' · Hexadecimal' : 'Line ' + line + ', column ' + column,
    left:excerpt(a,at,hex), right:excerpt(b,at,hex)
  }
}
