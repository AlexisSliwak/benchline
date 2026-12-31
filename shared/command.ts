import { variableValue, type BundledPaths, type ProcessSpec, type Rule, type RunStep, type Task } from './model'
import { argumentLimit, builtins, checkerTokens, fieldLimit, textLimit, variablesError } from './validate'

// The editor and runner must agree on escaped braces and single-pass expansion.
export function expandTokens(value: string, windows: boolean, lookup: (key: string, start: number) => string) {
  return value.replace(/\\?\{\{([A-Za-z_][\w.-]*)\}\}/g, (token: string, key: string, start: number) => {
    if (!token.startsWith('\\')) return lookup(key, start)
    return windows ? '\\' + lookup(key, start + 1) : token.slice(1)
  })
}

export function variableRanges(value: string, windows: boolean) {
  const ranges: { key: string; start: number; end: number }[] = []
  if (value.includes('{{')) expandTokens(value, windows, (key, start) => {
    ranges.push({key, start, end:start + key.length + 4})
    return ''
  })
  return ranges
}

export const outputPath = '{{output}}'

export type VariableSource = 'command' | 'validator' | 'taskPath'
export function unavailableVariable(key:string, source:VariableSource) {
  if (source!=='validator' && checkerTokens.includes(key)) return 'Only available in a custom validator.'
  if (source==='taskPath' && (key==='input' || key==='inputFile'))
    return 'The task folder and input file must be set before this path is available.'
}

type Use = (key:string, location:string, source:VariableSource, process?:ProcessSpec) => void
type Expression = <K extends string | number>(
  owner:Record<K,string>, field:K, limit:number, location:string, source:VariableSource, process?:ProcessSpec
) => void
// Only scan fields the runner expands. Literal stdin, variable definitions
// and ordinary expectations can all contain braces without using a variable.
// Task-level fields have no process because the runner expands them for each one.
function expressions(task:Task, list:ProcessSpec[], visit:Expression) {
  const field:Expression = (owner,key,limit,location,source,p)=>{
    if (owner[key]?.includes('{{')) visit(owner,key,limit,location,source,p)
  }
  function args(values:string[], location:string, source:VariableSource, p?:ProcessSpec) {
    // Skip long lists of literal arguments before visiting their fields.
    for (let i=0;i<values.length;i++) {
      if (values[i]?.includes('{{')) visit(values,i,argumentLimit,location,source,p)
    }
  }
  function checks(rules:Rule[], location:string, p?:ProcessSpec) {
    for (const rule of rules) {
      if (rule.kind==='custom') {
        field(rule,'value',textLimit,location,'validator',p)
        args(rule.args,location,'validator',p)
      } else if (rule.expand || rule.kind==='reference') field(rule,'value',textLimit,location,'command',p)
    }
  }
  field(task,'cwd',fieldLimit,'Task folder','taskPath')
  if (task.input.type==='file') field(task.input,'value',textLimit,'Task input','taskPath')
  checks(task.checks,'Task checks')
  for (const p of list) {
    const name = p.name || 'This process'
    field(p,'command',fieldLimit,name,'command',p)
    args(p.args,name,'command',p)
    field(p,'cwd',fieldLimit,name,'command',p)
    p.env.forEach(pair=>field(pair,'value',fieldLimit,name,'command',p))
    if (p.stdin.type==='file') field(p.stdin,'value',textLimit,name,'command',p)
    if (p.output==='file') field(p,'file',fieldLimit,name,'command',p)
    checks(p.checks,name,p)
  }
}

export function scanVariables(task:Task, windows:boolean, use:Use, list=task.processes) {
  expressions(task,list,(owner,field,_limit,location,source,p)=>{
    expandTokens(owner[field],windows,key=>{
      use(key,location,source,p)
      return ''
    })
  })
}

