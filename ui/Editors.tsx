import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Braces, ChartNoAxesColumn, ChevronDown, FileInput, FileOutput, FileUp, FolderOpen, ListChecks, Plus, Repeat2, ShieldCheck, SlidersHorizontal, SquareTerminal, Trash2, Variable, X, type LucideIcon } from 'lucide-react'
import { optionKeys } from '../shared/preferences'
import { commandLinks, outputPath } from '../shared/command'
import { builtins, checkerTokens, executionLimitError, inputError, optionsError, processIssue, taskError } from '../shared/validate'
import { checks, colors, expandableChecks, icons, newRule, selected, type Input, type Measurement, type Operator, type Options, type Pair, type ProcessSpec, type Rule, type Task } from '../shared/model'
import { enteredText, LineEndings, ProcessIO, ProcessPreview, SharedInput } from './ProcessIO'
import { api, Button, DialogActions, Dot, Field, FileField, IconButton, label, Menu, Modal, Select, Toggle, taskIcons } from './kit'
import type { Draft } from '../shared/drafts'

function replace<T>(items: T[], index: number, value: T): T[] {
  return items.map((item, i) => i === index ? value : item)
}
const drop = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index)
function move<T>(list: T[], from: number, to: number) {
  const copy = list.slice()
  copy.splice(to, 0, ...copy.splice(from, 1))
  return copy
}
type Value<T> = { value: T; set: (value: T) => void }
export function SwitchRow({ label, info, value, set }: Value<boolean> & { label: string; info: ReactNode }) {
  return <div className="switch-row"><div><strong>{label}</strong><div className="hint">{info}</div></div>
    <Toggle label={label} value={value} onChange={set}/></div>
}
export function Tabs<T extends string>({ items, value, set }: Value<T> & { items: [T, string, LucideIcon][] }) {
  return <nav className="tabs">{items.map(([id, name, Icon]) =>
    <button key={id} type="button" className={value === id ? 'active' : ''} aria-pressed={value === id} onClick={() => set(id)}><Icon size={16}/>{name}</button>)}</nav>
}
function NumberInput({ name, value, set, suffix, min = 0, step = 1 }: Value<number> & { name: string; suffix?: string; min?: number; step?: number | 'any' }) {
  return <Field title={name}><div className="unit-input">
    <input type="number" min={min} step={step} aria-label={name} value={Number.isFinite(value) ? value : ''} onChange={e => set(e.target.valueAsNumber)}/>
    {suffix && <span>{suffix}</span>}
  </div></Field>
}
export function RunOptions({ value: v, set }: Value<Options>) {
  const patch = (part: Partial<Options>) => set({ ...v, ...part })
  return <>
    <div className="field-grid">
      <NumberInput name="Iterations" min={1} value={v.iterations} set={iterations => patch({iterations})}/>
      <NumberInput name="Warmups" value={v.warmups} set={warmups => patch({warmups})}/>
      <NumberInput name="Timeout per execution" min={1} suffix="ms" value={v.timeoutMs} set={timeoutMs => patch({timeoutMs})}/>
      <NumberInput name="Delay between executions" suffix="ms" value={v.delayMs} set={delayMs => patch({delayMs})}/>
      <Field title="Execution order"><Select label="Execution order" value={v.order} set={order => patch({order})}
        options={{rotate:'Round robin · rotate first', random:'Shuffle each iteration', grouped:'Group by process'}}/></Field>
      <NumberInput name="Work units per execution" min={0} step="any" value={v.units} set={units => patch({units})}/>
    </div>
    <Field title="Retain full output" hint="Previews and digests appear in history. Retained files use additional disk space.">
      <Select label="Retain full output" value={v.keep} set={keep => patch({keep})}
        options={{none:'Never', errors:'On failure only', all:'Every execution, including warmups'}}/>
    </Field>
  </>
}

