import { useId, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronLeft, ChevronRight, FileInput, FileOutput, FileText, Pencil, Plus, SquareTerminal, TriangleAlert } from 'lucide-react'
import { type commandLinks, outputPath, previewCommand, shortValue, unavailableVariable, type PreviewStep } from '../shared/command'
import type { BundledPaths, Input, Output, ProcessSpec, Task } from '../shared/model'
import { argumentLimit, maxArguments, textLimit } from '../shared/validate'
import { Button, enteredText, Field, fmt, IconButton, lineMode, Modal, Select, Toggle } from './kit'
import { ValueField } from './Variables'

type Value<T> = { value: T; set: (value: T) => void }
type Stdin = ProcessSpec['stdin']
type Routing = {
  task: Task
  spec: ProcessSpec
  links: ReturnType<typeof commandLinks>
  patch: (changes: Partial<ProcessSpec>) => void
}

function Choices<T extends string>({ label, value, set, choices }: Value<T> & { label: string; choices: Record<T, string> }) {
  return <div role="radiogroup" aria-label={label} className="io-choices">
    {(Object.keys(choices) as T[]).map(key => <label key={key}>
      <input type="radio" name={label} checked={value === key} onChange={() => set(key)}/>
      <span>{choices[key]}</span>
    </label>)}
  </div>
}

export function LineEndings({ label, value, set }: Value<string> & { label: string }) {
  const mode=useMemo(()=>value.includes('\n') || value.includes('\r') ? lineMode(value) : undefined,[value])
  if (!mode) return null
  return <div className="line-endings hint"><span>Line endings</span>
    <select aria-label={label} value={mode} onChange={event =>
      set(value.replace(/\r\n?|\n/g,event.target.value === 'crlf' ? '\r\n' : '\n'))}>
      {mode === 'mixed' && <option value="mixed" disabled>Mixed</option>}
      <option value="lf">LF</option><option value="crlf">CRLF</option>
    </select>
  </div>
}

// Keep text and file drafts separate while exploring the choices. Only the
// active source belongs in the saved task or process.
function useInputChoice(input: Stdin) {
  const previous = useRef({ text: '', file: '' })
  return (type: Input['type']): Input => {
    if (input.type === 'text' || input.type === 'file') previous.current[input.type] = input.value
    return { type, value: type === 'none' ? '' : previous.current[type] }
  }
}
function InputValue({ value, set, shared }: Value<Input> & {shared?:boolean}) {
  if (value.type === 'file') return <ValueField label="Input file" source={shared?'taskPath':'command'} browse="file" placeholder="Choose a file or enter its path"
    value={value.value} set={path => set({ type:'file', value:path })}/>
  if (value.type !== 'text') return null
  return <TextInput value={value.value} set={text=>set({type:'text',value:text})}/>
}

function TextInput({value,set}:Value<string>) {
  const {bytes,text,final,defaultEnding,literal}=useMemo(()=>({
    bytes:new TextEncoder().encode(value).length,
    text:value.includes('\r') ? value.replace(/\r\n?/g,'\n') : value,
    final:value.endsWith('\r\n') ? '\r\n' : value.endsWith('\n') ? '\n' : value.endsWith('\r') ? '\r' : undefined,
    defaultEnding:lineMode(value)==='crlf' ? '\r\n' : '\n',
    literal:value.includes('{{')
  }),[value])
  // Removing the only CRLF would otherwise lose the choice when adding it back.
  const removed=useRef<{text:string;ending:string}>(undefined)
  const ending=removed.current?.text===value ? removed.current.ending : defaultEnding
  const full=!final && value.length+ending.length>textLimit
  const edit=(next:string)=>{removed.current=undefined;set(next)}
  return <>
    <textarea aria-label="Input text" className="mono" rows={3} value={text} spellCheck={false}
      placeholder="Type or paste text. Newlines count."
      onChange={e => edit(enteredText(value,e.target.value))}/>
    <div className="input-format hint">
      <span>{fmt(bytes,0)} {bytes===1 ? 'byte' : 'bytes'} UTF-8</span>
      <button className="link" type="button" disabled={full} title={full ? 'The input is at its character limit.' : undefined} onClick={()=>{
        if (!final) { edit(value+ending); return }
        const next=value.slice(0,-final.length)
        removed.current={text:next,ending:final}
        set(next)
      }}>{final ? 'Remove final newline' : 'Add final newline'}</button>
      <LineEndings label="Input line endings" value={value} set={edit}/>
    </div>
    {literal && <p className="hint">Standard input sends this text literally, including braces.</p>}
  </>
}

