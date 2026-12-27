import { useId, useMemo, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { appendRange, numberRange, rangeEndsAt } from '../shared/numberRange'
import { Button, Field, label, Modal, Toggle } from './kit'

type Props = {
  name:string
  existing?:number
  current:string
  coverage:(count:number)=>string | undefined
  apply:(values:string)=>void
  close:()=>void
}

// The typed range stays in this dialog. Only the generated lines reach the task, as ordinary values.
export function NumberRange({name,existing,current,coverage,apply,close}:Props) {
  const id = useId()
  const [start,setStart] = useState('')
  const [end,setEnd] = useState('')
  const [multiply,setMultiply] = useState(false)
  const [step,setStep] = useState('1')
  const [factor,setFactor] = useState('2')
  const [append,setAppend] = useState(false)
  const by = multiply ? factor : step
  const unfinished = [start,end,by].some(text=>!text.trim())
  const result = useMemo(()=>numberRange({start,end,by,multiply}),[start,end,by,multiply])
  const values = 'values' in result ? result.values : undefined
  const shown = values && values.length > 8 ? [...values.slice(0,6),'…',values.at(-1)!] : values
  const combined = values && append ? appendRange(current,values) : undefined
  const overlaps = useMemo(()=>{
    if (!append || !values || combined?.error) return 0
    const existing = new Set(current.split(/\r?\n/))
    return values.reduce((n,value)=>n+Number(existing.has(value)),0)
  },[append,values,current,combined?.error])
  const count = combined?.count ?? values?.length
  const partial = count && !combined?.error && coverage(count)
  const output = append ? combined?.value : values?.join('\n')
  const fields:[string,string,(text:string)=>void,string][] = [
    ['Start',start,setStart,multiply ? '1024' : '10'],
    ['End',end,setEnd,multiply ? '65536' : '100'],
    multiply ? ['Factor',factor,setFactor,'2'] : ['Step',step,setStep,'10']
  ]
  return <Modal title="Generate range" subtitle={name} width={480} close={close}
    footer={<>
      <span className="hint grow">{append ? combined?.count && label(combined.count,'value')+' in total.'
        : current && (existing ? 'Replaces '+label(existing,'current value')+'.' : 'Replaces the current list.')}</span>
      <Button look="quiet" onClick={close}>Cancel</Button>
      <Button look="primary" type="submit" form={id} disabled={!output}>{append ? 'Append values' : current ? 'Replace values' : 'Use values'}</Button>
    </>}>
    <form id={id} className="modal-body form" onSubmit={e=>{
      e.preventDefault()
      // React bubbles this through the portal to the form of a new variable.
      e.stopPropagation()
      if (output) apply(output)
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
        {current && <label className="row field-title">
          <Toggle label="Append to current list" value={append} onChange={setAppend}/>Append to current list
        </label>}
        {combined?.value && (overlaps>0 || current.endsWith('\n')) && <p className="hint">
          {overlaps>0 && <>{label(overlaps,'generated value')} already in the list. Repeats stay in the cycle. </>}
          {current.endsWith('\n') && 'The last empty line is kept.'}
        </p>}
        {combined?.error ? <div className="form-error" role="alert"><CircleAlert size={16}/>{combined.error}</div>
          : <p className="hint">{values && !rangeEndsAt(values,end) && 'The last step falls short of the end. '}
            {partial || (values ? 'You can edit the lines afterwards.' : 'Includes the end when a step lands on it.')}</p>}
      </div>
    </form>
  </Modal>
}
