import { useEffect, useState } from 'react'
import { ExternalLink, MessageSquare } from 'lucide-react'
import { describeError, type Preferences } from '../shared/model'
import { displayShortcut, shortcutIds, shortcutNames } from '../shared/preferences'
import { issueDraft } from '../shared/feedback'
import { repository, type Build, type Feedback as Draft, type LogEntry } from '../shared/services'
import { api, Button, DialogActions, Field, Modal, Select } from './kit'
import { SwitchRow } from './Editors'

export { Settings } from './Preferences'

export function Feedback({close,build,platform}:{close:()=>void; build:Build; platform:string}) {
  const [draft,set]=useState<Draft>({kind:'bug',title:'',details:'',includeLogs:false})
  const [logs,record]=useState<LogEntry[]>([])
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  useEffect(()=>{ void api.diagnostics().then(record).catch(e=>fail(describeError(e))) },[])
  const patch=(part:Partial<Draft>)=>{set({...draft,...part});fail('')}
  const preview=draft.title.trim() && draft.details.trim() ? issueDraft(draft,build,platform,logs) : undefined
  const open=async()=>{
    wait(true)
    try { await api.feedback(draft); close() }
    catch(e) { fail(describeError(e)) }
    finally { wait(false) }
  }
  return <Modal title="Feedback" width={600} close={close} subtitle={repository+' · GitHub Issues'}
    footer={<DialogActions close={close} confirm={open} title="Open draft on GitHub"
      disabled={busy||!preview||preview.tooLong} error={error||(preview?.tooLong?'Shorten the draft to open it in your browser.':'')}/>}>
    <div className="modal-body form">
      <Field title="Type"><Select label="Feedback type" value={draft.kind} set={kind=>patch({kind})} options={{bug:'Bug report',suggestion:'Feature suggestion'}}/></Field>
      <Field title="Title"><input autoFocus aria-label="Feedback title" maxLength={100} value={draft.title}
        placeholder="Summarize the issue or idea" onChange={e=>patch({title:e.target.value})}/></Field>
      <Field title={draft.kind==='bug'?'What happened?':'How would this help?'}>
        <textarea rows={5} aria-label="Feedback details" value={draft.details} maxLength={1200}
          placeholder={draft.kind==='bug'?'Include steps to reproduce and what you expected.':'Describe what you want to do and why.'}
          onChange={e=>patch({details:e.target.value})}/>
      </Field>
      <SwitchRow label="Include recent diagnostics" info="Add up to four local app events. Review the draft below before sharing."
        value={draft.includeLogs} set={includeLogs=>patch({includeLogs})}/>
      {preview && <details className="snapshot"><summary>Review draft</summary><pre>{preview.title+'\n\n'+preview.body}</pre></details>}
      <div className="hint"><ExternalLink size={13}/> Opening the link shares the draft, app version, channel and platform with GitHub. Remove private details first. Only submit on GitHub if you want to post publicly.</div>
    </div>
  </Modal>
}

export function Help({close,mac,prefs,support}:{close:()=>void; mac:boolean; prefs:Preferences; support:()=>void}) {
  return <Modal title="Help & shortcuts" width={660} close={close} footer={<>
    <Button look="quiet" icon={MessageSquare} onClick={support}>Report a bug or suggest a feature</Button>
    <span className="grow"/><Button onClick={close}>Done</Button></>}>
    <div className="modal-body form help">
      <div><h3>Set up a fair comparison</h3>
        <p>Create a task, define a shared input, then add an executable for each implementation. Each argument is a separate value. To run a script, use the interpreter as the executable and pass the script as an argument. Only run code you trust.</p>
        <p>Select the processes you want and choose Run benchmark. Benchline runs one command at a time. Warmups run before measurement, and checks run after timing.</p></div>
      <div><h3>Inputs, files and checks</h3>
        <p>In Setup, Task input sends shared text or file contents to standard input. For a program that takes a filename, choose Pass path as argument. This adds the shared file path and turns off stdin. Choose Text or File to send different contents to just one process.</p>
        <p>Process result selects what to check. For a fresh file, choose File, then Add -o and path or Add path only. For a file the program already writes, choose Specific file path. Use Configure → Retain full output to keep copies after the run.</p>
        <p>Task checks apply to every selected process. For a custom validator, choose Use variable → Result file to pass the result path. Exit zero to pass.</p></div>
      <div><h3>Reuse a value</h3>
        <p>Choose Use variable → New variable under Arguments. Give it a name like <code>size</code> and a value like <code>1000</code>. Choose Create and insert. Each process that uses size now receives 1000.</p>
        <p>Use the variable button in a field to insert a value at the cursor. In text form, <code>{'--size={{size}}'}</code> becomes <code>--size=1000</code>. Select a variable to see its source or replace it.</p>
        <p>Benchline supplies some values automatically. Examples folder points to the starter scripts that ship with the app. Show paths reveals their location on this computer.</p></div>
      <div><h3>Test a range of inputs</h3>
        <p>In Variables, turn on Cycle values. Enter one value per line or choose Generate range to step through numbers or double an input size. Use the preview arrows to step through the iterations without running anything. Every process uses the same sequence. To vary the expected answer, cycle a second variable and enable Expand variables in expected value in the check.</p>
        <p>After the run, Results by input groups repeated combinations. Choose a metric or open a cell to see a sample. CSV exports include the cycling values.</p></div>
      <div><h3>Read the results</h3>
        <p>Fastest average compares mean times in a completed run. Only processes with all timings and no errors qualify. In the process table, open vs. fastest to compare times against another ranked process. This only changes how you view the run. Use the legend to highlight or hide a series.</p>
        <p>Open the timing summary, a chart point or a process to inspect samples. Select a bar or use the arrow keys. Stripes mark warmups and red marks failures. Statistics use successful measured iterations.</p>
        <p>In Run history, select a baseline and a second run of the same task, then choose Compare selected. Choose Mean, Median or 95th percentile. The difference is the second run’s value minus the baseline’s for the selected metric.</p>
        <p>CPU usage is CPU time divided by elapsed time, so parallel work can exceed 100%. Throughput uses work units per execution divided by seconds.</p>
        <p>Under Configure → Metrics, extract a number from the process result or a stream. Choose that metric from the chart dropdown. Missing values and numbers outside your bounds are flagged.</p>
        <p>Charts describe the saved run. Changing your selection or configuration affects future runs only. Example runs were recorded on a separate reference setup.</p></div>
      <div><h3>Shortcuts</h3>
        <dl>{shortcutIds.map(id=>
          <div key={id}><dt>{shortcutNames[id]}</dt><dd><kbd>{displayShortcut(prefs.shortcuts[id],mac)}</kbd></dd></div>)}</dl></div>
    </div>
  </Modal>
}
