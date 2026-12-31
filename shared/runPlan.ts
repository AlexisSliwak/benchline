import { selected, type Options, type ProcessSpec, type RunStep, type Task } from './model'

export function validStep(step:unknown, options:Options):step is RunStep {
  if (!step || typeof step!=='object' || !('warmup' in step) || typeof step.warmup!=='boolean' ||
      !('iteration' in step) || typeof step.iteration!=='number') return false
  return Number.isSafeInteger(step.iteration) && step.iteration>=1 &&
    step.iteration<=(step.warmup ? options.warmups : options.iterations)
}

export function selection(task: Task) {
  const list = selected(task)
  const same = (p: Task | ProcessSpec) => p.checks.some(c => c.kind === 'same')
  // A reference-only rule pins the first process but needs no saved digests.
  const last = same(task) ? list.length - 1 : list.findLastIndex(same)
  return { list, fixed: last >= 0, compare: last > 0 }
}

export function planCounts(options:Options, count:number) {
  const measured=options.iterations*count
  const warmups=options.warmups*count
  const total=measured+warmups
  return {measured,warmups,total,delayMs:Math.max(0,total-1)*options.delayMs}
}

// Address one position without materializing a schedule or drawing any random numbers.
export function executionAt(options:Options, {list,fixed}:ReturnType<typeof selection>, position:number) {
  const n=list.length
  const {warmups,total}=planCounts(options,n)
  if (!Number.isSafeInteger(position) || position<1 || position>total) return
  const warmup=position<=warmups
  const index=position-1-(warmup ? 0 : warmups)
  if (options.order==='grouped') {
    const count=warmup ? options.warmups : options.iterations
    return {warmup,iteration:index%count+1,spec:list[Math.floor(index/count)]}
  }
  const iteration=Math.floor(index/n)+1
  const slot=index%n
  const first=Number(fixed)
  if (slot<first || n-first===1) return {warmup,iteration,spec:list[slot]}
  const spec=options.order==='random' ? undefined : list[first+(slot-first+iteration-1)%(n-first)]
  return {warmup,iteration,spec}
}