// Work on one disposable draft. Escapes and unrelated tokens must survive byte for byte.
export function renameVariable(task:Task, windows:boolean, from:string, to:string) {
  const index = task.variables.findIndex(pair=>pair.key===from)
  const invalid = variablesError(task.variables)
  if (invalid || index<0 || from===to) return {error:invalid || 'Choose a different variable name.'}
  const variables = task.variables.map((item,i)=>i===index ? {...item,key:to} : item)
  const problem = variablesError(variables)
  if (problem) return {error:problem}
  const next = structuredClone({...task,variables})
  const token = '{{'+to+'}}'
  let error = ''
  expressions(next,next.processes,(owner,field,limit,location)=>{
    if (error) return
    const value = owner[field]
    let offset = 0, length = value.length
    const parts:string[] = []
    expandTokens(value,windows,(key,start)=>{
      if (key===to) error='That name is already used by '+location+'.'
      if (!error && key===from) {
        length += to.length-from.length
        if (length>limit) error='This rename would exceed the field limit in '+location+'. Choose a shorter name.'
        else {
          parts.push(value.slice(offset,start),token)
          offset = start+from.length+4
        }
      }
      return ''
    })
    if (offset && !error) owner[field] = parts.join('')+value.slice(offset)
  })
  return error ? {error} : {task:next}
}

export function variableUses(task:Task, windows:boolean, editing?:ProcessSpec) {
  const uses = new Map<string,Set<string>>()
  const list = editing ? [editing,...task.processes.filter(p=>p.id!==editing.id)] : task.processes
  scanVariables(task,windows,(key,location,source)=>{
    if (unavailableVariable(key,source) || (!builtins.includes(key) && !checkerTokens.includes(key))) {
      if (!uses.has(key)) uses.set(key,new Set())
      uses.get(key)!.add(location)
    }
  },list)
  return uses
}

export function missingVariables(task:Task, uses:ReturnType<typeof variableUses>) {
  const known = new Set(task.variables.map(pair=>pair.key))
  return [...uses.keys()].filter(key=>!known.has(key))
}

export function missingMessage(key:string) {
  // Built-ins appear in the missing list only when used in an unsupported field.
  const reason = unavailableVariable(key,'taskPath')
  return reason ? '“'+key+'” is unavailable here. '+reason : '“'+shortValue(key)+'” has no value. Define it before running.'
}

// Match embedded uses like --out={{output}} without treating a literal,
// escaped placeholder or a validator argument as a connection to the target.
export function commandLinks(p: ProcessSpec, windows: boolean) {
  const input: number[] = []
  const output: number[] = []
  let inputEnv = false
  let outputEnv = false
  let asFile = false
  let asValue = false

  function scan(value: string, position?: number) {
    if (!value.includes('{{')) return
    let reads = false
    let writes = false
    expandTokens(value, windows, key => {
      if (key === 'input') reads = asValue = true
      if (key === 'inputFile') reads = asFile = true
      if (key === 'output') writes = true
      return ''
    })
    if (position === undefined) {
      inputEnv ||= reads
      outputEnv ||= writes
    } else {
      if (reads) input.push(position)
      if (writes) output.push(position)
    }
  }
  p.args.forEach((arg, i) => scan(arg, i + 1))
  p.env.forEach(pair => scan(pair.value))
  let usesOutput = false
  expandTokens(p.file, windows, key => {
    if (key === 'output') usesOutput = true
    return ''
  })
  return { input, output, inputEnv, outputEnv, asFile, asValue, usesOutput }
}

export type PreviewStep = RunStep
export type VariableGroup = 'task' | 'input' | 'run' | 'bundled' | 'validator'
export type VariableInfo = { label: string; note: string; value?: string; group: VariableGroup }