function Pairs({ value: list, set, variables = false }: Value<Pair[]> & { variables?: boolean }) {
  const noun = variables ? 'variable' : 'environment variable'
  return <div className="collection">
    {list.map(({ key, value, cycle }, i) => <div key={i} className={cycle ? 'pair cycling' : 'pair'}>
      <input aria-label={`${noun} ${i + 1} name`} className="mono" placeholder={variables ? 'size' : 'LANG'} value={key} onChange={e => set(replace(list, i, { ...list[i], key: e.target.value }))}/>
      <span>=</span>
      {cycle ? <textarea className="mono" aria-label={'Values for variable ' + (i+1)} rows={3} placeholder="One value per iteration" value={value}
        onChange={e => set(replace(list,i,{ key, cycle, value:e.target.value }))}/> :
        <input aria-label={`${noun} ${i + 1} value`} className="mono" placeholder="Value" value={value} onChange={e => set(replace(list, i, { key, value: e.target.value }))}/>}
      {variables && <IconButton icon={Repeat2} className={cycle ? 'cycle-on' : ''} aria-pressed={!!cycle} label={'Cycle values for variable ' + (i+1)}
        onClick={() => set(replace(list,i,{ key,cycle:!cycle,value }))}/>}

      <IconButton icon={X} label={'Remove ' + noun + ' ' + (i + 1)} onClick={() => set(drop(list, i))}/>
    </div>)}
    <Button size="sm" icon={Plus} onClick={() => set([...list, {key: '', value: ''}])}>Add {noun}</Button>
  </div>
}
const names: Record<string, string> = {
  input: 'Shared text or input file path', inputFile: 'Path to the shared input', output: 'Unique file path for this execution',
  dir: 'Temporary folder for this execution', iteration: 'Iteration number starting at 1', phase: 'warmup or measure',
  task: 'Task name', process: 'Process name', node: 'Bundled Node.js runtime', examples: 'Example programs folder',
  result: 'Selected output as a file', stdout: 'Standard output file', stderr: 'Standard error file', exitCode: 'Process exit code'
}
function tokens(task: Task, validator = false) {
  return [...task.variables.map(pair => pair.key).filter(Boolean), ...(validator ? checkerTokens : []), ...builtins]
}
function tokenItems(task: Task, validator: boolean, insert: (value:string)=>void) {
  return tokens(task,validator).map(key => {
    const name = '{{' + key + '}}'
    return { name, note:Object.hasOwn(names,key) ? names[key] : 'Task variable', action:() => insert(name) }
  })
}
function TokenHelp({ task, validator }: { task: Task; validator?: boolean }) {
  return <details className="token-help"><summary><Braces size={15}/> Available variables <ChevronDown size={14}/></summary>
    <div>{tokens(task, validator).map((key, i) => <div className="token-info" key={i}><code>{'{{' + key + '}}'}</code>
      <span>{Object.hasOwn(names,key) ? names[key] : task.variables.find(v => v.key === key)?.value}</span></div>)}</div>
  </details>
}
function ArgumentLabel({ task, arg }: {task:Task; arg:string}) {
  const file = task.input.type === 'file'
  if (/^\{\{examples\}\}\/[\w.-]+\.cjs$/.test(arg)) return <span className="argument-label"><FolderOpen size={15}/>
    <span className="ellipsis">Examples / {arg.slice('{{examples}}/'.length)}</span></span>
  if (arg === outputPath) return <span className="argument-label"><FileOutput size={15}/>Output path</span>
  if (arg !== '{{input}}' && arg !== '{{inputFile}}') return null
  return <span className="argument-label"><FileInput size={15}/>
    {file ? 'Task file path' : arg === '{{inputFile}}' ? 'Task input as a file' : 'Task input'}
  </span>
}
function Args({ task, value, set, validator = false }: Value<string[]> & { task: Task; validator?: boolean }) {
  const [bulk, setBulk] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const previousLength = useRef(value.length)
  const focusNew = useRef(false)
  useLayoutEffect(() => {
    if (value.length > previousLength.current) {
      const row = list.current?.querySelectorAll('.arg').item(value.length-1)
      row?.scrollIntoView({block:'nearest'})
      if (focusNew.current) row?.querySelector('textarea')?.focus()
    }
    previousLength.current = value.length
    focusNew.current = false
  }, [value.length])
  return <div className="collection args" ref={list}>
    <div className="args-heading"><span>Arguments</span>
      {(bulk || !value.some(v => /[\r\n]/.test(v))) && <button type="button" className="link" onClick={() => setBulk(!bulk)}>{bulk ? 'Edit rows' : 'Edit as lines'}</button>}
    </div>
    {bulk ? <textarea className="mono" aria-label="Arguments, one per line" spellCheck={false} rows={5} placeholder="One argument per line. Spaces are preserved." value={value.join('\n')}
      onChange={e => set(e.target.value ? e.target.value.split('\n') : [])}/> :
      value.map((arg, i) => <div className="arg" key={i}>
        <div className="arg-index">{i + 1}</div>
        <div className="token-field">
          <textarea className="mono" spellCheck={false} rows={Math.min(5, arg.split('\n').length)} aria-label={'Argument ' + (i + 1)} value={arg}
            placeholder="Literal value or {{variable}}" onChange={e => set(replace(value, i, e.target.value))}/>
          {!validator && <ArgumentLabel task={task} arg={arg}/>}
          <Menu label={'Insert variable in argument ' + (i + 1)} className="icon-button" trigger={<Braces size={15}/>}
            items={tokenItems(task, validator, token => set(replace(value, i, arg + token)))}/>
        </div>
        <IconButton size={14} icon={ArrowUp} label={'Move argument ' + (i + 1) + ' up'} disabled={i === 0} onClick={() => set(move(value, i, i - 1))}/>
        <IconButton size={14} icon={ArrowDown} label={'Move argument ' + (i + 1) + ' down'} disabled={i === value.length - 1} onClick={() => set(move(value, i, i + 1))}/>
        <IconButton size={15} icon={X} label={'Remove argument ' + (i + 1)} onClick={() => set(drop(value, i))}/>
      </div>)}
    {!bulk && <div className="button-row">
      <Button icon={Plus} size="sm" onClick={() => { focusNew.current = true; set([...value, '']) }}>Add argument</Button>
      <Button icon={FolderOpen} look="quiet" size="sm" onClick={async () => {
        const path = await api.pick('file')
        if (path) set([...value, path])
      }}>Add file path</Button>
      {!validator && <Menu label="Add variable argument" trigger={<><Braces size={15}/>Variable<ChevronDown size={13}/></>}
        className="button sm quiet" items={tokenItems(task,false, token => set([...value,token]))}/>}
    </div>}
    <div className="hint">One argument per {bulk ? 'line' : 'row'}. Paths with spaces need no quotes.</div>
  </div>
}