export function SharedInput({ value, set }: Value<Input>) {
  const choice = useInputChoice(value)
  return <>
    <Choices label="Shared input" value={value.type} set={type => set(choice(type))}
      choices={{none:'None', text:'Text', file:'File'}}/>
    <InputValue shared value={value} set={set}/>
  </>
}

function locations(list: number[], environment: boolean) {
  const positions = list.length ? (list.length > 1 ? 'arguments ' : 'argument ') + list.join(', ') : ''
  return [positions, environment && 'the environment'].filter(Boolean).join(' and ')
}
type InputEdit = { setInput:(input:Input)=>void; editing:boolean; edit:(editing:boolean)=>void }
type InputRoute = Pick<ProcessSpec,'args'|'stdin'>

function InputPanel({ task, spec, patch, links, editing, edit, setInput }: Routing & InputEdit) {
  const { stdin, args } = spec
  const choice = useInputChoice(stdin)
  const [moved,remember]=useState<{before:InputRoute;after:InputRoute}>()
  const { input } = task
  if (editing) return <section>
    <h3><Pencil size={16}/>Task input <button className="link" onClick={() => edit(false)}>Done</button></h3>
    <SharedInput value={input} set={setInput}/>
    <p className="hint">Saving this process updates the input for every process that uses it.</p>
  </section>
  const pass = (value: string) => {
    const after={stdin:choice('none'),args:[...args,value]}
    if (stdin.type==='file') remember({before:{stdin,args},after})
    patch(after)
  }
  const full = args.length>=maxArguments
  const shared = stdin.type === 'task'
  const connected = locations(links.input,links.inputEnv)
  const index = links.input[0] - 1
  const movable = links.input.length === 1 && ['{{input}}','{{inputFile}}'].includes(args[index])
  return <section aria-label="Input">
    <h3><FileInput size={17}/>Standard input <span>stdin</span></h3>
    <Choices label="Standard input" value={stdin.type} choices={{task:'Task input', text:'Text', file:'File', none:'Off'}}
      set={type => {
        const local = choice(type === 'task' ? 'none' : type)
        patch({stdin:type === 'task' ? {type,value:''} : local})
      }}/>
    {(shared || connected) && (
      <div className="task-input">
        {input.type === 'none' ? <span className="hint">No shared input yet.</span> :
          <><FileText size={15}/><code className="ellipsis" title={input.value.slice(0,512)} dir={input.type === 'file' ? 'rtl' : undefined}>
            {input.type === 'text' ? JSON.stringify(input.value.slice(0,120)) : <bdi dir="ltr">{input.value}</bdi>}
          </code></>}
        <button className="link" onClick={() => edit(true)}>{input.type === 'none' ? 'Set task input' : 'Edit task input'}</button>
      </div>)}
    {shared ? <>
      {input.type !== 'none' && !connected && <>
        <p className="hint">{input.type === 'file' ? 'Sends the file’s contents to the program.' : 'Sends the shared text exactly as entered.'}</p>
        <div className="route-actions">
          <button className="link" disabled={full} onClick={() => pass(input.type === 'file' ? '{{inputFile}}' : '{{input}}')}>
            {input.type === 'text' ? 'Pass text as argument' : 'Pass path as argument'}
          </button>
          {input.type === 'text' && <button className="link" disabled={full} onClick={() => pass('{{inputFile}}')}>Pass as file path</button>}
        </div>
      </>}
    </> : <>
      <InputValue value={stdin} set={value => patch({stdin:value})}/>
      {stdin.type === 'none' && !connected && <p className="hint">Nothing goes to stdin, even if the task input changes.</p>}
      {stdin.type === 'text' && <p className="hint">Only this process receives this text.</p>}
      {stdin.type === 'file' && <>
        <p className="hint">Sends the contents of this file to stdin.</p>
        {stdin.value.trim() && <button className="link" disabled={(full || stdin.value.length>argumentLimit) && !args.includes(stdin.value)} onClick={() => args.includes(stdin.value)
          ? patch({stdin:choice('none')}) : pass(stdin.value)}>
          {args.includes(stdin.value) ? 'Use existing argument only' : 'Move path to arguments'}</button>}
      </>}
    </>}
    {connected && <div className="route-note">
      <span>Task input {shared && input.type !== 'none' ? 'goes to stdin and ' : 'in '}{connected}.</span>
      {shared && <button className="link" onClick={() => patch({stdin:choice('none')})}>{links.inputEnv ? 'Turn off stdin' : 'Use arguments only'}</button>}
      {movable && stdin.type === 'none' && <button className="link" onClick={() =>
        patch({stdin:{type:'task',value:''},args:args.filter((_,i)=>i!==index)})}>Move to stdin</button>}
    </div>}
    {moved?.after.args===args && moved.after.stdin===stdin &&
      <button type="button" className="link" onClick={()=>{patch(moved.before);remember(undefined)}}>Undo input path move</button>}
  </section>
}