// A missing value means a runtime location, not a string for the user to type.
// Keep local installation paths out of saved reports, drafts and task exports.
export function previewValues(task: Task, spec?: ProcessSpec, step?: PreviewStep, paths?: BundledPaths) {
  const iteration = step?.iteration ?? 1
  const file = task.input.type === 'file'
  const values = new Map<string,VariableInfo>()
  const add = (group:VariableGroup, key:string, label:string, note:string, value?:string) =>
    values.set(key, {group, label, note, value})
  // The process table renders many commands. Only split a cycling value when a command uses it.
  for (const pair of task.variables) {
    if (!pair.key) continue
    let resolved:string | undefined
    values.set(pair.key, {
      group:'task', label:pair.key,
      note:pair.cycle ? 'One value per iteration, starting over after the last line.' : 'The same value in every iteration.',
      get value() { return resolved ??= variableValue(pair,iteration) }
    })
  }
  add('input','input',file ? 'Task file path' : 'Task input',
    file ? 'The shared file’s path. Switch to text input to pass the text itself.' : task.input.type==='none' ? 'No input yet. Set task input to pass text or a file path.' : 'Shared text as one value.',
    file ? undefined : task.input.type === 'none' ? '' : task.input.value)
  add('input','inputFile','Input file path',
    file ? 'Always a path, even if you switch to text input.' : task.input.type==='none' ? 'Path to an empty file until you set task input.' : 'Benchline writes the shared text to a temporary file and passes its path.')
  add('input','output','Output path','A new path for the program to write to on each execution.')
  add('input','dir','Temporary folder','A separate working folder for each execution.')
  add('run','iteration','Iteration','Counts from 1. Measurements restart at 1 after warmups.',String(iteration))
  add('run','phase','Phase','Whether this is a warmup or a measurement.',step?.warmup ? 'warmup' : 'measure')
  add('run','task','Task name','Name of the task.',task.name)
  add('run','process','Process name','Name of the process being measured.',spec?.name)
  add('bundled','node','Bundled Node.js','Runs JavaScript with the runtime included in Benchline.',paths?.node)
  add('bundled','examples','Examples folder','Benchline finds the example scripts here. It fills in this folder’s path when the program runs.',paths?.examples)
  add('validator','result','Result file','Path to the selected process result.')
  add('validator','stdout','Standard output file','Path to the program’s printed output.')
  add('validator','stderr','Standard error file','Path to the program’s error output.')
  add('validator','exitCode','Exit code','The numeric status returned by the program.')
  return values
}

export function shortValue(value:string, limit=100) {
  return value.length > limit ? value.slice(0, limit) + '…' : value
}

// Bound the preview even for repeated references to multi-megabyte input.
// Symbols render as labels. They are never passed to the actual program.
export function previewCommand(p:ProcessSpec, task:Task, windows:boolean, options:{
  step?:PreviewStep; paths?:BundledPaths; summary?:boolean
  values?:ReadonlyMap<string,VariableInfo>
} = {}) {
  const {step, paths, summary} = options
  let {values} = options
  let unknown = ''
  let hasBundledPath = false
  const expand = (value:string) => {
    let symbolic = false
    const raw = value.slice(0,1024)
    // Spaces in a friendly label like "Output path" aren't part of the argument.
    let spaced = /\s/.test(raw)
    const text = expandTokens(raw, windows, key => {
      const item = (values ??= previewValues(task,p,step,paths)).get(key)
      if (!item || item.group === 'validator') {
        unknown ||= key
        symbolic = true
        return 'Unknown variable “' + shortValue(key) + '”'
      }
      if (item.group === 'bundled') hasBundledPath = true
      // Table rows share one lookup. Only the process name belongs to this row.
      const resolved = key==='process' ? p.name : item.value
      if (resolved === undefined || (summary && key === 'input')) {
        symbolic = true
        return item.label
      }
      const part = shortValue(resolved, item.group === 'bundled' ? 1024 : 100)
      spaced ||= /\s/.test(part)
      return part
    }) + (value.length > 1024 ? '…' : '')
    return { text, symbolic, spaced }
  }
  const words: {text:string; symbolic:boolean}[] = []
  let length = 0
  for (let i=-1; i<p.args.length; i++) {
    const value = i>=0 ? p.args[i] : step ? p.command : p.command.trim()
    const {text, symbolic, spaced} = expand(value)
    const word = /[\r\n\t"]/.test(text) ? JSON.stringify(text)
      : !text || spaced ? '"' + text + '"' : text
    if (words.length) length++
    words.push({text:shortValue(word,1024 - length),symbolic})
    length += word.length
    if (length >= 1024) break
  }
  const resultPath = p.output === 'file' ? shortValue(expand(p.file).text,1024) : ''
  return { command:words.map(w=>w.text).join(' '), words, resultPath, unknown, hasBundledPath }
}
