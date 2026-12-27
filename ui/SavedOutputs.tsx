import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { savedOutput, savedOutputPairs, type SavedSource } from '../shared/comparison'
import { selected, type Output, type ProcessSpec, type Run, type Sample } from '../shared/model'
import { processLabels } from '../shared/processLabels'
import { Button, IconButton, Modal, Select } from './kit'
import { OutputComparison } from './OutputComparison'

const streams = {stdout:'Stdout',stderr:'Stderr',exit:'Exit code',file:'Output file'}
const groups = ['Different','Unavailable','Matching'] as const
type Group = typeof groups[number]
type Filters = {process:string; source:SavedSource; phase:'all'|'measured'|'warmups'}

function sideLabel(side:string, spec?:ProcessSpec, source?:Output, sample?:Sample|null) {
  const state = !spec ? 'Process not selected' : !sample ? 'No sample' : source && streams[source]
  return [side,state,spec?.name].filter(Boolean).join(' · ')
}

export function SavedOutputs({a,b,nameA,nameB,inspect,close}: {
  a:Run; b:Run; nameA:string; nameB:string; close:()=>void
  inspect?:(run:Run, spec:ProcessSpec, metric:'time', sample:Sample)=>void
}) {
  const [filters,setFilters] = useState<Filters>({process:'',source:'result',phase:'all'})
  const [category,choose] = useState<Group>('Different')
  const [index,setIndex] = useState(0)
  const [typed,setTyped] = useState<string>()
  const names = useMemo(() => {
    const specs = new Map([...selected(a.task),...selected(b.task)].map(p => [p.id,p.name]))
    const labels = processLabels([...specs.values()],(name,n) => name + ' · Process ' + n)
    return Object.fromEntries([...specs.keys()].map((id,i) => [id,labels[i]]))
  },[a.task,b.task])
  const steps = useMemo(() => savedOutputPairs(a,b),[a,b])
  const buckets = useMemo(() => {
    const rows:Record<Group,typeof steps> = {Different:[],Unavailable:[],Matching:[]}
    for (const step of steps) {
      if (filters.process && step.id !== filters.process) continue
      if (filters.phase !== 'all' && step.warmup !== (filters.phase === 'warmups')) continue
      const {match} = savedOutput(step,filters.source)
      rows[match === null ? 'Unavailable' : match ? 'Matching' : 'Different'].push(step)
    }
    return rows
  },[steps,filters])
  const current = buckets[category].length ? category : groups.find(key => buckets[key].length)
  const visible = current ? buckets[current] : []
  const item = visible[index]
  const output = item && savedOutput(item,filters.source)
  function jump(next:number) {
    setTyped(undefined)
    setIndex(next)
  }
  function inspectButton(side:string, run:Run, spec?:ProcessSpec, sample?:Sample|null) {
    return inspect && spec && sample && <Button onClick={() => inspect(run,spec,'time',sample)}>Inspect {side}</Button>
  }
  function refine(patch:Partial<Filters>) {
    setFilters({...filters,...patch})
    choose('Different')
    jump(0)
  }
  return <Modal title="Compare outputs" width={720} close={close} className="saved-outputs" footer={<>
    {inspectButton('A',a,item?.specA,item?.a)}
    {inspectButton('B',b,item?.specB,item?.b)}
    <span className="grow"/><Button onClick={close}>Done</Button>
  </>}>
    <div className="modal-body">
      <div className="output-run-names">
        <span className="ellipsis" title={nameA}><b>A</b> · {nameA}</span>
        <span className="ellipsis" title={nameB}><b>B</b> · {nameB}</span>
      </div>
      <p className="hint">Pairs use the same process, phase and iteration. Inputs can differ. Failed samples are included.</p>
      <div className="row">
        <Select label="Output process" value={filters.process} set={process => refine({process})}
          options={{'':'All processes',...names}}/>
        <Select label="Output to compare" value={filters.source} set={source => refine({source})}
          options={{result:'Process result',stdout:'Stdout',stderr:'Stderr',exit:'Exit code'}}/>
        <Select label="Output phase" value={filters.phase} set={phase => refine({phase})}
          options={{all:'All phases',measured:'Measured',warmups:'Warmups'}}/>
      </div>
      <div className="row output-results">
        <div className="comparison-groups" role="group" aria-label="Output differences">
          {groups.map(key => <button type="button" key={key} disabled={!buckets[key].length}
            aria-pressed={key === current} onClick={() => {choose(key); jump(0)}}>
            {key} <span>{buckets[key].length}</span>
          </button>)}
        </div>
        {item && <div className="row output-step">
          <IconButton icon={ChevronLeft} label="Previous output" aria-disabled={!index}
            onClick={() => index && jump(index-1)}/>
          <input type="number" min={1} max={visible.length} required aria-label="Output position"
            title="Enter a position or use the up and down arrow keys" value={typed ?? index+1}
            onChange={e => {
              setTyped(e.target.value)
              if (e.target.validity.valid) setIndex(e.target.valueAsNumber - 1)
            }} onBlur={() => setTyped(undefined)} onKeyDown={e => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              if (e.currentTarget.reportValidity()) jump(e.currentTarget.valueAsNumber - 1)
            }}/>
          <span>of {visible.length}</span>
          <IconButton icon={ChevronRight} label="Next output" aria-disabled={index+1 >= visible.length}
            onClick={() => index+1 < visible.length && jump(index+1)}/>
        </div>}
      </div>
      {item && output ? <section>
        <div className="row" aria-live="polite">
          <strong className="ellipsis" title={names[item.id]}>{names[item.id]}</strong>
          <b>{item.warmup ? 'Warmup' : 'Iteration'} {item.iteration}</b>
          {!!item.a?.errors.length && <span className="red">A failed</span>}
          {!!item.b?.errors.length && <span className="red">B failed</span>}
        </div>
        {item.a === null || item.b === null ? <p role="status" className="hint">
          {item.a === null && item.b === null ? 'Both runs have' : item.a === null ? 'Run A has' : 'Run B has'} repeated records for this execution. There is no unique pair to compare.
        </p> : <OutputComparison left={output.left} right={output.right} previews={a.previews && b.previews}
          leftLabel={sideLabel('A',item.specA,output.sourceA,item.a)} rightLabel={sideLabel('B',item.specB,output.sourceB,item.b)}/>}
      </section> : <p className="note" role="status">No recorded samples for these filters.</p>}
    </div>
  </Modal>
}
