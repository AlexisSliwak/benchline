import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { checks, describeError, type Source } from '../shared/model'
import { needsRun, prepareTrial, type TrialResult, type TrialSamples, type TrialSettings } from '../shared/outputTrial'
import { fieldLimit } from '../shared/validate'
import { Button, enteredText } from './kit'
import { LineEndings } from './ProcessIO'
import './output-trial.css'

const sources: Source[] = ['result','stdout','stderr']
const names = { result:'Process result', stdout:'Standard output', stderr:'Standard error' }
const unavailable = 'Could not test this sample. Try again.'

function summary(rows: TrialResult[]) {
  return ['Passed','Failed','Skipped'].map(status=>{
    const count = rows.filter(row=>row.status===status).length
    return count ? count+' '+status.toLowerCase() : ''
  }).filter(Boolean).join(' · ')
}

export function OutputTrial(settings: TrialSettings) {
  const [open, toggle] = useState(false)
  if (!(settings.rules ?? settings.metrics).length) return null
  return <section className="output-trial" aria-label="Sample output">
    <button type="button" className="link" aria-expanded={open} onClick={()=>toggle(!open)}>
      <ChevronDown size={15} aria-hidden/>Test with sample output
    </button>
    {open && <TrialPanel {...settings}/>}
  </section>
}

function TrialPanel(settings: TrialSettings) {
  const list = settings.rules ?? settings.metrics
  type TrialState = { busy:true } | { error:string } | { rows:TrialResult[]; list:typeof list }
  const [samples, setSamples] = useState<TrialSamples>({})
  const [state, show] = useState<TrialState>()
  const cancel = useRef<() => void>(undefined)
  // An edit or closing the section invalidates any in-flight result, even for a stalled pattern.
  useLayoutEffect(()=>{
    show(undefined)
    return ()=>cancel.current?.()
  }, [list])

  function update(source: Source, text: string) {
    cancel.current?.()
    if (text.length > fieldLimit) {
      show({error:'Text unchanged. Use up to 65,536 characters per sample.'})
      return
    }
    setSamples({...samples,[source]:text})
    show(undefined)
  }

  function test() {
    let request
    try { request = prepareTrial(settings,samples) }
    catch (error) { show({error:describeError(error)}); return }
    try {
      const worker = new Worker(new URL('./outputTrial.worker.ts',import.meta.url))
      const stop = () => {
        clearTimeout(timer)
        worker.terminate()
        cancel.current = undefined
      }
      const finish = (result: TrialState) => {
        if (cancel.current !== stop) return
        stop()
        show(result)
      }
      const timer = setTimeout(()=>finish({error:'Test stopped after 2 seconds. Try a simpler pattern or shorter sample.'}),2000)
      cancel.current = stop
      worker.onmessage = ({data}: MessageEvent<TrialResult[]>)=>finish({rows:data,list})
      worker.onerror = event => { event.preventDefault(); finish({error:unavailable}) }
      worker.onmessageerror = ()=>finish({error:unavailable})
      worker.postMessage(request)
      show({busy:true})
    } catch {
      cancel.current?.()
      show({error:unavailable})
    }
  }

  const testable=settings.rules ? settings.rules.filter(rule=>!needsRun(rule)) : settings.metrics
  const inputs=sources.filter(source=>testable.some(item=>item.source===source))
  const busy = state && 'busy' in state
  const rows: TrialResult[] | undefined = state && 'rows' in state && state.list===list ? state.rows
    : !inputs.length ? settings.rules?.map(rule=>({status:'Skipped',detail:needsRun(rule)})) : undefined
  return <div className="trial-panel">
    {inputs.length>0 && <>
      <p className="hint">This test never runs commands, reads files or saves your sample text.</p>
      <div className="trial-inputs">{inputs.map(source=>{
        const text = samples[source] ?? ''
        return <div className="field" key={source}>
          <div className="row">
            <span className="field-title grow">{names[source]}</span>
            <LineEndings label={names[source]+' sample line endings'} value={text} set={value=>update(source,value)}/>
          </div>
          <textarea aria-label={names[source]+' sample'} className="mono" spellCheck={false} rows={2}
            placeholder="Paste text or leave blank for empty output." value={text.replace(/\r\n?/g,'\n')}
            onChange={event=>{
              const next = event.target.value
              update(source,next.length>fieldLimit ? next : enteredText(text,next))
            }}/>
        </div>
      })}</div>
      <div className="row">
        <Button size="sm" onClick={busy ? ()=>{ cancel.current?.(); show(undefined) } : test}>
          {busy ? 'Stop test' : settings.rules ? 'Test checks' : 'Test metrics'}
        </Button>
        <span role="status" className="hint">{busy ? 'Testing…' : rows && summary(rows)}</span>
      </div>
    </>}
    {state && 'error' in state && <p className="form-error" role="alert">{state.error}</p>}
    {rows && <ol aria-label="Test results">
      {rows.map(({status,detail,value},i)=>{
        const rule=settings.rules?.[i], metric=settings.metrics?.[i]
        return <li key={i}>
          <span className={status==='Passed'?'good':status==='Failed'?'red':'muted'}>{status}</span>
          <div>
            <strong>{i+1}. {rule ? checks[rule.kind] : metric?.name.trim() || 'Untitled metric'}</strong>
            {(!rule || !['maxTime','maxMemory'].includes(rule.kind)) &&
              <span className="muted"> · {names[list[i].source]}</span>}
            {value!==undefined && metric && <code>{value} {metric.unit}</code>}
            {detail && <p>{detail}</p>}
          </div>
        </li>
      })}
    </ol>}
  </div>
}
