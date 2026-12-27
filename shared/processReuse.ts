import type { ProcessSpec } from './model'
import { argumentLimit, maxArguments, textLimit } from './validate'

export type CommandParts = Pick<ProcessSpec,'command'|'cwd'|'args'>
export type Placement = 'append'|'insert'|'replace'
export type ArgumentAction = 'duplicate'|'up'|'down'|'remove'

// Search raw fields only. In particular, never resolve variable values or paths for a match.
export function argumentMatches(args:string[], query:string, matchCase=false) {
  const needle=matchCase ? query : query.toLowerCase()
  return args.flatMap((arg,i)=>!needle || (matchCase ? arg : arg.toLowerCase()).includes(needle) ? [i] : [])
}

// Check sizes before allocating the expanded list. A short search term
// can occur millions of times even when both input fields fit.
export function replaceArguments(args:string[], query:string, replacement:string, only?:number):{args?:string[];error?:string} {
  if (!query || query===replacement) return {}
  if (replacement.includes('\0')) return {error:'Remove null bytes from the replacement.'}
  const indexes=only===undefined ? argumentMatches(args,query,true) : args[only]?.includes(query) ? [only] : []
  if (!indexes.length) return {}
  const growth=replacement.length-query.length
  if (growth>0) {
    let total=0
    for (const i of indexes) {
      const arg=args[i]
      let length=arg.length
      for (let at=arg.indexOf(query); at!==-1; at=arg.indexOf(query,at+query.length)) {
        length+=growth
        if (length>argumentLimit) return {error:'Argument '+(i+1)+' would exceed 1,048,576 characters.'}
        total+=growth
        if (total>textLimit) return {error:'To add more than 4,194,304 characters, replace one argument at a time.'}
      }
    }
  }
  const next=args.slice()
  for (const i of indexes) next[i]=args[i].replaceAll(query,()=>replacement)
  return {args:next}
}

// Escape direction and line controls as well as the characters JSON normally escapes.
export function quotedValue(value:string) {
  return JSON.stringify(value).replace(/[\p{Bidi_Control}\u007f-\u009f\u2028\u2029]/gu,
    c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
}

// Only a pasted command is parsed. Already separate fields must never round-trip through a command line.
export function placeArguments(current:string[], incoming:string[], mode:Placement, before:number) {
  if (mode!=='replace' && !incoming.length) return {error:'Include at least one argument to add.'}
  if (incoming.length + (mode==='replace' ? 0 : current.length) > maxArguments)
    return {error:'This would exceed 4,096 arguments. Choose fewer or replace the list.'}
  if (incoming.some(arg=>arg.length>argumentLimit || arg.includes('\0'))) return {error:'Invalid argument value.'}
  if (mode==='replace') return {args:incoming.slice()}
  if (mode==='insert' && (!Number.isInteger(before) || before<1 || before>current.length))
    return {error:'Choose an argument between 1 and '+current.length+'.'}
  return {args:current.toSpliced(mode==='append' ? current.length : before-1,0,...incoming)}
}

type Choices = {command:boolean;cwd:boolean;args:ReadonlySet<number>}
export function copyCommand(source:CommandParts, target:CommandParts, fields:Choices, mode:Placement, before:number) {
  const changes:Partial<CommandParts> = {}
  if (fields.command && source.command!==target.command) changes.command=source.command
  if (fields.cwd && source.cwd!==target.cwd) changes.cwd=source.cwd
  if (fields.args.size) {
    const selected = source.args.filter((_,i)=>fields.args.has(i))
    const result = placeArguments(target.args,selected,mode,before)
    if (!result.args) return {error:result.error}
    if (result.args.length!==target.args.length || result.args.some((arg,i)=>arg!==target.args[i])) changes.args=result.args
  }
  return {changes}
}

export function arrangeArguments(values:string[], action:ArgumentAction, first:number, last=first) {
  if (first<0 || last<first || last>=values.length) return
  if (action==='up') {
    if (!first) return
    return {args:values.toSpliced(first-1,1).toSpliced(last,0,values[first-1]),index:first-1}
  }
  if (action==='down') {
    if (last===values.length-1) return
    return {args:values.toSpliced(last+1,1).toSpliced(first,0,values[last+1]),index:first+1}
  }
  const count = last-first+1
  if (action==='duplicate') {
    if (values.length+count>maxArguments) return
    return {args:values.toSpliced(last+1,0,...values.slice(first,last+1)),index:last+1}
  }
  const args = values.toSpliced(first,count)
  return {args,index:Math.max(0,Math.min(first,args.length-1))}
}

// Native selections are half-open. Include a trailing empty argument at the end of the list.
export function selectedLines(text:string, start:number, end:number):[number,number] {
  const through = end>start && end<text.length ? end-1 : end
  let first=0, last=0
  for (let i=text.indexOf('\n');i!==-1 && i<through;i=text.indexOf('\n',i+1)) {
    if (i<start) first++
    last++
  }
  return [first,last]
}
