import { Fragment, useState } from 'react'
import { CircleAlert, SquareTerminal } from 'lucide-react'
import { parseCommandLine } from '../shared/pasteCommand'
import { placeArguments, type CommandParts } from '../shared/processReuse'
import { DialogActions, Field, label, Modal } from './kit'
import { ArgumentDestination, type Destination } from './CopyCommand'

type Props = {
  initial:string
  existing:CommandParts
  apply:(command:Partial<CommandParts>)=>void
  close:()=>void
}

// A row per argument stalls long lists. Pasted values never contain line breaks, so lines show them exactly.
export const linesAfter = 64

export function PasteCommand({initial,existing,apply,close}:Props) {
  const [line,setLine] = useState(initial)
  const [where,place] = useState<Destination>({mode:'replace',before:'1'})
  const result = parseCommandLine(line)
  const valid = !('error' in result)
  const long = valid && result.args.length > linesAfter
  const replace = where.mode==='replace'
  const count = existing.args.length
  const addition = valid && !replace ? placeArguments(existing.args,result.args,where.mode,Number(where.before)) : undefined
  const title = replace ? (count ? 'Replace command' : 'Use command') :
    where.mode==='append' ? 'Append arguments' : 'Insert arguments'
  return <Modal className="paste-command" title={initial ? 'Review command' : 'Paste command'} width={580} close={close}
    footer={<>
      {replace && count>0 && <span>Replaces the executable and {label(count,'argument')}.</span>}
      {addition?.args && <span>Keeps your executable and existing arguments.</span>}
      <DialogActions title={title} error={addition?.error} disabled={!valid || !replace && !addition?.args}
        confirm={()=>{
          if (valid && replace) apply(result)
          else if (addition?.args) apply({args:addition.args})
        }} close={close}/>
    </>}>
    <div className="modal-body form">
      <Field title="Command line" hint={<>Quote paths and values with spaces. Use <code>""</code> for an empty argument.</>}>
        <textarea aria-label="Command line" aria-invalid={!!line && !valid} className="mono" rows={3} spellCheck={false} autoFocus
          placeholder='python3 "my script.py" --size 100' value={line} onChange={e=>setLine(e.target.value)}/>
      </Field>
      {(count>0 || existing.command) && <ArgumentDestination paste current={existing.args} value={where} set={place}/>}
      <div className="field">
        <div className="field-title">Setup preview <span aria-live="polite">{valid && '· '+label(result.args.length,'argument')}</span></div>
        <div className="paste-review">
          {!line ? <p><SquareTerminal size={20}/>Paste or type one command to see its fields.</p>
            : !valid ? <p className="red" role="alert"><CircleAlert size={18}/>{result.error}</p>
            : <dl>
              {(long ? [result.command] : [result.command,...result.args]).map((value,i)=><Fragment key={i}>
                <dt>{i ? 'Argument '+i : replace ? 'Executable' : 'Skipped executable'}</dt>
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
