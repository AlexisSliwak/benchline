import type { Sample } from './model'

export const sampleFields = {stdout:'stdout', stderr:'stderr', file:'Output file', exit:'Exit code', iteration:'Iteration', errors:'Errors'}
type SampleField = keyof typeof sampleFields
export type SampleScope = SampleField | 'all'
export type SampleHit = {field:SampleField; text:string; at:number}

/** Keep one search per inspector and reset it whenever its scope or visibility changes. */
export function sampleFilter(scope:SampleScope, previews:boolean, file:boolean) {
  let last: {query:string; samples:Sample[]; entries:Sample[]; find:ReturnType<typeof sampleSearch>} | undefined
  return (samples:Sample[], query?:string) => {
    if (!query) {
      last=undefined
      return {entries:samples,find:undefined}
    }
    const find=last?.query===query ? last.find : sampleSearch(query,scope,previews,file)
    // A longer literal can only narrow the results, unless the last code
    // point was incomplete. Numeric scopes match the entire number.
    const source=last && samples===last.samples && scope!=='exit' && scope!=='iteration' &&
      query.startsWith(last.query) && !/[\uD800-\uDBFF]$/.test(last.query) ? last.entries : samples
    const entries=source.filter(find)
    last={query,samples,entries,find}
    return {entries,find}
  }
}

export function sampleSearch(query:string, scope:SampleScope, previews:boolean, file:boolean) {
  // Literal Unicode matching keeps the highlight aligned even when lowercasing would change the length.
  const pattern = new RegExp(query.replace(/[.*+?$^{}()|[\]\\]/g,'\\$&'),'iu')
  // Short queries can search in place without scanning and lowercasing every
  // preview. Keep indexOf for long ASCII prefixes repeated in hex output.
  const ascii = query.length>10 && /^[\x00-\x7F]*$/.test(query) ? query.toLowerCase() : undefined
  const locate = (text:string) => ascii!==undefined && !/[^\x00-\x7F]/.test(text)
    ? text.toLowerCase().indexOf(ascii) : text.search(pattern)
  const cache = new WeakMap<Sample,SampleHit | null>()
  function find(sample:Sample): SampleHit | undefined {
    if (scope === 'iteration' || scope === 'exit') {
      const value = scope === 'iteration' ? sample.iteration : sample.code
      if (value !== null && String(value) === query.trim()) return {field:scope,text:String(value),at:0}
      return
    }
    if (scope === 'all' || scope === 'errors') for (const text of sample.errors) {
      const at = locate(text)
      if (at !== -1) return {field:'errors',text,at}
    }
    // Imported reports may include hidden preview text. Only search what the inspector can show.
    if (!previews || scope === 'errors') return
    for (const field of ['stdout','stderr','file'] as const) {
      if ((scope !== 'all' && scope !== field) || (field === 'file' && !file)) continue
      const capture = sample[field]
      if (!capture?.bytes) continue
      const text = capture.text
      if (typeof text!=='string') continue
      const at = locate(text)
      if (at !== -1) return {field,text,at}
    }
  }
  return (sample:Sample) => {
    // Live reports append immutable records. A new phase filter can reuse the same matches.
    const previous = cache.get(sample)
    if (previous !== undefined) return previous ?? undefined
    const hit = find(sample)
    cache.set(sample,hit ?? null)
    return hit
  }
}
