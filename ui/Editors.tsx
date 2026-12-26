import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChartNoAxesColumn, ChevronDown, ClipboardPaste, Copy, FileInput, FileUp, FolderOpen, ListChecks, Plus, Settings2, ShieldCheck, SlidersHorizontal, SquareTerminal, Trash2, Variable, X, type LucideIcon } from 'lucide-react'
import { optionKeys } from '../shared/preferences'
import { commandLinks, missingMessage, missingVariables, outputPath, variableUses } from '../shared/command'
import { AddVariable, TaskVariables, ValueField, VariableScope } from './Variables'
import { executionLimitError, inputError, maxChecks, maxMetrics, optionsError, processIssue, processLimitError, taskIssue, variablesError } from '../shared/validate'
import { checks, colors, expandableChecks, icons, newRule, selected, type BundledPaths, type Input, type Measurement, type Operator, type Options, type Pair, type ProcessSpec, type Rule, type Task } from '../shared/model'
import { LineEndings, ProcessIO, ProcessPreview, SharedInput } from './ProcessIO'
import { linesAfter, PasteCommand } from './PasteCommand'
import { api, Button, DialogActions, Dot, enteredText, Field, IconButton, label, Menu, Modal, Select, Toggle, taskIcons } from './kit'
import { draftUpdate, type Draft, type DraftUpdate } from '../shared/drafts'
import { same } from '../shared/taskChanges'
import './authoring.css'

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
export function SwitchRow({ label, info, value, set, disabled }: Value<boolean> & { label: string; info: ReactNode; disabled?:boolean }) {
  return <div className="switch-row"><div><strong>{label}</strong><div className="hint">{info}</div></div>
    <Toggle label={label} value={value} onChange={set} disabled={disabled}/></div>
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

function Environment({value, set}:Value<Pair[]>) {
  return <div className="collection">
    {value.map((pair,i)=><div className="pair" key={i}>
      <input aria-label={'environment variable '+(i+1)+' name'} className="mono" placeholder="LANG" value={pair.key}
        onChange={e=>set(replace(value,i,{...pair,key:e.target.value}))}/>
      <span>=</span>
      <ValueField label={'environment variable '+(i+1)+' value'} placeholder="Value" value={pair.value}
        set={text=>set(replace(value,i,{...pair,value:text}))}/>
      <IconButton icon={X} label={'Remove environment variable '+(i+1)} onClick={()=>set(drop(value,i))}/>
    </div>)}
    <Button size="sm" icon={Plus} onClick={()=>set([...value,{key:'',value:''}])}>Add environment variable</Button>
  </div>
}
// Long lists open as lines, like the paste review, when that keeps every value intact.
function Args({ value, set, validator = false }: Value<string[]> & { validator?: boolean }) {
  const multiline = value.some(v => /[\r\n]/.test(v))
  const [lines, setBulk] = useState(() => value.length > linesAfter && !multiline)
  const bulk=lines && !multiline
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
      {!multiline && <button type="button" className="link" onClick={() => setBulk(!bulk)}>{bulk ? 'Edit rows' : 'Edit as lines'}</button>}
    </div>
    {bulk ? <textarea className="mono" aria-label="Arguments, one per line" spellCheck={false} rows={5} placeholder="One argument per line. Spaces are preserved." value={value.join('\n')}
      onChange={e => set(e.target.value ? e.target.value.split('\n') : [])}/> :
      value.map((arg, i) => <div className="arg" key={i}>
        <div className="arg-index">{i + 1}</div>
        <ValueField label={'Argument '+(i+1)} source={validator?'validator':'command'} rows={Math.min(5,arg.split('\n').length)}
          value={arg} placeholder="Type a value or insert a variable" set={next=>set(replace(value,i,next))}/>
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
      <AddVariable validator={validator} insert={token=>set([...value,token])}/>
    </div>}
    <div className="hint">{bulk ? <>One argument per line. <code>{'{{iteration}}'}</code> inserts the iteration number. Empty lines are empty arguments.</>
      : <>One value per row. {value.some(v=>v.includes('{{'))
        ? 'Select a blue label to inspect or change it.' : 'Spaces stay together without extra quotes.'}</>}</div>
  </div>
}

const noExpected: Operator[] = ['empty','nonempty','same']
const expectedLabel: Partial<Record<Operator, string>> = {
  regex: 'Pattern', maxTime: 'Maximum milliseconds', maxMemory: 'Maximum MiB', json: 'Expected JSON', pointer: 'Expected JSON value',
  bytes: 'Minimum bytes', number: 'Expected number', sha256: 'SHA-256 hex digest'
}
type EditorIssue = {message:string; index?:number}
// Focus only after a user adds a row or attempts to save, including a save from another tab.
function useRowFocus(length:number, issue?:EditorIssue) {
  const collection = useRef<HTMLDivElement>(null)
  const added = useRef<number>(undefined)
  useLayoutEffect(()=>{
    const index = added.current ?? issue?.index
    if (index===undefined) return
    added.current=undefined
    const row = collection.current?.querySelectorAll<HTMLElement>('.rule')[index]
    if (!row) return
    row.scrollIntoView({block:'nearest'})
    const target = (issue ? row.querySelector('input,textarea') : null) ?? row.querySelector<HTMLElement>('input,select')
    if (!(target instanceof HTMLElement)) return
    target.focus()
    if (!issue && target instanceof HTMLInputElement) target.select()
  },[length,issue])
  return {collection,added}
}

function Rules({ value: list, set, shared = false, issue }: Value<Rule[]> & {shared?: boolean; issue?:EditorIssue}) {
  // Rule IDs are editor-local. Keep row state attached when a sibling is removed.
  const [keys,setKeys]=useState(()=>list.map(()=>crypto.randomUUID()))
  const {collection,added} = useRowFocus(list.length,issue)
  const full = list.length>=maxChecks
  function insert(i:number,rule:Rule) {
    added.current=i
    setKeys(keys.toSpliced(i,0,crypto.randomUUID()))
    set(list.toSpliced(i,0,rule))
  }
  return <div className="collection rules" ref={collection}>
    {shared && <div className="info-box"><ShieldCheck size={18}/><div>These checks apply to every selected process.
      Failures are recorded without stopping the benchmark.</div></div>}
    {list.map((rule, i) => {
      const { kind, value, extra } = rule
      const patch = (part: Partial<Rule>) => set(replace(list, i, { ...rule, ...part }))
      const update = (value: string) => patch({ value })
      const title = expectedLabel[kind] || 'Expected text'
      return <div className="rule" key={keys[i]} aria-invalid={issue?.index===i || undefined}>
        <div className="rule-top">
          <Select label={'Check ' + (i + 1)} value={kind} set={kind => set(replace(list, i, { ...newRule(kind), source: rule.source }))} options={checks}/>
          {!['maxTime','maxMemory'].includes(kind) && <Select label={'Source for check ' + (i + 1)} value={rule.source} set={source => patch({source})}
            options={{result:'Process result',stdout:'Standard output',stderr:'Standard error'}}/>}
          <IconButton icon={Copy} label={'Duplicate check ' + (i + 1)} className="duplicate-row" disabled={full}
            onClick={()=>insert(i+1,{...rule,args:[...rule.args]})}/>
          <IconButton icon={Trash2} label={'Remove check ' + (i + 1)} onClick={() => { setKeys(drop(keys,i)); set(drop(list, i)) }}/>
        </div>
        {kind === 'same' && <p className="hint">Compares full bytes at the same iteration. The first selected process runs first and supplies the reference.</p>}
        {kind === 'reference' ? <ValueField label="Reference file" browse="file" placeholder="Path to a known-good file" value={value} set={update}/> :
          kind === 'custom' ? <>
            <ValueField label="Validator executable" source="validator" browse="program" placeholder="Validator executable" value={value} set={update}/>
            <Args validator value={rule.args} set={args => patch({args})}/>
            <div className="hint">Runs after timing. Choose Use variable → Result file to pass the file path. Exit zero to pass.</div>
          </> : !noExpected.includes(kind) && <>
            {kind === 'pointer' && <input aria-label="JSON pointer" className="mono" placeholder="JSON pointer, e.g. /data/0/value" value={extra} onChange={e => patch({extra:e.target.value})}/>}
            {['regex','bytes','number','sha256','maxTime','maxMemory'].includes(kind)
              ? <div className="row">
                {rule.expand ? <ValueField label={title} placeholder={title} value={value} set={update}/> :
                  <input aria-label={title} placeholder={title} className="mono" value={value} onChange={e => update(e.target.value)}/>}
                {['regex','bytes','number'].includes(kind) && <input className="mono" value={extra}
                  aria-label={kind === 'bytes' ? 'Maximum bytes' : kind === 'regex' ? 'Flags' : 'Tolerance'}
                  placeholder={kind === 'bytes' ? 'Maximum bytes' : kind === 'regex' ? 'Flags (e.g. im)' : 'Tolerance (0)'} onChange={e => patch({extra:e.target.value})}/>}
              </div>
              : rule.expand ? <ValueField label={title} rows={3} placeholder={title} value={value} set={update}/> :
                <textarea aria-label={title} className="mono" rows={3} placeholder={title} value={value.replace(/\r\n?/g,'\n')}
                  onChange={e => update(enteredText(value,e.target.value))}/>}
            {kind === 'exact' && <div className="row">
              <span className="hint grow">All whitespace counts. Press Enter to include a trailing newline.</span>
              <LineEndings label={'Line endings for check ' + (i + 1)} value={value} set={update}/>
            </div>}
            {expandableChecks.includes(kind) && <>
              <SwitchRow label="Expand variables in expected value" value={!!rule.expand} set={expand => patch({expand})}
                info="Turn on to insert a variable in the expected value. Otherwise, braces stay literal."/>
            </>}
          </>}
      </div>
    })}
    <Button size="sm" icon={Plus} disabled={full} onClick={()=>insert(list.length,newRule())}>Add check</Button>
    {full && <p className="hint">Remove a check to add another. The limit is {maxChecks}.</p>}
  </div>
}

function Measurements({ value: list, set, issue }: Value<Measurement[]> & {issue?:EditorIssue}) {
  const {collection,added} = useRowFocus(list.length,issue)
  const full = list.length>=maxMetrics
  function insert(i:number,copy?:Measurement) {
    let name = ''
    if (copy?.name.trim()) {
      const names = new Set(list.map(m=>m.name.trim().toLowerCase()))
      for (let n=1;!name || names.has(name.toLowerCase());n++) {
        const suffix = n===1 ? ' copy' : ' copy '+n
        name = copy.name.trim().slice(0,48-suffix.length).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+suffix
      }
    }
    added.current=i
    set(list.toSpliced(i,0,{unit:'',source:'result',format:'number',selector:'',min:'',max:'',...copy,id:crypto.randomUUID(),name}))
  }
  return <div className="collection rules" ref={collection}>
    <div className="info-box"><ChartNoAxesColumn size={17}/><div>Chart a value emitted by each process. A missing or invalid number fails that execution. Optional bounds can enforce a target.</div></div>
    {list.map((m, i) => {
      const patch = (part: Partial<Measurement>) => set(replace(list, i, { ...m, ...part }))
      return <div className="rule" key={m.id} aria-invalid={issue?.index===i || undefined}>
        <div className="rule-top">
          <input aria-label="Metric name" maxLength={48} placeholder="Metric name, e.g. Frame rate" value={m.name} onChange={e => patch({name:e.target.value})}/>
          <input aria-label="Metric unit" maxLength={14} placeholder="Unit, e.g. fps" value={m.unit} onChange={e => patch({unit:e.target.value})}/>
          <IconButton icon={Copy} label={'Duplicate metric ' + (i+1)} className="duplicate-row" disabled={full} onClick={()=>insert(i+1,m)}/>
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
    <Button size="sm" icon={Plus} disabled={full} onClick={()=>insert(list.length)}>Add metric</Button>
    {full && <p className="hint">Remove a metric to add another. The limit is {maxMetrics}.</p>}
  </div>
}

type EditorProps<T> = { windows:boolean; paths:BundledPaths; initial: T; fresh: boolean; recovered?:boolean; save: (value: T) => void; close: () => void }

function useDraft(close:()=>void,recovered=false) {
  const [dirty,mark]=useState(recovered)
  const [prompt,ask]=useState(false)
  const [error,fail]=useState('')
  const latest=useRef(0)
  const previous=useRef<{value:Draft;accepted:boolean;pending:DraftUpdate|null}|null>(null)
  const cleared='Could not clear the draft. Check permissions on the workspace folder and retry.'
  // Stay dirty until the recovery copy is gone, so Cancel still offers to discard it.
  function save(value:Draft|null) {
    const request=++latest.current
    if (value) mark(true)
    // An operation may refuse the first edit before storage sees a snapshot.
    // Clearing a draft also starts a new chain, independent of older replies.
    const update=draftUpdate(previous.current?.value ?? null,value,previous.current?.pending)
    const chain=value && (previous.current ?? {value,accepted:false,pending:null})
    if (chain && value) { chain.value=value; chain.pending=update }
    previous.current=chain
    void api.saveDraft(chain?.accepted ? update : value).then(()=>{
      if (chain) {
        chain.accepted=true
        if (request===latest.current) chain.pending=null
      }
      if (request===latest.current) { fail(''); mark(!!value) }
    },()=>{
      if (chain) chain.accepted=false
      if (request===latest.current) fail(value ? 'Could not save a recovery copy. Keep the editor open and check available disk space.' : cleared)
    })
  }
  async function discard() {
    try { await api.saveDraft(null); close() }
    catch { fail(cleared) }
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
export function TaskEditor({ initial, fresh, close, save, importTask, defaults, recovered, paths, windows }: EditorProps<Task> & {importTask?: () => void; defaults:Options}) {
  const [task, set] = useState(initial)
  const [confirmMissing, askMissing] = useState(false)
  const draft=useDraft(close,recovered)
  const overrides = task.overrides ?? optionKeys
  const [tab, select] = useState<'general' | 'input' | 'checks' | 'metrics'>('general')
  const [error, fail] = useState<ReturnType<typeof taskIssue>>()
  const patch = (v: Partial<Task>) => {
    const next={...task,...v}
    set(next); fail(undefined); askMissing(false)
    // Only a saved task can be restored. New and recovered edits exist only in the draft.
    draft.save(!recovered && !fresh && same(next,initial) ? null : {type:'task',task:next,fresh})
  }
  const changeOptions = (options:Options) => patch({options,overrides:optionKeys.filter(key =>
    overrides.includes(key) || options[key] !== task.options[key])})
  const commit = () => {
    const next = { ...task, name: task.name.trim() }
    const issue = taskIssue(next)
    if (issue) { select(issue.section); fail(issue); return }
    const [missing] = missingVariables(next,variableUses(next,windows))
    if (missing && !confirmMissing) {
      select('input'); askMissing(true)
      fail({section:'input',message:missingMessage(missing)})
      return
    }
    save(next)
  }
  return <Modal title={fresh ? 'New task' : 'Configure task'} width={952} className="task-editor" close={draft.close}
    navigation={<Tabs value={tab} set={select} items={[['general','General',SlidersHorizontal],['input','Input & variables',FileInput],['checks',`Checks (${task.checks.length})`,ListChecks],['metrics',`Metrics (${task.measurements?.length || 0})`,ChartNoAxesColumn]]}/>}
    subtitle={recovered?'Recovered unsaved changes':undefined}
    footer={<>{importTask && !draft.dirty && <Button icon={FileUp} look="quiet" onClick={importTask}>Import JSON</Button>}<DialogActions title={confirmMissing?'Save anyway':fresh ? 'Create task' : 'Save changes'} close={draft.close} confirm={commit} error={error?.message||draft.error}/></>}>
    {draft.prompt}
    <VariableScope task={task} paths={paths} windows={windows} setVariables={variables=>patch({variables})}>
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
                onKeyDown={e => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  commit()
                }}/>
            </div>
          </Field>
          <RunOptions value={task.options} set={changeOptions}/>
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
          <ValueField browse="directory" source="taskPath" label="Working directory" placeholder="Home folder" value={task.cwd} set={cwd => patch({cwd})}/>
        </Field>
        <Field title="Task input" hint="Processes receive this on standard input by default. In Setup, you can pass it as an argument or choose a different input for one process.">
          <SharedInput value={task.input} set={input => patch({input})}/>
        </Field>
        <TaskVariables rename={patch} cover={iterations=>changeOptions({...task.options,iterations})}/>
      </> : tab === 'metrics' ?
        <Measurements issue={error?.section==='metrics' ? error : undefined} value={task.measurements || []} set={measurements => patch({measurements})}/> :
        <Rules shared issue={error?.section==='checks' ? error : undefined} value={task.checks} set={checks => patch({checks})}/>}
    </div>
    </VariableScope>
  </Modal>
}

const colorNames = ['Lime','Violet','Sky','Orange','Pink','Mint','Yellow','Blue']
type ProcessEditorProps = Omit<EditorProps<ProcessSpec>, 'save'> & {
  task:Task; initialCodes?:string; initialInput?:Input; initialVariables?:Pair[]
  save:(spec:ProcessSpec, input:Input, variables:Pair[])=>void
}

export function ProcessEditor({ task, initial, fresh, close, save, recovered, initialCodes, initialInput, initialVariables, windows, paths }: ProcessEditorProps) {
  const [p, set] = useState(initial)
  const [codes, setCodes] = useState(initialCodes ?? p.exitCodes.join(', '))
  const [input, setInput] = useState(initialInput ?? task.input)
  const [variables, setVariables] = useState(initialVariables ?? task.variables)
  const [step, preview] = useState({iteration:1,warmup:false})
  const [paste, setPaste] = useState<string>()
  const [argsKey, setArgsKey] = useState(0)
  const pasteButton = useRef<HTMLButtonElement>(null)
  const [editingInput, editInput] = useState(false)
  const [confirmSave, askSave] = useState(false)
  const draft = useDraft(close,recovered)
  const [tab, select] = useState<'setup'|'variables'|'checks'|'env'>(initialVariables && variablesError(initialVariables) ? 'variables' : 'setup')
  const [error, fail] = useState<EditorIssue>()
  const limit = fresh ? processLimitError(task.processes.length + 1) : undefined
  const changedInput = input.type !== task.input.type || input.value !== task.input.value
  const changedVariables = !same(variables,task.variables)
  const current = {...task,input,variables}
  const links = commandLinks(p, windows)
  const patch = (v: Partial<ProcessSpec>, exitCodes=codes, taskInput=input, taskVariables=variables) => {
    const next = {...p,...v}
    set(next); fail(undefined); setCodes(exitCodes); setInput(taskInput); setVariables(taskVariables); askSave(false)
    const restored = !recovered && !fresh && exitCodes===initial.exitCodes.join(', ') &&
      same([next,taskInput,taskVariables],[initial,task.input,task.variables])
    draft.save(restored ? null : {type:'process',spec:next,taskId:task.id,fresh,codes:exitCodes,
      taskInput:taskInput === task.input ? undefined : taskInput,
      taskVariables:taskVariables === task.variables ? undefined : taskVariables})
  }
  const commit = () => {
    if (limit) return
    if (!/^\s*\d+(\s*,\s*\d+)*\s*$/.test(codes)) {
      select('checks'); fail({message:'Enter allowed exit codes separated by commas.'}); return
    }
    const next = { ...p, name: p.name.trim(), command: p.command.trim(), exitCodes: codes.split(',').map(Number) }
    const sharedError = inputError(input, true)
    if (sharedError) { select('setup'); editInput(true); fail({message:'Task input · ' + sharedError}); return }
    const variableError = variablesError(variables)
    if (variableError) { select('variables'); fail({message:variableError}); return }
    const issue = processIssue(next)
    if (issue) { select(issue.section); editInput(false); fail(issue); return }
    if (!confirmSave) {
      const [missing] = missingVariables(current,variableUses(current,windows,next))
      const needsPath = p.output==='file' && p.file===outputPath && !links.output.length && !links.outputEnv
      if (missing || needsPath) {
        select(missing ? 'variables' : 'setup'); askSave(true)
        fail({message:[missing && missingMessage(missing),
          needsPath && 'No output path in the arguments or environment. Add the path if the program needs it.'].filter(Boolean).join(' ')})
        return
      }
    }
    save(next,input,variables)
  }
  return <Modal title={fresh ? 'Add process' : 'Edit process'} subtitle={(recovered?'Recovered unsaved changes · ':'')+task.name}
    close={draft.close} width={908} className="process-editor"
    navigation={<Tabs value={tab} set={select} items={[['setup','Setup',SquareTerminal],['variables','Variables',Variable],['checks','Checks ('+(task.checks.length+p.checks.length)+')',ListChecks],['env','Environment',Settings2]]}/>}
    footer={<>
      {(changedInput || changedVariables) && <div className="input-change">
        {changedInput && changedVariables ? 'Shared input and variables will change.' : changedInput ? 'Shared task input will change.' : 'Shared task variables will change.'}
        <button className="link" onClick={() => patch({},codes,task.input,task.variables)}>Revert</button>
      </div>}
      <DialogActions title={confirmSave ? 'Save anyway' : fresh ? 'Add process' : 'Save changes'} confirm={commit} close={draft.close}
        disabled={!!limit} error={error?.message || draft.error || (limit && limit + ' Copy your edits before discarding this draft.')}/>
    </>}>
    {draft.prompt}
    <VariableScope task={current} spec={p} paths={paths} windows={windows} step={step}
      setVariables={items=>patch({},codes,input,items)}>
    <div className="modal-body process-setup" hidden={tab !== 'setup'}>
      <div className="process-command form">
        <div className="proc-name">
          <Field title="Process name"><input aria-label="Process name" autoFocus={fresh} placeholder="e.g. Quick Sort" maxLength={120} value={p.name} onChange={e => patch({ name: e.target.value })}/></Field>
          <Field title="Chart color"><Menu label="Chart color" className="button outline color-picker"
            trigger={<><Dot color={p.color}/>{colorNames[colors.indexOf(p.color)] || 'Custom'}<ChevronDown size={14}/></>}
            items={colors.map((color,i) => ({name:colorNames[i],color,active:p.color===color,action:()=>patch({color})}))}/></Field>
        </div>
        <Field title={<div className="args-heading">Executable
          <button type="button" ref={pasteButton} className="link" aria-haspopup="dialog" onClick={()=>setPaste('')}>
            <ClipboardPaste size={14}/>Paste command
          </button>
        </div>} hint={/\s|^["']/.test(p.command.trim())
          ? <>This field takes one path. To separate arguments, choose <button type="button" className="link" aria-haspopup="dialog"
              onClick={()=>setPaste(p.command)}>Review as command</button>.</>
          : 'For scripts, choose the interpreter and add the script as the first argument.'}>
          <ValueField label="Executable" browse="program" placeholder="Program name or path, e.g. python3" value={p.command} set={command => patch({command})}/>
        </Field>
        <Args key={argsKey} value={p.args} set={args => patch({args})}/>
        {paste !== undefined && <PasteCommand initial={paste} existing={p.args.length} close={()=>setPaste(undefined)}
          apply={next=>{
            patch(next)
            // Remount so the new arguments open as rows, or as lines when the list is long.
            setArgsKey(n=>n+1)
            setPaste(undefined)
            pasteButton.current?.focus()
          }}/>}
      </div>
      <ProcessIO task={current} spec={p} patch={patch} links={links} codes={codes} showChecks={() => select('checks')}
        editing={editingInput} edit={editInput}
        setInput={value => patch({},codes,value)}/>
    </div>
    {tab !== 'setup' && <div className="modal-body process-options form" key={tab}>
      {tab === 'variables' ? <TaskVariables addArgument={value=>{
        patch({args:[...p.args,value]})
        select('setup')
      }}/> : tab === 'checks' ? <>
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
          <Rules value={p.checks} issue={error} set={checks => patch({checks})}/>
        </Field>
      </> : <>
        <Field title="Working directory" hint="Overrides the task working directory. Choose Temporary folder for a fresh folder on every execution.">
          <ValueField browse="directory" label="Working directory" placeholder={task.cwd || 'Use task directory'} value={p.cwd} set={cwd => patch({cwd})}/>
        </Field>
        <SwitchRow label="Inherit system environment" info="Overrides below take precedence. Use absolute executable paths if PATH is unavailable." value={p.inheritEnv} set={inheritEnv => patch({inheritEnv})}/>
        <Field title="Environment overrides" hint="Overrides are stored in plain text with the task and its run history. Avoid storing secrets here.">
          <Environment value={p.env} set={env => patch({env})}/>
        </Field>
      </>}
    </div>}
    </VariableScope>
    <ProcessPreview task={current} spec={p} windows={windows} links={links} sample={step} preview={preview} paths={paths}/>
  </Modal>
}