const noExpected: Operator[] = ['empty','nonempty','same']
const expectedLabel: Partial<Record<Operator, string>> = {
  regex: 'Pattern', maxTime: 'Maximum milliseconds', maxMemory: 'Maximum MiB', json: 'Expected JSON', pointer: 'Expected JSON value',
  bytes: 'Minimum bytes', number: 'Expected number', sha256: 'SHA-256 hex digest'
}
function Rules({ task, value: list, set, shared = false }: Value<Rule[]> & {task: Task; shared?: boolean}) {
  return <div className="collection rules">
    {shared && <div className="info-box"><ShieldCheck size={18}/><div>These checks apply to every selected process.
      Failures are recorded without stopping the benchmark.</div></div>}
    {list.map((rule, i) => {
      const { kind, value, extra } = rule
      const patch = (part: Partial<Rule>) => set(replace(list, i, { ...rule, ...part }))
      const update = (value: string) => patch({ value })
      const title = expectedLabel[kind] || 'Expected text'
      return <div className="rule" key={i}>
        <div className="rule-top">
          <Select label={'Check ' + (i + 1)} value={kind} set={kind => set(replace(list, i, { ...newRule(kind), source: rule.source }))} options={checks}/>
          {!['maxTime','maxMemory'].includes(kind) && <Select label={'Source for check ' + (i + 1)} value={rule.source} set={source => patch({source})}
            options={{result:'Process result',stdout:'Standard output',stderr:'Standard error'}}/>}
          <IconButton icon={Trash2} label={'Remove check ' + (i + 1)} onClick={() => set(drop(list, i))}/>
        </div>
        {kind === 'same' && <p className="hint">Compares full bytes at the same iteration. The first selected process runs first and supplies the reference.</p>}
        {kind === 'reference' ? <FileField title="Reference file" placeholder="Path to a known-good file" value={value} set={update}/> :
          kind === 'custom' ? <>
            <FileField title="Validator executable" kind="program" placeholder="Validator executable" value={value} set={update}/>
            <Args validator task={task} value={rule.args} set={args => patch({args})}/>
            <div className="hint">Runs after timing. Pass <code>{'{{result}}'}</code> for the result file. Exit zero to pass. A failure includes the validator’s diagnostic.</div>
            <TokenHelp task={task} validator/>
          </> : !noExpected.includes(kind) && <>
            {kind === 'pointer' && <input aria-label="JSON pointer" className="mono" placeholder="JSON pointer, e.g. /data/0/value" value={extra} onChange={e => patch({extra:e.target.value})}/>}
            {['regex','bytes','number','sha256','maxTime','maxMemory'].includes(kind)
              ? <div className="row">
                <input aria-label={title} placeholder={title} className="mono" value={value} onChange={e => update(e.target.value)}/>
                {['regex','bytes','number'].includes(kind) && <input className="mono" value={extra}
                  aria-label={kind === 'bytes' ? 'Maximum bytes' : kind === 'regex' ? 'Flags' : 'Tolerance'}
                  placeholder={kind === 'bytes' ? 'Maximum bytes' : kind === 'regex' ? 'Flags (e.g. im)' : 'Tolerance (0)'} onChange={e => patch({extra:e.target.value})}/>}
              </div>
              : <textarea aria-label={title} className="mono" rows={3} placeholder={title} value={value.replace(/\r\n?/g,'\n')}
                  onChange={e => update(enteredText(value,e.target.value))}/>}
            {kind === 'exact' && <div className="row">
              <span className="hint grow">All whitespace counts. Press Enter to include a trailing newline.</span>
              <LineEndings label={'Line endings for check ' + (i + 1)} value={value} set={update}/>
            </div>}
            {expandableChecks.includes(kind) && <>
              <SwitchRow label="Expand variables in expected value" value={!!rule.expand} set={expand => patch({expand})}
                info={<>Use <code>{'{{iteration}}'}</code> or a task variable to check a different answer for each input.</>}/>
              {rule.expand && <TokenHelp task={task}/>}
            </>}
          </>}
      </div>
    })}
    <Button size="sm" icon={Plus} onClick={() => set([...list, newRule()])}>Add check</Button>
  </div>
}