const resultNames: Record<Output,string> = {stdout:'Standard output',file:'Output file',stderr:'Standard error',exit:'Exit code'}

function ResultPanel({ task, spec, patch, links, codes, showChecks }: Routing & { codes:string; showChecks:()=>void }) {
  const { args, output, file, allowUnchanged } = spec
  const [temporary, setTemporary] = useState(file === outputPath)
  const [added,remember]=useState<{before:string[];after:string[]}>()
  const customPath = useRef(temporary ? '' : file)
  const connected = locations(links.output,links.outputEnv)
  const append=(...values:string[])=>{
    const after=[...args,...values]
    remember({before:args,after})
    patch({args:after})
  }
  return <section aria-label="Result">
    <h3><FileOutput size={17}/>Process result</h3>
    <Choices label="Process result" value={output} set={output => patch({output})}
      choices={{stdout:'Stdout',stderr:'Stderr',file:'File',exit:'Exit code'}}/>
    {output === 'file' ? <>
      <Select label="Output file location" value={temporary ? 'temporary' : 'custom'}
        options={{temporary:'New file each execution',custom:'Specific file path'}}
        set={location => {
          if (!temporary) customPath.current = file
          setTemporary(location === 'temporary')
          patch({file:location === 'temporary' ? outputPath : customPath.current})
        }}/>
      {temporary ? connected ?
        <div className="path-connected"><Check size={15}/>Path in {connected}</div> :
        <>
          <p className="hint">Give the program a path to write to. You can edit the flag in Arguments.</p>
          <div className="route-actions">
            {args.at(-1) !== '-o' && <Button icon={Plus} size="sm" disabled={args.length+2>maxArguments} onClick={() => append('-o',outputPath)}>Add -o and path</Button>}
            <Button size="sm" disabled={args.length>=maxArguments} onClick={() => append(outputPath)}>Add path only</Button>
          </div>
        </> :
        <>
          <ValueField label="Output file path" browse="file" value={file} set={file => patch({file})} placeholder="e.g. results/data.json"/>
          <p className="hint">Read the file the program writes here. Relative paths start in the process working directory.</p>
        </>}
      {(!temporary || allowUnchanged) && <div className="row file-policy">
        <span>Accept unchanged files</span><Toggle label="Accept unchanged files" value={allowUnchanged}
          onChange={allowUnchanged => patch({allowUnchanged})}/>
      </div>}
    </> : output === 'exit' ?
      <p className="hint">Use the numeric exit code as the result. <button className="link" onClick={showChecks}>Allowed codes · {codes || 'Edit'}</button></p> :
      <p className="hint">{output === 'stdout'
        ? 'Use the program’s normal output for checks and metrics.'
        : 'Use the program’s error stream for checks and metrics.'}</p>}
    {connected && !(output === 'file' && links.usesOutput) && <div className="route-note">
      <span>The command still passes a temporary output path in {connected}.</span>
      {output !== 'file' && file === outputPath && <button className="link" onClick={() => patch({output:'file'})}>Use that file as the result</button>}
    </div>}
    {added?.after===args && <button type="button" className="link"
      onClick={()=>{patch({args:added.before});remember(undefined)}}>Undo output arguments</button>}
    <details className="output-policy"><summary>What gets saved?</summary>
      <p className="hint">Benchline captures stdout, stderr and the exit code regardless of your result choice.
        {' '}{task.options.keep === 'none' ? 'Full copies are off.' : task.options.keep === 'errors'
          ? 'Only failed executions keep full copies.' : 'Every execution keeps full copies.'}
        {' '}Change this in Configure → Retain full output.</p>
    </details>
  </section>
}

