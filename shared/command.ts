import { variableValue, type ProcessSpec, type Sample, type Task } from './model'

// The editor and runner must agree on escaped braces and single-pass expansion.
export function expandTokens(value: string, windows: boolean, lookup: (key: string) => string) {
  return value.replace(/\\?\{\{([A-Za-z_][\w.-]*)\}\}/g, (token: string, key: string) => {
    if (!token.startsWith('\\')) return lookup(key)
    return windows ? '\\' + lookup(key) : token.slice(1)
  })
}

export const outputPath = '{{output}}'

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

// Illustrate the first measurement or a selected sample. Keep expansion
// bounded even for repeated references to multi-megabyte task input.
export function previewCommand(p: ProcessSpec, task: Task, windows: boolean, sample?: Pick<Sample,'iteration'|'warmup'>) {
  const iteration = sample?.iteration ?? 1
  const vars = new Map(task.variables.map(pair => [pair.key, pair]))
  const file = task.input.type === 'file'
  const values = new Map(Object.entries({
    node: 'node', examples: '‹examples›', task: task.name, process: sample ? p.name : p.name.trim(),
    input: file ? '‹task-file›' : task.input.value, inputFile: file ? '‹task-file›' : '‹input›',
    output: '‹output›', dir: '‹temp›', iteration: String(iteration), phase: sample?.warmup ? 'warmup' : 'measure'
  }))
  let command = ''
  let unknown = ''
  const expand = (value:string) => expandTokens(value.slice(0, 1024), windows, key => {
    const pair = vars.get(key)
    if (pair && !values.has(key)) values.set(key,variableValue(pair,iteration))
    const found = values.get(key)
    if (found === undefined) {
      unknown ||= key
      return '{{' + key + '}}'
    }
    return found.length > 100 ? found.slice(0, 100) + '…' : found
  }) + (value.length > 1024 ? '…' : '')
  for (const value of [sample ? p.command : p.command.trim(), ...p.args]) {
    if (command.length > 1024) break
    const expanded = expand(value)
    // Keep ordinary Windows paths readable. Quotes show the boundaries of
    // a single argument with spaces, and control characters stay visible.
    const display = /[\r\n\t"]/.test(expanded) ? JSON.stringify(expanded)
      : !expanded || /\s/.test(expanded) ? '"' + expanded + '"' : expanded
    command += (command ? ' ' : '') + display
  }
  const resultPath = p.output === 'file' ? expand(p.file) : ''
  return { command: command.length > 1024 ? command.slice(0, 1024) + '…' : command, resultPath, unknown }
}
