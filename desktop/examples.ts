import { defaultPreferences } from '../shared/preferences'
import { newProcess, newRule, newTask, workspaceFormat, type Task, type Workspace } from '../shared/model'
import { arch, cpus, release, totalmem, type } from 'node:os'

export function machineInfo(native: boolean, version: string) {
  const cpu = cpus()
  return { version, native, platform: type() + ' ' + release(), arch: arch(),
    cpu: cpu[0]?.model.trim() || 'Unknown CPU', cores: cpu.length, ram: totalmem() }
}
function example(id: string, name: string, icon: Task['icon'], choices: string[][], args: string[] = []): Task {
  return {
    ...newTask(name), id, icon, checks: [newRule('same')],
    processes: choices.map(([name, method], i) => ({
      ...newProcess(i), id: id + '-' + method, name, command: '{{node}}', args: ['{{examples}}/' + id + '.cjs', method, ...args]
    }))
  }
}
export function examples(): Workspace {
  const sorting = example('sort', 'Sorting algorithms', 'sort', [
    ['Quick Sort', 'quick'], ['Merge Sort', 'merge'], ['Heap Sort', 'heap'], ['Radix Sort', 'radix']
  ], ['{{size}}', '{{iteration}}'])
  sorting.variables = [{ key: 'size', value: '600000' }]
  sorting.options.units = 600000
  const json = example('json', 'JSON parsing', 'code', [
    ['Full document', 'batch'], ['Line by line', 'lines'], ['Chunked', 'chunks']
  ])
  json.options.units = 20000
  const gzip = example('compress', 'File compression', 'archive', [
    ['Gzip · Fast', '1'], ['Gzip · Default', '6'], ['Gzip · Best', '9']
  ], ['-o', '{{output}}'])
  gzip.processes.forEach(p => { p.output = 'file' })
  gzip.checks = [newRule('nonempty'), { ...newRule('trim'), source: 'stdout', value: 'Verified' }]
  const search = example('search', 'Text search', 'search', [
    ['Index of', 'index'], ['RegExp', 'regex'], ['Split', 'split']
  ])
  search.checks = [{ ...newRule('trim'), value: '50000' }]
  search.input = { type: 'text', value: 'fox' }
  return {
    format: workspaceFormat, tasks: [sorting, json, gzip, search], current: sorting.id,
    prefs: defaultPreferences()
  }
}
