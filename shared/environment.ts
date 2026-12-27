import type { Pair } from './model'
import { maxVariables, pairError, textLimit } from './validate'

export function parseEnvironment(text:string) {
  if (text.length>textLimit) return {error:'Paste up to 4,194,304 characters at a time.'}
  const rows:Pair[]=[]
  let line=0
  for (const source of text.split(/\r?\n/)) {
    line++
    const entry=source.trimStart()
    if (!entry || entry.startsWith('#')) continue
    const separator=entry.indexOf('=')
    if (separator<1) return {error:'Line '+line+' · Use NAME=value, one entry per line.'}
    const pair={key:entry.slice(0,separator).trimEnd(),value:entry.slice(separator+1)}
    const issue=pairError(pair)
    if (issue) return {error:'Line '+line+' · '+issue}
    rows.push(pair)
    if (rows.length>maxVariables) return {error:'Use at most '+maxVariables+' variables.'}
  }
  return rows.length ? {rows} : {error:'Enter at least one NAME=value line.'}
}

// Only explicit matches can replace a row. Never read the host environment.
export function environmentChanges(current:Pair[],incoming:Pair[],windows:boolean) {
  const fold=(key:string)=>windows ? key.toUpperCase() : key
  const seen=new Set<string>()
  const existing=new Map<string,number>()
  for (const [index,pair] of current.entries()) {
    if (pairError(pair)) return {error:'Fix environment variable '+(index+1)+' in the editor first.'}
    const key=fold(pair.key)
    if (existing.has(key)) return {error:'Resolve duplicate environment names in the editor first.'}
    existing.set(key,index)
  }
  const rows=[]
  for (const pair of incoming) {
    const key=fold(pair.key)
    if (seen.has(key)) return {error:'“'+pair.key+'” occurs twice. Use one value per name.'}
    seen.add(key)
    const index=existing.get(key)
    const same=index!==undefined && current[index].value===pair.value && current[index].key===pair.key
    rows.push({pair,index,same})
  }
  return {rows}
}