export function ProcessIO({ codes, showChecks, setInput, editing, edit, ...props }: Routing & InputEdit & {
  codes:string; showChecks:()=>void
}) {
  return <div className="process-io">
    <InputPanel {...props} editing={editing} edit={edit} setInput={setInput}/>
    <ResultPanel {...props} codes={codes} showChecks={showChecks}/>
  </div>
}

function inputSummary(task:Task, spec:ProcessSpec, links:Routing['links']) {
  const shared = spec.stdin.type === 'task'
  const input = shared ? task.input : spec.stdin
  const routes = []
  if (input.type !== 'none') routes.push('Stdin')
  if (links.input.length) routes.push(links.input.length > 1 ? 'Arguments' : 'Argument')
  if (links.inputEnv) routes.push('Environment')
  const route = links.input.length || links.inputEnv ? routes.join(' + ') : 'Standard input'
  let source = 'None'
  if (input.type !== 'none') source = (shared ? 'Task ' : 'Custom ') + input.type
  else if (links.asFile || links.asValue) {
    if (task.input.type === 'none') source = 'Empty input'
    else if (task.input.type === 'file') source = 'Task file path'
    else if (links.asFile) source = links.asValue ? 'Task text + file' : 'Task text as file'
    else source = 'Task text'
  }
  return { route, source }
}

function PreviewPicker({task,step,preview,close}:{
  task:Task; step:PreviewStep; preview:(step:PreviewStep)=>void; close:()=>void
}) {
  const id = useId()
  const [warmup,setWarmup] = useState(step.warmup)
  const [value,setValue] = useState(String(step.iteration))
  const {iterations,warmups} = task.options
  const limit = warmup ? warmups : iterations
  const iteration = Number(value)
  const valid = Number.isInteger(iteration) && iteration>=1 && iteration<=limit
  return <Modal title="Choose preview iteration" width={400} close={close}
    footer={<><span className="grow"/><Button look="quiet" onClick={close}>Cancel</Button>
      <Button look="primary" type="submit" form={id} disabled={!valid}>Show preview</Button></>}>
    <form className="modal-body form" id={id} onSubmit={event=>{
      event.preventDefault()
      if (valid) { preview({iteration,warmup}); close() }
    }}>
      {warmups>0 && <Choices label="Preview phase" value={warmup?'warmup':'measure'} choices={{measure:'Iteration',warmup:'Warmup'}}
        set={phase=>{
          setWarmup(phase==='warmup')
          if (iteration>(phase==='warmup' ? warmups : iterations)) setValue('1')
        }}/>}
      <Field title={(warmup?'Warmup':'Iteration')+' number (1–'+limit+')'} hint="Previewing never runs the command.">
        <input type="number" min={1} max={limit} autoFocus aria-label="Preview number" value={value} aria-invalid={!valid}
          onFocus={event=>event.target.select()} onChange={event=>setValue(event.target.value)}/>
      </Field>
    </form>
  </Modal>
}

