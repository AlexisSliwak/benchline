import { variableReader, type Task } from './model'
import { optionsError, variablesError } from './validate'

export function listSummary(value:string) {
  const lines = value.split(/\r?\n/)
  const seen = new Set<string>()
  let empty = 0, firstEmpty = 0, firstRepeat = 0
  for (const [i,line] of lines.entries()) {
    if (line==='') {
      empty++
      firstEmpty ||= i+1
    }
    if (seen.has(line)) firstRepeat ||= i+1
    else seen.add(line)
  }
  return {count:lines.length, empty, firstEmpty, repeats:lines.length-seen.size, firstRepeat}
}

// List positions repeat at the least common multiple of the lengths.
// Once that exceeds the run limit, no larger multiple can fit either.
function periodOf(lengths:number[]) {
  let period = 1
  for (const length of lengths) {
    let a = period, b = length
    while (b) [a,b] = [b,a%b]
    period = period / a * length
    if (period>10000) return
  }
  return period
}

export function variablePlan({variables,options}:Pick<Task,'variables'|'options'>) {
  const issue = optionsError(options) || variablesError(variables)
  if (issue) return {issue}
  const {iterations,warmups} = options
  const limit = Math.max(iterations,warmups)
  const columns = variables.filter(pair=>pair.cycle).map(pair=>{
    let length = 1
    for (let i=pair.value.indexOf('\n'); i>=0; i=pair.value.indexOf('\n',i+1)) length++
    return {pair,length}
  })
  if (!columns.length) return {issue:'Turn on Cycle values to preview a list.'}
  const rows = Array.from({length:limit},(_,i)=>({iteration:i+1, first:1, emptyColumn:-1}))
  let unique = limit===1
  for (const [column,{pair,length}] of columns.entries()) {
    const read = variableReader(pair)
    // A constant list cannot split a group. Once every row is distinct,
    // later lists only matter for locating empty inputs.
    if (unique || length===1) {
      if (/(^|\n)(\r?\n|$)/.test(pair.value)) {
        for (const row of rows) if (row.emptyColumn<0 && !read(row.iteration)) row.emptyColumn = column
      }
      continue
    }
    // Intern only the lines this plan reaches. Zero denotes an empty string.
    const ids = new Uint16Array(Math.min(length,limit))
    const seen = new Map<string,number>()
    for (let i=0; i<ids.length; i++) {
      const value = read(i+1)
      if (!value) continue
      let id = seen.get(value)
      if (!id) seen.set(value,id=seen.size+1)
      ids[i] = id
    }
    // Refine each previous combination by this column. Both numbers fit in
    // base limit+1, so this never copies long values or builds a rows × lists table.
    const first = new Map<number,number>()
    for (const row of rows) {
      const id = ids[(row.iteration-1)%ids.length]
      if (!id && row.emptyColumn<0) row.emptyColumn = column
      const key = row.first*(limit+1)+id
      const match = first.get(key)
      if (match===undefined) first.set(key,row.iteration)
      row.first = match ?? row.iteration
    }
    unique = first.size===limit
  }

  // Both phases start at one. Count repeats within each phase independently.
  function phase(count:number) {
    const uses = new Uint16Array(count+1)
    let distinct = 0, empty = 0
    for (let i=0; i<count; i++) {
      const row = rows[i]
      if (row.first===row.iteration) distinct++
      if (row.emptyColumn>=0) empty++
      uses[row.first]++
    }
    return {distinct,empty,rows:rows.slice(0,count).map(row=>({...row,uses:uses[row.first]}))}
  }
  const lengths = columns.map(column=>column.length)
  const period = periodOf(lengths)
  // Advancing all lists together may visit only a subset of the possible line
  // combinations. Count them without ever generating a Cartesian product.
  const product = lengths.reduce((total,length)=>total*length,1)
  const possible = Number.isSafeInteger(product) ? product : undefined
  const balanced = period && Math.ceil(iterations/period)*period
  return {columns,period,possible,balanced,measure:phase(iterations),warmup:phase(warmups)}
}
