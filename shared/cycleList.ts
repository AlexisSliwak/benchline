import { fieldLimit } from './validate'

export const maxGeneratedLines = 10000

export function listSeparator(value:string) {
  return value.includes('\r\n') && !/(^|[^\r])\n/.test(value) ? '\r\n' : '\n'
}

// A textarea exposes one character for CRLF and shows a literal CR as LF.
export function storedOffset(value:string,position:number) {
  if (!value.includes('\r\n')) return position
  let offset = 0
  for (let i=0; i<position; i++,offset++) if (value[offset]==='\r' && value[offset+1]==='\n') offset++
  return offset
}

export function enteredListText(previous:string,next:string,caret:number) {
  if (!previous.includes('\r')) return next
  const separator = listSeparator(previous)
  if (separator==='\r\n' && !/\r(?!\n)/.test(previous)) return next.replaceAll('\n',separator)
  // Match the suffix after the caret first. Otherwise inserting a newline
  // before a literal CR could move that CR into the preceding value.
  const shown = previous.replace(/\r\n?/g,'\n')
  let start = 0, oldEnd = shown.length, end = next.length
  while (end>caret && oldEnd>0 && shown[oldEnd-1]===next[end-1]) { end--; oldEnd-- }
  while (start<end && start<oldEnd && shown[start]===next[start]) start++
  const before = previous.slice(0,storedOffset(previous,start))
  const after = next.slice(start,end).replaceAll('\n',separator)+previous.slice(storedOffset(previous,oldEnd))
  // An adjacent LF would consume a literal CR as part of the separator.
  return before+(before.endsWith('\r') && after.startsWith('\n') ? '\r' : '')+after
}

export type CycleLine = {number:number; value:string; first:number; ending:string}
export type LineFilter = 'all'|'empty'|'repeated'|'unmeasured'

// Allocate the index only while reviewing a list. Keep each original separator
// so removing a line or replacing text never normalizes the rest of the list.
export function cycleLines(value:string) {
  const parts = value.split(/(\r?\n)/)
  const first = new Map<string,number>()
  const lines:CycleLine[] = []
  for (let i=0; i<parts.length; i+=2) {
    const text = parts[i], number = lines.length+1
    const original = first.get(text) ?? number
    if (original===number) first.set(text,number)
    lines.push({number,value:text,first:original,ending:parts[i+1] ?? ''})
  }
  return lines
}

export function matchingLines(lines:CycleLine[],filter:LineFilter,query:string,iterations:number) {
  return lines.filter(line=>{
    if (filter==='empty' && line.value!=='') return false
    if (filter==='repeated' && line.first===line.number) return false
    if (filter==='unmeasured' && line.number<=iterations) return false
    return line.value.includes(query)
  })
}

export type ListEdit = {kind:'remove'|'keep'} | {kind:'repeat'; times:number} | {kind:'replace'; query:string; replacement:string}

const tooLong = 'This edit would exceed 65,536 characters. Choose fewer lines or shorter values.'

export function reviewListEdit(lines:CycleLine[],matches:CycleLine[],edit:ListEdit) {
  if (!matches.length) return {error:'No matching lines.'}
  if (edit.kind==='remove' && matches.length===lines.length) return {error:'Keep at least one line.'}
  if (edit.kind==='keep' && matches.length===lines.length) return {error:'Every line already matches.'}
  if (edit.kind==='repeat') {
    if (!Number.isInteger(edit.times) || edit.times<2) return {error:'Enter a whole number of copies, at least 2.'}
    if (lines.length+matches.length*(edit.times-1)>maxGeneratedLines) return {error:'Repeating these lines would exceed 10,000 values.'}
  }
  if (edit.kind==='replace') {
    if (!edit.query) return {error:'Enter the text to replace.'}
    if (/[\r\n\0]/.test(edit.replacement)) return {error:'Use a single line without null bytes.'}
    if (edit.query===edit.replacement) return {error:'Enter different replacement text.'}
  }
  const selected = new Set(matches)
  const replacements = new Map<number,string>()
  const fallback = lines.length===1 || lines.some(line=>line.ending==='\n') ? '\n' : '\r\n'
  const parts:string[] = []
  let count = 0, size = 0, ending = '', occurrences = 0
  for (const line of lines) {
    const match = selected.has(line)
    if (edit.kind==='remove' && match || edit.kind==='keep' && !match) continue
    let text = line.value
    if (edit.kind==='replace' && match) {
      // Check expansion before replacing. Even two field-sized inputs could
      // otherwise produce several GiB. The callback makes $& and $1 literal.
      let hits = 0
      for (let i=text.indexOf(edit.query); i>=0; i=text.indexOf(edit.query,i+edit.query.length)) hits++
      if (size+text.length+hits*(edit.replacement.length-edit.query.length)>fieldLimit) return {error:tooLong}
      text = text.replaceAll(edit.query,()=>edit.replacement)
      replacements.set(line.number,text)
      occurrences += hits
    }
    const copies = edit.kind==='repeat' && match ? edit.times : 1
    for (let i=0; i<copies; i++) {
      size += ending.length+text.length
      if (size>fieldLimit) return {error:tooLong}
      parts.push(ending,text)
      ending = text.endsWith('\r') ? '\r\n' : line.ending || fallback
      count++
    }
  }
  return {value:parts.join(''),count,replacements,occurrences}
}
