import { Fragment, useState } from 'react'
import { CircleAlert, SquareTerminal } from 'lucide-react'
import { parseArgumentLine, parseCommandLine } from '../shared/pasteCommand'
import { placeArguments, type CommandParts } from '../shared/processReuse'
import { DialogActions, Field, label, Modal } from './kit'
import { ArgumentDestination, type Destination } from './CopyCommand'

type Props = {
  initial:string
  existing:CommandParts
  apply:(command:Partial<CommandParts>)=>void
  close:()=>void
} | {
  args:string[]
  apply:(args:string[],start:number)=>void
  close:()=>void
}

// A row per argument stalls long lists. Pasted values never contain line breaks, so lines show them exactly.
export const linesAfter = 64

export function PasteCommand(props:Props) {
  const {close}=props
  const only='args' in props
  const initial=only ? '' : props.initial
  const args=only ? props.args : props.existing.args
  const [line,setLine] = useState(initial)
  const [where,place] = useState<Destination>({mode:only ? 'append' : 'replace',before:'1'})
  const result:{args:string[];command?:string} | {error:string} = only ? parseArgumentLine(line) : parseCommandLine(line)
  const valid = !('error' in result)
  const long = valid && result.args.length > linesAfter
  const replace = where.mode==='replace'
  const count = args.length
  const addition = valid && (only || !replace) ? placeArguments(args,result.args,where.mode,Number(where.before)) : undefined
  const title = replace ? (only ? 'Replace arguments' : count ? 'Replace command' : 'Use command') :
    where.mode==='append' ? 'Append arguments' : 'Insert arguments'
  const name=only ? 'Arguments to paste' : 'Command line'
  return <Modal className="paste-command" title={only ? 'Paste arguments' : initial ? 'Review command' : 'Paste command'} width={580} close={close}
    footer={<>
      {replace && count>0 && <span>Replaces {only ? '' : 'the executable and '}{label(count,'argument')}.</span>}
      {!replace && addition?.args && <span>{only ? 'Keeps your executable.' : 'Keeps your executable and existing arguments.'}</span>}
      <DialogActions title={title} error={addition?.error} disabled={!valid || !!addition?.error}
        confirm={()=>{
          if (!valid) return
          if (only && addition?.args) props.apply(addition.args,replace ? 0 : where.mode==='append' ? count : Number(where.before)-1)
          else if (!only && replace && result.command!==undefined) props.apply(result)
          else if (!only && addition?.args) props.apply({args:addition.args})
        }} close={close}/>
    </>}>
    <div className="modal-body form">
      <Field title={name} hint={<>{only && 'Leave out the executable. '}Quote paths and values with spaces. Use <code>""</code> for an empty argument.</>}>
        <textarea aria-label={name} aria-invalid={!!line && !valid} className="mono" rows={3} spellCheck={false} autoFocus
          placeholder={only ? '--size 100 "my file.txt"' : 'python3 "my script.py" --size 100'} value={line} onChange={e=>setLine(e.target.value)}/>
      </Field>
      {(count>0 || !only && props.existing.command) && <ArgumentDestination paste={only ? 'arguments' : 'command'} current={args} value={where} set={place}/>}
      <div className="field">
        <div className="field-title">Setup preview <span aria-live="polite">{valid && '· '+label(result.args.length,'argument')}</span></div>
        <div className="paste-review">
          {!line ? <p><SquareTerminal size={20}/>{only ? 'Paste arguments on one line to review them.' : 'Paste or type one command to see its fields.'}</p>
            : !valid ? <p className="red" role="alert"><CircleAlert size={18}/>{result.error}</p>
            : <dl>
              {result.command!==undefined && <><dt>{replace ? 'Executable' : 'Skipped executable'}</dt><dd><code>{result.command}</code></dd></>}
              {!long && result.args.map((value,i)=><Fragment key={i}>
                <dt>Argument {i+1}</dt>
                <dd>{value ? <code>{value}</code> : <em>Empty string</em>}</dd>
              </Fragment>)}
              {long && <><dt>Arguments</dt><dd>
                <textarea readOnly className="mono" rows={6} spellCheck={false} aria-label="Pasted arguments, one per line"
                  value={result.args.join('\n')}/>
                <em>One per line. Empty lines are empty arguments.</em>
              </dd></>}
            </dl>}
        </div>
        <p className="hint">Benchline expands variables like <code>{'{{iteration}}'}</code> without a shell. <code>$HOME</code> stays literal.</p>
      </div>
    </div>
  </Modal>
}
