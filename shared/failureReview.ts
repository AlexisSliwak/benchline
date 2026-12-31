import type { RunStep, Sample } from './model'

export type FailurePhase = 'all' | 'warmup' | 'measured'

export function samplePhase(sample: RunStep) {
  return (sample.warmup ? 'Warmup ' : 'Iteration ') + sample.iteration
}

export function failureSearch(query: string) {
  const term = query.trim().toLowerCase()
  // Live reports append immutable samples. Search each diagnostic only once per query.
  const matches = new WeakMap<Sample,string|null>()
  function message(sample: Sample) {
    if (!sample.errors.length) return null
    if (!term) return sample.errors[0]
    const previous = matches.get(sample)
    if (previous !== undefined) return previous
    const match = sample.errors.find(error => error.toLowerCase().includes(term))
      ?? (samplePhase(sample).toLowerCase().includes(term) ? sample.errors[0] : null)
    matches.set(sample,match)
    return match
  }
  function find(samples: Sample[], processId: string, phase: FailurePhase) {
    // A recovered journal can contain multiple records for the same iteration.
    const indices: number[] = []
    samples.forEach((sample,index) => {
      if (processId && sample.processId !== processId) return
      if (phase !== 'all' && sample.warmup !== (phase === 'warmup')) return
      if (message(sample) !== null) indices.push(index)
    })
    return indices
  }
  return {find,message}
}
