import { useEffect, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { describeError, type Task } from '../shared/model'
import { previewCommand } from '../shared/command'
import { api, Button, DialogActions, Dot, Modal, taskIcons } from './kit'

const lessons:Record<string,string>={
  sort:'Compare four sorting algorithms on the same generated numbers. The size variable controls the workload.',
  json:'Measure three ways to parse 20,000 records and check that the results match.',
  compress:'Compare compression levels. Read each output file and check the verification message on stdout.',
  search:'Send a shared search term through standard input and verify the number of matches.',
  'sum-a-series':'Cycle through three input sizes and verify each answer. Compare stdout with a file, or enable the optional error demo later.'
}

export function TaskTemplates({windows,close,choose}:{
  windows:boolean; close:()=>void; choose:(source:Task)=>void
}) {
  const [tasks,set]=useState<Task[]>([])
  const [error,fail]=useState('')
  const [attempt,retry]=useState(0)
  const [index,select]=useState(0)
  useEffect(()=>{
    let current=true
    api.starterTasks().then(list=>{ if (current) set(list) },error=>{ if (current) fail(describeError(error)) })
    return ()=>{current=false}
  },[attempt])
  const task=tasks[index]
  return <Modal title="Task templates" subtitle="Choose an editable copy. Nothing runs until you start it." width={800}
    className="task-templates" close={close}
    footer={<DialogActions title="Use template" close={close} disabled={!task} confirm={()=>choose(task)}/>}>
    <div className="modal-body">
      {task ? <div className="template-browser">
        <nav aria-label="Templates" onKeyDown={e=>{
          const keys=['ArrowUp','ArrowDown','Home','End']
          if (!keys.includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
          e.preventDefault()
          const last=tasks.length-1
          const next=e.key==='Home'?0:e.key==='End'?last:Math.max(0,Math.min(last,index+(e.key==='ArrowUp'?-1:1)))
          select(next)
          e.currentTarget.querySelectorAll('button')[next]?.focus()
        }}>
          {tasks.map((item,i)=>{
            const Icon=taskIcons[item.icon]
            return <button key={item.id} type="button" tabIndex={index===i ? 0 : -1} aria-pressed={index===i} onClick={()=>select(i)}>
              <Icon size={17}/><span>{item.name}</span>{index===i && <ChevronRight size={15}/>}</button>
          })}
        </nav>
        <section aria-live="polite" aria-label="Template preview">
          <h3>{task.name}</h3>
          <p>{lessons[task.id]}</p>
          {task.processes.map(p=><div className="template-process" key={p.id}>
            <strong><Dot color={p.color}/>{p.name}</strong>
            {p.selected ? <Check aria-label="Selected" size={14}/> : <small>Off</small>}
            <code>{previewCommand(p,task,windows,{summary:true}).command}</code>
          </div>)}
        </section>
      </div> : error ? <div className="row"><span className="issue grow" role="alert">{error}</span>
          <Button onClick={()=>{fail(''); retry(n=>n+1)}}>Retry</Button></div> : <span role="status">Loading templates…</span>}
    </div>
  </Modal>
}
