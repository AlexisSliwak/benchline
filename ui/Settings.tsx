import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, Keyboard, MessageSquare } from 'lucide-react'
import { describeError, type Preferences } from '../shared/model'
import { displayShortcut, shortcutIds, shortcutNames } from '../shared/preferences'
import { formatLog, issueDraft } from '../shared/feedback'
import { repository, type Build, type Feedback as Draft, type LogEntry } from '../shared/services'
import { api, Button, DialogActions, Field, label, Modal, Select } from './kit'
import { SwitchRow } from './Editors'
import { FilterField, matchesShortcut, matchesWords } from './SettingsSearch'

export { Settings } from './Preferences'

export function Feedback({close,build,platform}:{close:()=>void; build:Build; platform:string}) {
  const [draft,set]=useState<Draft>({kind:'bug',title:'',details:'',includeLogs:false})
  const [logs,record]=useState<LogEntry[]>()
  const [logError,failLoad]=useState('')
  const [attempt,reload]=useState(0)
  const review=useRef<HTMLDetailsElement>(null)
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const [copyResult,recordCopy]=useState<{text:string;copied:boolean}>()
  useEffect(()=>{
    if (!draft.includeLogs) return
    let active=true
    void api.diagnostics().then(rows=>{if (active) record(rows.slice(0,4))},
      e=>{if (active) failLoad(describeError(e))})
    return ()=>{active=false}
  },[draft.includeLogs,attempt])
  const refresh=()=>{record(undefined);failLoad('');reload(n=>n+1)}
  const patch=(part:Partial<Draft>)=>{set({...draft,...part});fail('')}
  const complete=draft.title.trim() && draft.details.trim()
  const preview=complete && (!draft.includeLogs || logs) ? issueDraft(draft,build,platform,logs ?? []) : undefined
  useLayoutEffect(()=>{
    if (!error || !logs || !review.current) return
    review.current.open=true
    review.current.scrollIntoView({block:'start'})
  },[error,logs])
  const text=preview ? preview.title+'\n\n'+preview.body : ''
  const copy=async()=>{
    try {await api.copyText(text);recordCopy({text,copied:true})}
    catch {recordCopy({text,copied:false})}
  }
  const open=async()=>{
    if (!preview || preview.tooLong || busy) return
    wait(true)
    const report=draft.includeLogs && logs ? {...draft,reviewedLog:formatLog(logs)} : draft
    try { await api.feedback(report); close() }
    catch(e) {
      fail(describeError(e))
      // The main process rejects a stale snapshot. Refresh it for review without resending.
      if (draft.includeLogs) refresh()
    }
    finally { wait(false) }
  }
  return <Modal title="Feedback" width={600} close={close} subtitle={repository+' · GitHub Issues'}
    footer={<DialogActions close={close} confirm={open} title="Open draft on GitHub"
      disabled={busy||!preview||preview.tooLong} error={error||(preview?.tooLong?'Shorten the draft for the browser or copy it under Review draft.':'')}/>}>
    <div className="modal-body form">
      <Field title="Type"><Select label="Feedback type" value={draft.kind} set={kind=>patch({kind})} options={{bug:'Bug report',suggestion:'Feature suggestion'}}/></Field>
      <Field title={<div className="draft-label">Title <span>{draft.title.length} / 100</span></div>}><input autoFocus aria-label="Feedback title" maxLength={100} value={draft.title}
        placeholder="Summarize the issue or idea" onChange={e=>patch({title:e.target.value})}/></Field>
      <Field title={<div className="draft-label">{draft.kind==='bug'?'What happened?':'How would this help?'} <span>{draft.details.length} / 1200</span></div>}>
        <textarea rows={5} aria-label="Feedback details" value={draft.details} maxLength={1200}
          placeholder={draft.kind==='bug'?'Include steps to reproduce and what you expected.':'Describe what you want to do and why.'}
          onChange={e=>patch({details:e.target.value})}/>
      </Field>
      <SwitchRow label="Include recent diagnostics" info="Add up to four local app events. Review the draft below before sharing."
        value={draft.includeLogs} set={includeLogs=>{patch({includeLogs});refresh()}}/>
      {draft.includeLogs && !logs && (logError ?
        <div className="hint red" role="alert">{logError} <button className="link" onClick={refresh}>Retry diagnostics</button></div> :
        <div className="hint" role="status">Loading diagnostics…</div>)}
      {complete && <details className="snapshot" ref={review}><summary>Review draft</summary>
        {preview && <><pre>{text}</pre>
          <div className="row draft-copy"><Button icon={Copy} size="sm" onClick={copy}>Copy draft</Button>
            {copyResult?.text===text && <span className="hint" role="status">{copyResult.copied?'Copied.':'Clipboard unavailable. Select and copy the draft above.'}</span>}
          </div>
        </>}
      </details>}
      <div className="hint"><ExternalLink size={13}/> Opening the link shares the draft, app version, channel and platform with GitHub. Remove private details first. Only submit on GitHub if you want to post publicly.</div>
    </div>
  </Modal>
}

