import type { ProcessSpec } from './model'
import { fieldLimit, maxArguments } from './validate'

// Only the explicit paste dialog uses this grammar. Stored fields are already separate values.
export function parseCommandLine(line:string): Pick<ProcessSpec,'command'|'args'> | {error:string} {
  if (line.length > fieldLimit) return {error:'Command too long. Paste up to 65,536 characters or enter arguments separately.'}
  if (/[\r\n\u0085\u2028\u2029]/.test(line)) return {error:'Paste one command on a single line. Remove any line breaks.'}
  if (/[\x00-\x08\x0b-\x1f\x7f\p{Bidi_Control}]/u.test(line)) return {error:'Remove invisible direction marks or other control characters.'}
  if (/^[ \t]*[A-Za-z_]\w*=/.test(line)) return {error:'Start with the executable. Set environment variables in Environment.'}

  const words:string[] = []
  let quote = ''
  let word:string | undefined
  for (let i=0; i<line.length; i++) {
    const c = line[i]
    if (!quote && (c === ' ' || c === '\t')) {
      if (word !== undefined) words.push(word)
      word = undefined
      continue
    }
    if (!quote && (/[|&;<>()*?]/.test(c) || (c === '#' && word === undefined)))
      return {error:'Use one program without shell operators or wildcards. Quote literal symbols.'}
    if (quote !== "'" && (c === '`' || (c === '$' && line[i+1] === '(')))
      return {error:'Command substitution is unsupported. Use single quotes for literal text.'}

    // Opening quotes start a word even if the quoted value is empty.
    word ??= ''
    if (c === quote) quote = ''
    else if (!quote && (c === '"' || c === "'")) quote = c
    else if (c === '\\' && quote !== "'") {
      // Keep Windows and UNC paths intact. Only count escapes immediately before a quote.
      const start = i
      while (line[i+1] === '\\') i++
      const count = i - start + 1
      const next = line[i+1]
      if (next === '"' || (!quote && next === "'")) {
        word += '\\'.repeat(Math.floor(count / 2))
        if (count % 2) word += line[++i]
      } else {
        if (!quote && (next === ' ' || next === '\t')) return {error:'Quote paths and values with spaces instead of using a backslash before a space.'}
        word += line.slice(start,i+1)
      }
    } else word += c
  }
  if (quote) return {error:'Close the ' + (quote === '"' ? 'double' : 'single') + ' quote.'}
  if (word !== undefined) words.push(word)
  const [command,...args] = words
  if (!command?.trim()) return {error:'Start with an executable name or path.'}
  if (command !== command.trim()) return {error:'Remove spaces at the start or end of the executable path.'}
  if (args.length > maxArguments) return {error:'Use at most 4,096 arguments.'}
  return {command,args}
}