function Measurements({ value: list, set }: Value<Measurement[]>) {
  const add = () => set([...list,{ id:crypto.randomUUID(), name:'', unit:'', source:'result', format:'number', selector:'', min:'', max:'' }])
  return <div className="collection rules">
    <div className="info-box"><ChartNoAxesColumn size={17}/><div>Chart a value emitted by each process. A missing or invalid number fails that execution. Optional bounds can enforce a target.</div></div>
    {list.map((m, i) => {
      const patch = (part: Partial<Measurement>) => set(replace(list, i, { ...m, ...part }))
      return <div className="rule" key={m.id}>
        <div className="rule-top">
          <input aria-label="Metric name" maxLength={48} placeholder="Metric name, e.g. Frame rate" value={m.name} onChange={e => patch({name:e.target.value})}/>
          <input aria-label="Metric unit" maxLength={14} placeholder="Unit, e.g. fps" value={m.unit} onChange={e => patch({unit:e.target.value})}/>
          <IconButton icon={Trash2} label={'Remove metric ' + (i+1)} onClick={() => set(drop(list,i))}/>
        </div>
        <div className="field-grid">
          <Field title="Read from"><Select label="Metric source" value={m.source} set={source => patch({source})}
            options={{result:'Process result',stdout:'Standard output',stderr:'Standard error'}}/></Field>
          <Field title="Extract using"><Select label="Metric format" value={m.format} set={format => patch({format,selector:''})}
            options={{number:'Entire output as number',pointer:'JSON pointer',regex:'Regular expression'}}/></Field>
        </div>
        {m.format !== 'number' && <Field title={m.format === 'pointer' ? 'JSON pointer' : 'Regular expression'}
          hint={m.format === 'pointer' ? 'Use / for nested properties, e.g. /frames/0/fps.' : 'Use the first capture group for the number. Without a group the entire match must be numeric.'}>
          <input aria-label="Metric selector" className="mono" value={m.selector} onChange={e => patch({selector:e.target.value})}
            placeholder={m.format === 'pointer' ? '/stats/fps' : 'fps=([0-9.]+)'}/>
        </Field>}
        <div className="row">
          <input aria-label="Metric minimum" placeholder="Minimum (optional)" value={m.min} onChange={e => patch({min:e.target.value})}/>
          <input aria-label="Metric maximum" placeholder="Maximum (optional)" value={m.max} onChange={e => patch({max:e.target.value})}/>
        </div>
      </div>
    })}
    <Button size="sm" icon={Plus} onClick={add}>Add metric</Button>
  </div>
}