const helpTopics = [
  {title:'Set up a fair comparison',paragraphs:[
    'Create a task, define a shared input, then add an executable for each implementation. Each argument is a separate value. To run a script, use the interpreter as the executable and pass the script as an argument. Only run code you trust.',
    'New task → Templates opens editable examples without running them. Choosing a template fills a draft. Review its options before creating it.',
    'Use Paste commands beside Add process to review one command per line. Confirm the names and selection, then add all rows as one edit. Undo reverses the batch. An unfinished list reopens after a restart.',
    'Setup → Copy from process reuses an executable, a working directory or selected arguments. You can append or insert arguments from a pasted command. Ctrl+F finds arguments, Ctrl+D duplicates them and Alt+Up or Alt+Down moves rows or selected lines.',
    'Select the processes you want and choose Run benchmark. Benchline runs one command at a time. Warmups run before measurement, and checks run after timing.',
    'Filter processes by name or status. The header checkbox changes just the shown rows. Select only matches replaces the entire selection. Open the selection count to invert it or match the saved run. Undo reverses a bulk change in one step.',
    'A full run allows 20,000 executions, including warmups. Choose Adjust run plan or select fewer processes if the plan is too large. Stop benchmark keeps finished samples.',
    'Pause waits for the current execution and checks to finish. Cancel pause withdraws that request. Resume continues with the next command. The active timer excludes pauses. You can stop a paused run and keep completed samples.',
    'Run once tests selected commands with the first input and no warmups. These commands and checks can change files. The temporary results stay out of history.',
    'In Run once, choose Failures only or Compare output. Review retry shows completed failures and any needed output reference. Run retry executes that selection. Switch between Original results and the latest Retry results. Run selection again immediately repeats the whole selection and clears both sets. Editing or closing clears the temporary results.'
  ]},
  {title:'Find tasks and settings',paragraphs:[
    'Search by task, process, run label or action in the title bar. A process result takes you to its row. Show more reveals the next 50 matches. To keep a task near the top of the sidebar, choose Task options → Pin task.',
    'Choose Tasks, Processes, Runs or Actions to browse just that group. Alt+1 through Alt+5 switch groups, starting with All. Combine a task and process name in either order, such as radix algorithms. Actions can open editors and settings sections without running anything.',
    'In Settings, search by option name or key combination. Use the arrow keys and Enter to focus a result. Escape clears the search. Press Ctrl+F or ⌘F to return to search in Settings or Help, except when recording a shortcut.',
    'When reviewing several commands before import or Run again, use Find among to narrow the search to custom validators or changing executables. Enter moves to the next match and Shift+Enter goes back.'
  ]},
  {title:'Inputs, files and checks',paragraphs:[
    'In Setup, Task input sends shared text or file contents to standard input. For a program that takes a filename, choose Pass path as argument. This adds the shared file path and turns off stdin. Choose Text or File to send different contents to just one process.',
    'Process result selects what to check. For a fresh file, choose File, then Add -o and path or Add path only. For a file the program already writes, choose Specific file path. Use Configure → Retain full output to keep copies after the run.',
    'Task checks apply to every selected process. For a custom validator, choose Use variable → Result file to pass the result path. Exit zero to pass.',
    'Matches first process uses the first selected process as the output reference. Its dot has an outline. Choose Set as output reference from a process menu to select it and move it to the top. Select failures and reference keeps the comparison intact when you retry.',
    'Duplicate a check or metric to reuse its settings. If a check or metric prevents saving, the editor opens its section and highlights the row.'
  ]},
  {title:'Reuse a value',paragraphs:[
    'Choose Use variable → New variable under Arguments. Give it a name like `size` and a value like `1000`. Choose Create and insert. Each process that uses size now receives 1000.',
    'Use the variable button in a field to insert a value at the cursor. In text form, `--size={{size}}` becomes `--size=1000`. Select a variable to see its source or replace it.',
    'In Configure → Input & variables, choose Rename in task to update references across processes, paths, environment values and expanded checks. Literal text and saved runs stay unchanged.',
    'Benchline supplies some values automatically. Examples folder points to the starter scripts that ship with the app. Show paths reveals their location on this computer.'
  ]},
  {title:'Test a range of inputs',paragraphs:[
    'In Variables, turn on Cycle values. Enter one value per line or choose Generate range to step through numbers or double an input size. Use the preview arrows to step through the iterations without running anything. Every process uses the same sequence. To vary the expected answer, cycle a second variable and enable Expand variables in expected value in the check.',
    'If the list is longer than the plan, Configure → Input & variables can increase the iteration count to cover it. In Command preview, select the iteration number to jump to a warmup or measurement.',
    'Append to current list keeps your existing lines. Preview combinations shows how lists wrap independently, which values repeat and which inputs are used only for warmups. Jump to a specific iteration or inspect an empty or unmeasured line.',
    'After the run, Results by input groups repeated combinations. Search within one variable, choose With failures, or open the first column to inspect the exact values. Open a cell to inspect a sample, then choose Same input to see executions with the same cycling values. CSV exports include the cycling values.'
  ]},
  {title:'Read the results',paragraphs:[
    'Fastest average compares mean times in a completed run. Only processes with all timings and no errors qualify. In the process table, open vs. fastest to compare times against another ranked process. This only changes how you view the run. Use the legend to highlight or hide a series.',
    'Shift-click a legend entry or press Shift+Enter to isolate a process. Choose Show all to restore the other lines. On the chart, Home and End jump to the first and last visible iteration.',
    'Drag across the iteration plot to zoom. Press G on the focused plot to go to an iteration or zoom to a range such as 20-50. Move to an adjacent range with the arrow buttons or press 0 to reset. Statistics use the whole run.',
    'Open the timing summary, a chart point or a process to inspect samples. Select a bar or use the arrow keys. Stripes mark warmups and red marks failures. Statistics use successful measured iterations.',
    'Inspect error opens the latest failure. Expand Review failures to search error details or iteration numbers, filter by process or phase, and inspect a specific sample.',
    'In the inspector, Compare output pairs another process at the same phase and iteration. Compare the result, stdout, stderr or exit code. Step between differences. Byte counts and digests cover full output, even when previews are shortened or disabled.',
    'Minimum and Maximum jump to the first matching measurement for the current metric. Copy SHA-256 copies the full digest even when previews are off.',
    'CPU usage is CPU time divided by elapsed time, so parallel work can exceed 100%. Throughput uses work units per execution divided by seconds.',
    'Under Configure → Metrics, extract a number from the process result or a stream. Choose that metric from the chart dropdown. Missing values and numbers outside your bounds are flagged.',
    'Charts describe the saved run. Changing your selection or configuration affects future runs only. Example runs were recorded on a separate reference setup.'
  ]},
  {title:'Compare and share saved runs',paragraphs:[
    'In Run history, select a baseline and a second run of the same task, then choose Compare selected. Choose Mean, Median or 95th percentile. The difference is the second run’s value minus the baseline’s for the selected metric.',
    'Filter by date uses the local start date. Choose Today, Yesterday, a calendar date or Show runs on a date from a row menu. In a comparison, search either saved name, filter by direction and sort by column. Open a reading in A or B to inspect the samples behind it.',
    'Choose Compare with previous in a run’s menu to use the last earlier run of the same task as the baseline. This skips examples and copies with the same start time. Open What changed? to review configuration differences.',
    'Use Create task from run to edit a copy of a saved configuration. Review the commands, arguments and environment before running it.',
    'Choose Share Markdown summary from a run’s menu. Pick a measured built-in metric and Markdown or Spreadsheet (TSV). Review the preview before copying. Names are optional. Custom metrics, commands and output stay private. Relative values use the highest eligible mean for throughput and the lowest for other metrics.'
  ]},
  {title:'Manage defaults and recover data',paragraphs:[
    'Use Settings → Task defaults to filter and review task overrides before changing shared options. In Configure, click an override to follow the default again. Saved runs keep their original settings.',
    'Theme and compact layout preview while you edit. Revert section restores saved options in one section. Cancel discards the preview. In Shortcuts, Swap shortcuts exchanges conflicting bindings when possible.',
    'In Settings → Data & backups, choose Back up workspace to keep a local copy of saved tasks, preferences, history and retained files. Keep backups private. Save unfinished edits first.',
    'Restore workspace lists changes to tasks and runs and warns about newer runs. Retained output contents are replaced without comparison. A recovery copy stays beside your data folder. Import run report previews measurements, warmups and possible duplicates before adding a separate copy. Neither action runs commands.'
  ]},
  {title:'Updates and diagnostics',paragraphs:[
    'Open Settings → Updates to check manually, review release notes or change channels. Automatic checks and automatic downloads require separate permission. Watch the bytes received and, when available, the percentage downloaded. Choose Update and Restart to use a verified download.',
    'Updates shows file sizes when available and warns about older versions. If the release changes during review, check the new version before restarting. Use Try again after a failed check.',
    'In Settings → Diagnostics, filter local events by date, event or detail. Show context includes up to two events on either side of each match. Copy shown includes that context. Export log saves the entire log.',
    'In Feedback, open Review draft to check for private details. Recent events are optional. If they change after review, check the refreshed draft before opening GitHub. Copy draft copies that preview without opening GitHub, even if the browser link would be too long.'
  ]}
]

