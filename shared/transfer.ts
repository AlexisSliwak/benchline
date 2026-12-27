import type { RunInfo } from './model'

// Keep untrusted titles on one line and isolate them from the surrounding counts.
export function reviewName(name:unknown) {
  if (typeof name!=='string') return ''
  const title=name.slice(0,120).replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,' ').trim()
  return title && name.length>120 ? title+'…' : title
}

export function reportState(run:RunInfo) {
  if (run.state==='stopped') return 'stopped'
  return run.state==='completed' && !run.error ? 'completed' : 'interrupted'
}