export function ProcessPreview({ task, spec, windows, links, sample:step, preview, paths }: Omit<Routing,'patch'> & {
  windows:boolean; sample:PreviewStep; preview?:(step:PreviewStep)=>void; paths?:BundledPaths
}) {
  const [showPaths, reveal] = useState(false)
  const [choosing, choose] = useState(false)
  const {route,source} = inputSummary(task,spec,links)
  const phase = step.warmup ? 'Warmup' : 'Iteration'
  const limit = step.warmup ? task.options.warmups : task.options.iterations
  const display = preview ? {...spec,command:spec.command.trim(),name:spec.name.trim()} : spec
  const {command, words, unknown, resultPath, hasBundledPath} = previewCommand(display,task,windows,{step,paths:showPaths ? paths : undefined})
  const result = spec.output !== 'file' ? resultNames[spec.output] :
    spec.file === outputPath ? 'New file' : resultPath || 'Choose a path'
  return <div className="process-preview" aria-label="Execution preview" role="group">
    <div><span>{route}</span><strong>{source}</strong></div>
    <ArrowRight size={16}/>
    <div>
      <div className="preview-title">
        <span><SquareTerminal size={14}/>Command preview</span>
        {paths && hasBundledPath && <button type="button" className="link" aria-pressed={showPaths} onClick={()=>reveal(!showPaths)}>
          {showPaths?'Hide paths':'Show paths'}</button>}
        <span className="grow"/>
        {preview && limit>1 && <IconButton label={'Preview previous '+phase.toLowerCase()} size={14} icon={ChevronLeft}
          disabled={step.iteration===1} onClick={()=>preview({...step,iteration:step.iteration-1})}/>}
        {preview && (task.options.iterations>1 || task.options.warmups>0)
          ? <button type="button" className="link preview-jump" aria-haspopup="dialog" aria-label="Choose preview iteration"
              aria-description={phase+' '+step.iteration+' of '+limit}
              title="Choose preview iteration" onClick={()=>choose(true)}>{phase} {step.iteration} of {limit}</button>
          : <span>{phase} {step.iteration}{preview && ' of '+limit}</span>}
        {preview && limit>1 && <IconButton label={'Preview next '+phase.toLowerCase()} size={14} icon={ChevronRight}
          disabled={step.iteration>=limit} onClick={()=>preview({...step,iteration:step.iteration+1})}/>}
        {preview && choosing && <PreviewPicker task={task} step={step} preview={preview} close={()=>choose(false)}/>}
      </div>
      {spec.command.trim() ? <code title={command} aria-live="polite">{words.map(({text,symbolic},i)=>
        [i?' ':'',<span className={symbolic?'path-label':''} key={i}>{text}</span>])}</code> : <strong className="muted">Choose an executable</strong>}
      {unknown && <small className="red"><TriangleAlert size={13}/>{unavailableVariable(unknown,'command')
        ? '“'+unknown+'” is only available in a custom validator.'
        : 'Unknown variable “'+shortValue(unknown)+'”'+(preview ? ' · Select it to define or replace it.' : '')}</small>}
    </div>
    <ArrowRight size={16}/>
    <div><span>Result</span><strong className="ellipsis" title={result} dir="rtl"><bdi dir="ltr">{result}</bdi></strong></div>
  </div>
}
