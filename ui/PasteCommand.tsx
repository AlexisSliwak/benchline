import { Fragment, useState } from 'react'
import { CircleAlert, SquareTerminal } from 'lucide-react'
import { parseCommandLine } from '../shared/pasteCommand'
import type { ProcessSpec } from '../shared/model'
import { DialogActions, Field, label, Modal } from './kit'

type Props = {
  initial:string
  existing:number
  apply:(command:Pick<ProcessSpec,'command'|'args'>)=>void
  close:()=>void
}

export function PasteCommand({initial,existing,apply,close}:Props) {
  const [line,setLine] = useState(initial)
  const result = parseCommandLine(line)
  const valid = !('error' in result)
  return <Modal className="paste-command" title={initial ? 'Review command' : 'Paste command'} width={580} close={close}
    footer={<>
      {existing > 0 && <span>Replaces the executable and {label(existing,'argument')}.</span>}
      <DialogActions title={existing ? 'Replace command' : 'Use command'} disabled={!valid}
        confirm={()=>{ if (valid) apply(result) }} close={close}/>
    </>}>
    <div className="modal-body form">
      <Field title="Command line" hint={<>Quote paths and values with spaces. Use <code>""</code> for an empty argument.</>}>
        <textarea aria-label="Command line" aria-invalid={!!line && !valid} className="mono" rows={3} spellCheck={false} autoFocus
          placeholder='python3 "my script.py" --size 100' value={line} onChange={e=>setLine(e.target.value)}/>
      </Field>
      <div className="field">
        <div className="field-title">Setup preview <span aria-live="polite">{valid && '· '+label(result.args.length,'argument')}</span></div>
        <div className="paste-review">
          {!line ? <p><SquareTerminal size={20}/>Paste or type one command to see its fields.</p>
            : !valid ? <p className="red" role="alert"><CircleAlert size={18}/>{result.error}</p>
            : <dl>
              <dt>Executable</dt><dd><code>{result.command}</code></dd>
              {result.args.map((arg,i)=><Fragment key={i}>
                <dt>Argument {i+1}</dt><dd>{arg === '' ? <em>Empty string</em> : <code>{arg}</code>}</dd>
              </Fragment>)}
            </dl>}
        </div>
        <p className="hint">Benchline expands variables like <code>{'{{iteration}}'}</code> without a shell. <code>$HOME</code> stays literal.</p>
      </div>
    </div>
  </Modal>
}
