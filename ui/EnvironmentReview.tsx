import { useState } from 'react'
import { ChevronDown, Eye, EyeOff } from 'lucide-react'
import { environmentChanges, parseEnvironment } from '../shared/environment'
import type { Pair, ProcessSpec } from '../shared/model'
import { processLabels } from '../shared/processLabels'
import { quotedValue } from '../shared/processReuse'
import { maxVariables } from '../shared/validate'
import { Button, DialogActions, Field, Modal } from './kit'
import './environment.css'

type Change = NonNullable<ReturnType<typeof environmentChanges>['rows']>[number]
type Props = {current:Pair[]; others:ProcessSpec[]; windows:boolean; apply:(next:Pair[])=>void; close:()=>void}

export function EnvironmentReview({current,others,windows,apply,close}:Props) {
  const [source,choose]=useState('')
  const [text,edit]=useState('')
  const [error,fail]=useState('')
  const [rows,review]=useState<Change[]>()
  const [keys,select]=useState(new Set<string>())
  const [show,reveal]=useState(false)
  const candidates=others.filter(p=>p.env.length)
  const names=processLabels(candidates.map(p=>p.name),(name,i)=>name+' · Row '+i)
  const changes=rows?.filter(row=>keys.has(row.pair.key)) ?? []
  const additions=changes.filter(row=>row.index===undefined).length
  const replacements=changes.length-additions
  const remaining=maxVariables-current.length
  function preview() {
    const original=candidates.find(p=>p.id===source)
    const parsed=original ? {rows:original.env} : parseEnvironment(text)
    if (!parsed.rows) { fail(parsed.error); return }
    const result=environmentChanges(current,parsed.rows,windows)
    if (!result.rows) { fail(result.error); return }
    fail('')
    review(result.rows)
    select(new Set(result.rows.filter(row=>row.index===undefined).map(row=>row.pair.key)))
  }
  function confirm() {
    const next=current.slice()
    for (const {pair,index} of changes) {
      if (index===undefined) next.push({...pair})
      else next[index]={...pair}
    }
    apply(next)
  }
  return <Modal title={rows ? 'Review environment overrides' : 'Add environment overrides'} width={640} close={close}
    className="environment-review" subtitle="Values are saved in plain text in tasks and reports. Leave out secrets."
    footer={<>
      {rows && <Button look="quiet" onClick={()=>{review(undefined);reveal(false)}}>Back</Button>}
      <DialogActions title={rows ? 'Apply changes' : 'Review overrides'} confirm={rows ? confirm : preview} close={close}
        error={error || (additions>remaining ? 'Only '+remaining+' more variables fit. Deselect some new names.' : undefined)}
        disabled={rows ? !changes.length || additions>remaining : !source && !text.trim()}/>
    </>}>
    <div className="modal-body form">
      {!rows ? <>
        {!!candidates.length && <Field title="Source">
          <div className="select"><select aria-label="Environment source" value={source} onChange={e=>{choose(e.target.value);fail('')}}>
            <option value="">Paste text</option>
            {candidates.map((p,i)=><option key={p.id} value={p.id}>{names[i]}</option>)}
          </select><ChevronDown size={15}/></div>
        </Field>}
        {source ? <p className="hint">Choose which overrides to copy on the next screen. The working directory and environment inheritance stay unchanged.</p> :
          <Field title="One NAME=value per line" hint="Blank lines and lines starting with # are ignored. Quotes, spaces after = and additional = signs are literal. Benchline variables expand at run time.">
            <textarea aria-label="Environment lines" className="mono" value={text} rows={7} spellCheck={false} autoFocus
              placeholder={'MODE=release\nTHREADS={{threads}}'} onChange={e=>{edit(e.target.value);fail('')}}/>
          </Field>}
      </> : <>
        <div className="row">
          <strong role="status">{additions} new · {replacements} to replace</strong>
          <span className="grow"/>
          <Button size="sm" icon={show ? EyeOff : Eye} aria-pressed={show} onClick={()=>reveal(!show)}>{show?'Hide values':'Show values'}</Button>
        </div>
        <div className="hint">Only checked names change. Select an existing name to replace its value.{windows && ' On Windows names are case-insensitive.'}</div>
        <div className="override-review">
          {rows.map(({pair,index,same})=><label key={pair.key}>
            <input type="checkbox" aria-label={'Use '+pair.key} disabled={same} checked={keys.has(pair.key)} onChange={e=>{
              const next=new Set(keys)
              if (e.target.checked) next.add(pair.key)
              else next.delete(pair.key)
              select(next)
            }}/>
            <b>{pair.key}</b>
            <span>{same ? 'Unchanged' : index===undefined ? 'New' : 'Replace '+current[index].key}</span>
            {show && <code>{quotedValue(pair.value)}</code>}
          </label>)}
        </div>
      </>}
    </div>
  </Modal>
}
