import { useId, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { numberRange } from '../shared/numberRange'
import { Button, Field, label, Modal } from './kit'

type Props = {
  name:string
  existing:number
  coverage:(count:number)=>string | undefined
  apply:(values:string)=>void
  close:()=>void
}

// The typed range stays in this dialog. Only the generated lines reach the task, as ordinary values.
export function NumberRange({name,existing,coverage,apply,close}:Props) {
  const id = useId()
  const [start,setStart] = useState('')
  const [end,setEnd] = useState('')
  const [multiply,setMultiply] = useState(false)
  const [step,setStep] = useState('1')
  const [factor,setFactor] = useState('2')
  const by = multiply ? factor : step
  const unfinished = [start,end,by].some(text=>!text.trim())
  const result = numberRange({start,end,by,multiply})
  const values = 'values' in result ? result.values : undefined
  const shown = values && values.length > 8 ? [...values.slice(0,6),'…',values.at(-1)!] : values
  const partial = values && coverage(values.length)
  const fields:[string,string,(text:string)=>void,string][] = [
    ['Start',start,setStart,multiply ? '1024' : '10'],
    ['End',end,setEnd,multiply ? '65536' : '100'],
    multiply ? ['Factor',factor,setFactor,'2'] : ['Step',step,setStep,'10']
  ]
  return <Modal title="Generate range" subtitle={name} width={480} close={close}
    footer={<>
      <span className="hint grow">{existing > 0 && 'Replaces '+label(existing,'current value')+'.'}</span>
      <Button look="quiet" onClick={close}>Cancel</Button>
      <Button look="primary" type="submit" form={id} disabled={!values}>{existing ? 'Replace values' : 'Use values'}</Button>
    </>}>
    <form id={id} className="modal-body form" onSubmit={e=>{
      e.preventDefault()
      // React bubbles this through the portal to the form of a new variable.
      e.stopPropagation()
      if (values) apply(values.join('\n'))
    }}>
      <div role="radiogroup" aria-label="Range type" className="io-choices">
        {[false,true].map(value=><label key={String(value)}>
          <input type="radio" name={id+'type'} checked={multiply===value} onChange={()=>setMultiply(value)}/>
          <span>{value ? 'Double or multiply' : 'Add a step'}</span>
        </label>)}
      </div>
      <div className="row">
        {fields.map(([title,value,set,placeholder],i)=><Field title={title} className="grow" key={title}>
          <input className="mono" inputMode="decimal" autoComplete="off" spellCheck={false} autoFocus={!i} aria-label={title}
            placeholder={placeholder} value={value} onChange={e=>set(e.target.value)}/>
        </Field>)}
      </div>
      <div className="field">
        <div className="field-title">Preview <span className="muted" aria-live="polite">{values && '· '+label(values.length,'value')}</span></div>
        <div className="range-preview">
          {shown ? <code>{shown.join(', ')}</code>
            : unfinished ? <span className="muted">Fill in all three numbers to see the values.</span>
            : 'error' in result && <span className="form-error" role="alert"><CircleAlert size={16}/>{result.error}</span>}
        </div>
        <p className="hint">{partial || 'Includes the end when a step lands on it. You can edit the lines afterwards.'}</p>
      </div>
    </form>
  </Modal>
}
