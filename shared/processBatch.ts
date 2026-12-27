import { newProcess, type ProcessSpec } from './model'
import { parseCommandLine } from './pasteCommand'
import { maxProcesses } from './validate'

export type BatchRow = { line:number; command:string; spec:ProcessSpec }
export type BatchChoice = Pick<BatchRow,'command'|'line'> & Pick<ProcessSpec,'id'|'name'|'selected'>
export const batchLimit=1024*1024
type Review = { rows:BatchRow[] } | { error:string; line?:number }

// Compare parsed fields so different quoting matches without merging
// distinct argument boundaries or expanding variables.
export function repeatedLines(rows:BatchRow[]) {
  const first=new Map<string,number>()
  const repeats=new Map<number,number>()
  for (const {line,spec} of rows) {
    const key=JSON.stringify([spec.command,spec.args])
    const previous=first.get(key)
    if (previous!==undefined) repeats.set(line,previous)
    else first.set(key,line)
  }
  return repeats
}

function suggestName(command:string,used:Set<string>) {
  // Argument values can contain private data. Keep them out of names and reports.
  const base=(command==='{{node}}' ? 'Node.js' : command.split(/[\\/]/).at(-1)?.trim()) || 'Process'
  for (let n=1; ; n++) {
    const suffix=n===1 ? '' : ' '+n
    const name=base.slice(0,120-suffix.length).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+suffix
    if (!used.has(name)) return name
  }
}

export function reviewBatch(source:string,existing:ProcessSpec[],previous:BatchChoice[]=[]):Review {
  if (source.length>batchLimit) return {error:'Paste up to 1,048,576 characters at a time.'}
  const rows:BatchRow[]=[]
  const room=maxProcesses-existing.length
  // Iterate physical lines so a paste containing many blank lines stays inexpensive.
  let line=0
  for (const match of source.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    line++
    const value=match[0].replace(/[\r\n]+$/,'')
    if (/^[ \t]*$/.test(value)) continue
    if (rows.length>=room) return {line,error:'Only '+room+' more '+(room===1 ? 'process fits' : 'processes fit')+' in this task.'}
    const parsed=parseCommandLine(value)
    if ('error' in parsed) return {line,error:parsed.error}
    const spec={...newProcess(existing.length+rows.length),...parsed}
    rows.push({line,command:value,spec})
  }
  if (!rows.length) return {error:'Enter at least one command.'}
  // Moving a whole block keeps duplicate commands in order. If one occurrence
  // changed, reserve the untouched lines before pairing any remaining copies.
  const difference=new Map<string,number>()
  for (const {command} of previous) difference.set(command,(difference.get(command) ?? 0)-1)
  for (const {command} of rows) difference.set(command,(difference.get(command) ?? 0)+1)
  const available=new Set(previous)
  const kept=rows.map(({line,command})=>{
    if (!difference.get(command)) return
    const exact=previous.find(choice=>choice.line===line && choice.command===command)
    if (exact) available.delete(exact)
    return exact
  })
  const names=new Set(existing.map(p=>p.name))
  for (const [i,row] of rows.entries()) {
    const choice=kept[i] ?? previous.find(c=>available.has(c) && c.command===row.command)
    if (!choice) continue
    available.delete(choice)
    kept[i]=choice
    names.add(choice.name)
    const {id,name,selected}=choice
    Object.assign(row.spec,{id,name,selected})
  }
  rows.forEach(({spec},i)=>{
    if (kept[i]) return
    spec.name=suggestName(spec.command,names)
    names.add(spec.name)
  })
  return {rows}
}
