import { newProcess, type ProcessSpec } from './model'
import { lineError, parseCommandLine } from './pasteCommand'
import { maxArguments, maxProcesses } from './validate'

export type BatchRow = { line:number; command:string; spec:ProcessSpec }
export type BatchChoice = Pick<BatchRow,'command'|'line'> & Pick<ProcessSpec,'id'|'name'|'selected'>
export type VariantTarget = {processId:string; argument:number}
export const batchLimit=1024*1024
type Review = { rows:BatchRow[] } | { error:string; line?:number }

// Compare parsed fields so different quoting matches without merging
// distinct argument boundaries or expanding variables.
export function repeatedLines(rows:BatchRow[],original?:ProcessSpec) {
  const first=new Map<string,number|'original'>()
  const repeats=new Map<number,number|'original'>()
  for (const {line,command,spec} of rows) {
    // Variants all change the same argument. Their literal lines already
    // identify them without serializing the rest of a large command again.
    const key=original ? command : JSON.stringify([spec.command,spec.args])
    const previous=first.get(key)
    if (previous!==undefined) repeats.set(line,previous)
    else if (original && original.command===spec.command && original.args.length===spec.args.length && original.args.every((arg,i)=>arg===spec.args[i])) {
      first.set(key,'original')
      repeats.set(line,'original')
    } else first.set(key,line)
  }
  return repeats
}

function suggestName(command:string,used:Set<string>,parent?:string) {
  // Argument values can contain private data. Keep them out of names and reports.
  const base=parent || (command==='{{node}}' ? 'Node.js' : command.split(/[\\/]/).at(-1)?.trim()) || 'Process'
  for (let n=1; ; n++) {
    const suffix=n===1 ? '' : ' '+n
    const name=base.slice(0,120-suffix.length).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+suffix
    if (!used.has(name)) return name
  }
}

export function reviewBatch(source:string,existing:ProcessSpec[],previous:BatchChoice[]=[],variant?:VariantTarget):Review {
  if (source.length>batchLimit) return {error:'Paste up to 1,048,576 characters at a time.'}
  const rows:BatchRow[]=[]
  const room=maxProcesses-existing.length
  const parent=variant && existing.find(p=>p.id===variant.processId)
  const index=variant?.argument
  if (variant && (!parent || index===undefined || !Number.isInteger(index) || index<0 || index>=maxArguments || index>parent.args.length))
    return {error:'Choose an existing argument or append a new one.'}
  // A single process can contain several MiB of private input. Bound the
  // expanded copy before allocating the rows, excluding the replaced argument.
  const template=parent && {...parent,args:parent.args.slice()}
  if (template && index!==undefined) template.args[index]=''
  const copySize=template ? JSON.stringify(template).length : 0
  // Iterate physical lines so a paste containing many blank lines stays inexpensive.
  let line=0
  for (const match of source.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    line++
    const value=match[0].replace(/[\r\n]+$/,'')
    if (/^[ \t]*$/.test(value)) continue
    if (rows.length>=room) return {line,error:'Only '+room+' more '+(room===1 ? 'process fits' : 'processes fit')+' in this task.'}
    let spec=newProcess(existing.length+rows.length)
    if (template && index!==undefined) {
      const error=lineError(value)
      if (error) return {line,error}
      if (copySize*(rows.length+1)>32*batchLimit)
        return {line,error:'Too much process data to copy at once. Use a smaller batch or move large inputs to the task.'}
      // Copy each editable container, but share immutable input and argument strings.
      spec={...template,id:spec.id,color:spec.color,args:template.args.with(index,value),
        env:template.env.map(pair=>({...pair})),stdin:{...template.stdin},exitCodes:template.exitCodes.slice(),
        checks:template.checks.map(rule=>({...rule,args:rule.args.slice()}))}
    } else {
      const parsed=parseCommandLine(value)
      if ('error' in parsed) return {line,error:parsed.error}
      spec={...spec,...parsed}
    }
    rows.push({line,command:value,spec})
  }
  if (!rows.length) return {error:variant ? 'Enter at least one value.' : 'Enter at least one command.'}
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
    spec.name=suggestName(spec.command,names,parent?.name)
    names.add(spec.name)
  })
  return {rows}
}