const topicChoices=Object.fromEntries([['','Jump to topic…'],...helpTopics.map(({title})=>[title,title]),['Shortcuts','Shortcuts']])

export function Help({close,mac,prefs,support}:{close:()=>void; mac:boolean; prefs:Preferences; support:()=>void}) {
  const [query,change]=useState('')
  const [onlyKeys,filter]=useState(false)
  const body=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{if (body.current) body.current.scrollTop=0},[query,onlyKeys])
  const jump=(title:string)=>{
    if (!body.current) return
    const heading=[...body.current.querySelectorAll('h3')].find(h=>h.textContent===title)
    heading?.focus({preventScroll:true})
    heading?.scrollIntoView({block:'start'})
  }
  const topics=onlyKeys ? [] : helpTopics.map(({title,paragraphs})=>({
    title,paragraphs:paragraphs.filter(text=>matchesWords(query,title+' '+text.replaceAll('`','')))
  })).filter(topic=>topic.paragraphs.length)
  const keys=shortcutIds.filter(id=>matchesShortcut(query,id,prefs.shortcuts))
  return <Modal title="Help & shortcuts" width={660} close={close} className="help-dialog" navigation={<div className="help-tools">
    <FilterField label="Search help" clearLabel="Clear help search" query={query} change={change} autoFocus placeholder="Search help or shortcuts"/>
    <Button size="sm" icon={Keyboard} aria-pressed={onlyKeys} onClick={()=>filter(!onlyKeys)}>Shortcuts</Button>
  </div>} footer={<>
    <Button look="quiet" icon={MessageSquare} onClick={support}>Report a bug or suggest a feature</Button>
    <span className="grow"/>
    {!query.trim() && !onlyKeys && <Select label="Jump to help topic" value="" options={topicChoices} set={jump}/>}
    <Button onClick={close}>Done</Button></>}>
    <div className="modal-body form help" ref={body} tabIndex={0} role="region" aria-label="Help topics and shortcuts">
      {query.trim() && <div className="hint" role="status">{!topics.length && !keys.length ?
        (onlyKeys?'No matching shortcuts. Try an action or key combination.':'No matches. Try a topic, action or key combination.') :
        [topics.length && label(topics.length,'topic'),keys.length && label(keys.length,'shortcut')].filter(Boolean).join(' · ')}</div>}
      {topics.map(({title,paragraphs})=><div key={title}><h3 tabIndex={-1}>{title}</h3>
        {paragraphs.map(text=><p key={text}>{text.split('`').map((part,i)=>i%2?<code key={i}>{part}</code>:part)}</p>)}
      </div>)}
      {!!keys.length && <div><h3 tabIndex={-1}>Shortcuts</h3>
        <dl>{keys.map(id=>
          <div key={id}><dt>{shortcutNames[id]}</dt><dd><kbd>{displayShortcut(prefs.shortcuts[id],mac)}</kbd></dd></div>)}</dl></div>}
    </div>
  </Modal>
}