type EditorProps<T> = { initial: T; fresh: boolean; recovered?:boolean; save: (value: T) => void; close: () => void }

function useDraft(close:()=>void,recovered=false) {
  const [dirty,mark]=useState(recovered)
  const [prompt,ask]=useState(false)
  const [error,fail]=useState('')
  function save(value:Draft) {
    mark(true)
    void api.saveDraft(value).then(()=>fail(''),()=>fail('Could not save a recovery copy. Keep the editor open and check available disk space.'))
  }
  async function discard() {
    try { await api.saveDraft(null); close() }
    catch { fail('Could not clear the draft. Check permissions on the workspace folder and retry.') }
  }
  return {
    dirty,save,close:()=>dirty?ask(true):close(),error,
    prompt:prompt && <Modal width={450} title="Discard changes?" close={()=>ask(false)}
      footer={<><Button look="quiet" onClick={()=>ask(false)}>Keep editing</Button>
        <Button look="danger" onClick={discard}>Discard changes</Button></>}>
      <div className="modal-body prose">{error || 'This will discard the unfinished edit and its local recovery copy.'}</div>
    </Modal>
  }
}
function RunPlan({ task }: { task: Task }) {
  const issue = optionsError(task.options)
  if (issue) return <div className="issue">{issue}</div>
  const count = selected(task).length
  const measured = task.options.iterations * (count || 1)
  const warmups = task.options.warmups * (count || 1)
  const total = measured + warmups
  const limit = executionLimitError(total)
  return <section className="run-plan" aria-label="Run plan">
    <h3>Run plan</h3>
    <strong>{total.toLocaleString('en-US')} <small>{total === 1 ? 'execution' : 'executions'}</small></strong>
    <p>{count ? 'Across ' + label(count,'selected process','selected processes') : 'Per process you select'}</p>
    <div className="plan-bar" aria-hidden><span style={{width:100 * warmups / total + '%'}}/></div>
    <div className="plan-key"><span>{measured.toLocaleString('en-US')} measured</span><span>{label(warmups,'warmup')}</span></div>
    {limit && <div className="issue">{limit}</div>}
  </section>
}

