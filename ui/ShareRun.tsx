import { useMemo, useRef, useState } from 'react'
import { CircleCheck, Copy, CopyX } from 'lucide-react'
import type { Run } from '../shared/model'
import { displayShortcut } from '../shared/preferences'
import { runMarkdown } from '../shared/runMarkdown'
import { SwitchRow } from './Editors'
import { api, Button, dateTime, Modal } from './kit'
import './share-run.css'

export function ShareRun({ run, error, close }: { run?: Run; error?: string; close: () => void }) {
  const [names, setNames] = useState(false)
  const [outcome, setOutcome] = useState<{ text: string; copied: boolean }>()
  const preview = useRef<HTMLTextAreaElement>(null)
  const text = useMemo(() => run ? runMarkdown(run,names) : '', [run,names])
  // Changing the text makes an earlier copy out of date.
  const result = outcome?.text === text ? outcome : undefined

  async function copy() {
    let copied = true
    try { await api.copyText(text) } catch { copied = false }
    setOutcome({ text, copied })
    const box = preview.current
    if (copied || box?.value !== text) return
    box.focus()
    box.select()
  }
  return <Modal title="Share Markdown summary" className="share-run" width={900} close={close}
    subtitle={run && run.name + ' · ' + (run.example ? 'Example run' : dateTime(run.startedAt, true))}
    footer={<><span role="status" className="grow">{result && (result.copied ? <><CircleCheck size={16} className="good"/>Copied</> :
        <><CopyX size={16}/><span>Benchline can’t reach the clipboard. The text is selected. Press <kbd>{displayShortcut('Mod+C',navigator.platform.startsWith('Mac'))}</kbd> to copy it.</span></>)}</span>
      <Button look="quiet" onClick={close}>Done</Button>
      <Button look="primary" icon={Copy} disabled={!run} onClick={copy}>Copy Markdown</Button></>}>
    {!run ? <div className="modal-body" role={error ? 'alert' : 'status'}>{error || 'Opening report…'}</div> :
    <div className="modal-body">
      <p className="note">The summary includes timing and failure counts. It leaves out commands, arguments, inputs, paths, machine details, run labels, error messages and output.</p>
      <SwitchRow label="Include process names" value={names} set={setNames}
        info="Names can reveal private work. When off, rows are numbered in the order they were saved."/>
      <textarea ref={preview} readOnly className="mono" aria-label="Markdown summary" value={text}
        onCopy={({ currentTarget: box }) => {
          if (box.selectionEnd - box.selectionStart === text.length) setOutcome({ text, copied: true })
        }}/>
    </div>}
  </Modal>
}
