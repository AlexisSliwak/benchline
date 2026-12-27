import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { describeError, type Task } from '../shared/model'
import { previewCommand } from '../shared/command'
import { selection } from '../shared/runPlan'
import { processLabels } from '../shared/processLabels'
import { api, Button, DialogActions, Dot, label, Modal, Select, taskIcons } from './kit'

const lessons:Record<string,string>={
  sort:'Compare four sorting algorithms on the same generated numbers. The size variable controls the workload.',
  json:'Measure three ways to parse 20,000 records and check that the results match.',
  compress:'Compare compression levels. Read each output file and check the verification message on stdout.',
  search:'Send a shared search term through standard input and verify the number of matches.',
  'sum-a-series':'Cycle through three input sizes and verify each answer. Compare stdout with a file, or enable the optional error demo later.'
}

export function TaskTemplates({windows,saved,close,choose}:{
  windows:boolean; saved:Task[]; close:()=>void; choose:(source:Task,local:boolean)=>void
}) {
  const [examples,set]=useState<Task[]>([])
  const [local,change]=useState(false)
  const [query,find]=useState('')
  const [excluded,exclude]=useState(new Set<string>())
  const [error,fail]=useState('')
  const [attempt,retry]=useState(0)
  const [index,setIndex]=useState(0)
  function select(next:number) {
    setIndex(next)
    exclude(new Set())
  }
  useEffect(()=>{
    let current=true
    api.starterTasks().then(list=>{ if (current) set(list) },error=>{ if (current) fail(describeError(error)) })
    return ()=>{current=false}
  },[attempt])
  const tasks=useMemo(()=>{
    if (!local) return examples
    const words=query.trim().toLowerCase().split(/\s+/)
    return saved.filter(task=>words.every(word=>task.name.toLowerCase().includes(word)))
  },[examples,saved,local,query])
  const names=processLabels(tasks.map(t=>t.name),(name,i)=>name+' · Row '+i)
  const task=tasks[index]
  const commands=useMemo(()=>task?.processes.map(p=>previewCommand(p,task,windows,{summary:true}).command),[task,windows])
  const source=task && excluded.size ? {...task,processes:task.processes.filter(p=>!excluded.has(p.id))} : task
  const plan=local && source ? selection(source) : undefined
  return <Modal title="Task templates" subtitle="Choose an editable copy. Nothing runs until you start it." width={800}
    className="task-templates" close={close}
    navigation={!!saved.length && <Select label="Template source" value={local?'mine':'examples'}
      options={{examples:'Built-in examples',mine:'My tasks'}} set={value=>{change(value==='mine');select(0);find('')}}/>}
    footer={<>
      {local && source && <span className="hint" role="status">{source.processes.length ?
        label(source.processes.length,'process','processes')+' to copy' : 'Task setup only'}</span>}
      <DialogActions title="Use template" close={close} disabled={!source} confirm={()=>choose(source,local)}/>
    </>}>
    <div className="modal-body">
      {local && <input type="search" autoFocus aria-label="Find a task to copy" value={query} maxLength={120}
        placeholder="Find a task to copy" onChange={event=>{find(event.target.value);select(0)}}
        onKeyDown={event=>{
          if (event.nativeEvent.isComposing) return
          if (event.key==='Escape' && query) {event.preventDefault();find('');select(0)}
          if (event.key==='ArrowDown' && task) {
            event.preventDefault()
            event.currentTarget.nextElementSibling?.querySelector('button')?.focus()
          }
        }}/>}
      {task ? <div className="template-browser">
        <nav aria-label="Templates" onKeyDown={e=>{
          const keys=['ArrowUp','ArrowDown','Home','End']
          if (!keys.includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
          e.preventDefault()
          const last=tasks.length-1
          const next=e.key==='Home'?0:e.key==='End'?last:Math.max(0,Math.min(last,index+(e.key==='ArrowUp'?-1:1)))
          if (next!==index) select(next)
          e.currentTarget.querySelectorAll('button')[next]?.focus()
        }}>
          {tasks.map((item,i)=>{
            const Icon=taskIcons[item.icon]
            return <button key={item.id} type="button" tabIndex={index===i ? 0 : -1} aria-pressed={index===i} onClick={()=>{if (index!==i) select(i)}}>
              <Icon size={17}/><span>{names[i]}</span>{index===i && <ChevronRight size={15}/>}</button>
          })}
        </nav>
        <section key={task.id} aria-live="polite" aria-label="Template preview">
          <h3>{task.name}</h3>
          {local ? <>
            <p>Copy this task’s input, variables, working directory, checks, metrics and run settings. Included processes keep their settings and selection. History stays with the original.</p>
            {!!task.processes.length && <div className="row template-actions">
              <Button size="sm" onClick={()=>exclude(new Set())}>All processes</Button>
              <Button size="sm" onClick={()=>exclude(new Set(task.processes.filter(p=>!p.selected).map(p=>p.id)))}>Selected only</Button>
              <Button size="sm" onClick={()=>exclude(new Set(task.processes.map(p=>p.id)))}>Setup only</Button>
            </div>}
            {plan?.fixed && <p>Output reference · {plan.list[0].name}{!plan.compare && ' · No comparison partner'}</p>}
          </> : <p>{lessons[task.id]}</p>}
          {task.processes.map((p,i)=><div className="template-process" key={p.id}>
            {local ? <label><input type="checkbox" aria-label={'Include '+p.name+' · Row '+(i+1)} checked={!excluded.has(p.id)} onChange={e=>{
              const next=new Set(excluded)
              if (e.target.checked) next.delete(p.id)
              else next.add(p.id)
              exclude(next)
            }}/><Dot color={p.color}/><strong>{p.name}</strong></label> : <strong><Dot color={p.color}/>{p.name}</strong>}
            {local ? <small>{excluded.has(p.id) ? 'Excluded' : p.selected ? 'Selected' : 'Off'}</small> :
              p.selected ? <Check aria-label="Selected" size={14}/> : <small>Off</small>}
            <code>{commands?.[i]}</code>
          </div>)}
        </section>
      </div> : local ? <p className="hint" role="status">No matching tasks.</p> : error ? <div className="row"><span className="issue grow" role="alert">{error}</span>
          <Button onClick={()=>{fail(''); retry(n=>n+1)}}>Retry</Button></div> : <span role="status">Loading templates…</span>}
    </div>
  </Modal>
}