const optionLabels: Record<keyof Options,string> = {
  iterations:'Iterations',warmups:'Warmups',timeoutMs:'Timeout',delayMs:'Delay',order:'Order',keep:'Retention',units:'Work units'
}
export function TaskEditor({ initial, fresh, close, save, importTask, defaults, recovered }: EditorProps<Task> & {importTask?: () => void; defaults:Options}) {
  const [task, set] = useState(initial)
  const draft=useDraft(close,recovered)
  const overrides = task.overrides ?? optionKeys
  const [tab, select] = useState<'general' | 'input' | 'checks' | 'metrics'>('general')
  const [error, fail] = useState('')
  const patch = (v: Partial<Task>) => {
    const next={...task,...v}
    set(next); fail('')
    draft.save({type:'task',task:next,fresh})
  }
  const commit = () => {
    const next = { ...task, name: task.name.trim() }
    const inputMessage = inputError(task.input,true)
    if (inputMessage) { select('input'); fail(inputMessage); return }
    const message = taskError(next)
    if (message) fail(message)
    else save(next)
  }
  return <Modal title={fresh ? 'New task' : 'Configure task'} width={952} className="task-editor" close={draft.close}
    navigation={<Tabs value={tab} set={select} items={[['general','General',SlidersHorizontal],['input','Input & variables',FileInput],['checks',`Checks (${task.checks.length})`,ListChecks],['metrics',`Metrics (${task.measurements?.length || 0})`,ChartNoAxesColumn]]}/>}
    subtitle={recovered?'Recovered unsaved changes':undefined}
    footer={<>{importTask && !draft.dirty && <Button icon={FileUp} look="quiet" onClick={importTask}>Import JSON</Button>}<DialogActions title={fresh ? 'Create task' : 'Save changes'} close={draft.close} confirm={commit} error={error||draft.error}/></>}>
    {draft.prompt}
    <div className={tab === 'general' ? 'modal-body task-general' : 'modal-body form task-fields'} key={tab}>
      {tab === 'general' ? <>
        <div className="form">
          <Field title="Task name">
            <div className="name-row">
              <div className="icon-select">
                {(() => { const Icon = taskIcons[task.icon]; return <Menu label="Choose task icon" align="left" className="button outline"
                  trigger={<><Icon size={17}/><ChevronDown size={13}/></>} items={icons.map(icon => ({
                    name: icon[0].toUpperCase() + icon.slice(1), icon: taskIcons[icon], active: task.icon === icon, action: () => patch({icon})
                  }))}/> })()}
              </div>
              <input aria-label="Task name" placeholder="e.g. Image resizing" autoFocus={fresh} maxLength={120} value={task.name} onChange={e => patch({name:e.target.value})}
                onKeyDown={e => { if (e.key === 'Enter') commit() }}/>
            </div>
          </Field>
          <RunOptions value={task.options} set={options => patch({options,overrides:optionKeys.filter(key =>
            overrides.includes(key) || options[key] !== task.options[key])})}/>
          <Field title="Save output previews" hint="This choice overrides the global preview setting for this task.">
            <Select label="Task output previews" value={task.preview == null ? 'default' : task.preview ? 'on':'off'}
              set={v=>patch({preview:v==='default'?undefined:v==='on'})}
              options={{default:'Follow global setting',on:'Always save previews',off:'Never save previews'}}/>
          </Field>
        </div>
        <div className="form plan-column">
          <RunPlan task={task}/>
          <div className="task-overrides">
            <div className="row"><strong>{overrides.length ? 'Task overrides' : 'Following task defaults'}</strong><span className="grow"/>
              {!!overrides.length && <button className="link" onClick={()=>patch({options:{...defaults},overrides:[]})}>Use all defaults</button>}</div>
            <p className="hint">{overrides.length ? 'Click an override to follow its global default again.' : 'Editing a run option sets an override for this task.'}</p>
            <div className="override-tags">{overrides.map(k=><Button size="sm" key={k} aria-label={'Use default for ' + optionLabels[k]}
              onClick={()=>patch({options:{...task.options,[k]:defaults[k]},overrides:overrides.filter(v=>v!==k)})}>{optionLabels[k]}<X size={12}/></Button>)}</div>
          </div>
        </div>
      </> : tab === 'input' ? <>
        <Field title="Working directory" hint="Relative paths resolve from here. Defaults to your home folder.">
          <FileField kind="directory" title="Working directory" placeholder="Home folder" value={task.cwd} set={cwd => patch({cwd})}/>
        </Field>
        <Field title="Task input" hint="Processes receive this on standard input by default. In Setup, you can pass it as an argument or choose a different input for one process.">
          <SharedInput value={task.input} set={input => patch({input})}/>
        </Field>
        <Field title="Task variables" hint="Use {{name}} in arguments, paths and environment values. Toggle the loop icon to cycle through one value per line. All processes get the same value at a given iteration. Warmups and measurements each start at line one.">
          <Pairs variables value={task.variables} set={variables => patch({variables})}/>
        </Field>
        <TokenHelp task={task}/>
      </> : tab === 'metrics' ? <Measurements value={task.measurements || []} set={measurements => patch({measurements})}/> : <Rules task={task} shared value={task.checks} set={checks => patch({checks})}/>}
    </div>
  </Modal>
}

const colorNames = ['Lime','Violet','Sky','Orange','Pink','Mint','Yellow','Blue']
type ProcessEditorProps = Omit<EditorProps<ProcessSpec>, 'save'> & {
  task:Task; windows:boolean; initialCodes?:string; initialInput?:Input
  save:(spec:ProcessSpec, input:Input)=>void
}

export function ProcessEditor({ task, initial, fresh, close, save, recovered, initialCodes, initialInput, windows }: ProcessEditorProps) {
  const [p, set] = useState(initial)
  const [codes, setCodes] = useState(initialCodes ?? p.exitCodes.join(', '))
  const [input, setInput] = useState(initialInput ?? task.input)
  const [editingInput, editInput] = useState(false)
  const [confirmPath, askPath] = useState(false)
  const draft = useDraft(close,recovered)
  const [tab, select] = useState<'setup'|'checks'|'env'>('setup')
  const [error, fail] = useState('')
  const changedInput = input.type !== task.input.type || input.value !== task.input.value
  const current = {...task, input}
  const links = commandLinks(p, windows)
  const patch = (v: Partial<ProcessSpec>, exitCodes=codes, taskInput=input) => {
    const next = {...p,...v}
    set(next); fail(''); setCodes(exitCodes); setInput(taskInput); askPath(false)
    draft.save({type:'process',spec:next,taskId:task.id,fresh,codes:exitCodes,
      taskInput:taskInput === task.input ? undefined : taskInput})
  }
  const commit = () => {
    if (!/^\s*\d+(\s*,\s*\d+)*\s*$/.test(codes)) {
      select('checks'); fail('Enter allowed exit codes separated by commas.'); return
    }
    const next = { ...p, name: p.name.trim(), command: p.command.trim(), exitCodes: codes.split(',').map(Number) }
    const sharedError = inputError(input, true)
    if (sharedError) { select('setup'); editInput(true); fail('Task input · ' + sharedError); return }
    const issue = processIssue(next)
    if (issue) { select(issue.section); editInput(false); fail(issue.message); return }
    if (!confirmPath && p.output === 'file' && p.file === outputPath && !links.output.length && !links.outputEnv) {
      select('setup'); askPath(true)
      fail('No output path in the arguments or environment. Add the path or save anyway if the program finds it another way.')
      return
    }
    save(next,input)
  }
  return <Modal title={fresh ? 'Add process' : 'Edit process'} subtitle={(recovered?'Recovered unsaved changes · ':'')+task.name}
    close={draft.close} width={908} className="process-editor"
    navigation={<Tabs value={tab} set={select} items={[['setup','Setup',SquareTerminal],['checks','Checks ('+(task.checks.length+p.checks.length)+')',ListChecks],['env','Environment',Variable]]}/>}
    footer={<>
      {changedInput && <div className="input-change">Shared task input will change.
        <button className="link" onClick={() => patch({},codes,task.input)}>Revert</button>
      </div>}
      <DialogActions title={confirmPath ? 'Save anyway' : fresh ? 'Add process' : 'Save changes'} confirm={commit} close={draft.close} error={error||draft.error}/>
    </>}>
    {draft.prompt}
    <div className="modal-body process-setup" hidden={tab !== 'setup'}>
      <div className="process-command form">
        <div className="proc-name">
          <Field title="Process name"><input aria-label="Process name" autoFocus={fresh} placeholder="e.g. Quick Sort" maxLength={120} value={p.name} onChange={e => patch({ name: e.target.value })}/></Field>
          <Field title="Chart color"><Menu label="Chart color" className="button outline color-picker"
            trigger={<><Dot color={p.color}/>{colorNames[colors.indexOf(p.color)] || 'Custom'}<ChevronDown size={14}/></>}
            items={colors.map((color,i) => ({name:colorNames[i],color,active:p.color===color,action:()=>patch({color})}))}/></Field>
        </div>
        <Field title="Executable" hint="For scripts, choose the interpreter and add the script as the first argument.">
          <FileField title="Executable" kind="program" placeholder="Program name or path, e.g. python3" value={p.command} set={command => patch({command})}
            alias={p.command === '{{node}}' && <span className="argument-label"><SquareTerminal size={15}/>Bundled Node.js</span>}/>
        </Field>
        <Args task={current} value={p.args} set={args => patch({args})}/>
      </div>
      <ProcessIO task={current} spec={p} patch={patch} links={links} codes={codes} showChecks={() => select('checks')}
        editing={editingInput} edit={editInput}
        setInput={value => patch({},codes,value)}/>
    </div>
    {tab !== 'setup' && <div className="modal-body process-options form" key={tab}>
      {tab === 'checks' ? <>
        <Field title="Allowed exit codes" hint="A different code fails the execution. Separate multiple codes with commas.">
          <input className="mono" aria-label="Allowed exit codes" value={codes} onChange={e => patch({},e.target.value)}/>
        </Field>
        {task.checks.length > 0 && <Field title="Task checks" hint="Edit these for all processes in Configure → Checks.">
          <div className="inherited-checks">{task.checks.map((rule,i) => <div key={i}>
            <span>{checks[rule.kind]}</span>
            {rule.kind !== 'maxMemory' && rule.kind !== 'maxTime' && <span>{rule.source === 'result' ? 'Process result' : rule.source}</span>}
          </div>)}</div>
        </Field>}
        <Field title="Checks for this process">
          <Rules task={current} value={p.checks} set={checks => patch({checks})}/>
        </Field>
      </> : <>
        <Field title="Working directory" hint="Overrides the task working directory. Use {{dir}} for a fresh folder on every execution.">
          <FileField kind="directory" title="Working directory" placeholder={task.cwd || 'Use task directory'} value={p.cwd} set={cwd => patch({cwd})}/>
        </Field>
        <SwitchRow label="Inherit system environment" info="Overrides below take precedence. Use absolute executable paths if PATH is unavailable." value={p.inheritEnv} set={inheritEnv => patch({inheritEnv})}/>
        <Field title="Environment overrides" hint="Overrides are stored in plain text with the task and its run history. Avoid storing secrets here.">
          <Pairs value={p.env} set={env => patch({env})}/>
        </Field>
        <TokenHelp task={current}/>
      </>}
    </div>}
    <ProcessPreview task={current} spec={p} windows={windows} links={links}/>
  </Modal>
}
