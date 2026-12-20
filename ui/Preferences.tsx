import { useEffect, useState } from 'react'
import { Activity, ArrowDownToLine, ArrowUpFromLine, CheckCircle2, CircleAlert, Database, Download, ExternalLink, FileJson, FolderOpen, Gauge, Keyboard, Monitor, RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { describeError, type Machine, type Preferences, type RunInfo } from '../shared/model'
import { defaultPreferences, displayShortcut, shortcutError, shortcutFromKey, shortcutIds, shortcutNames } from '../shared/preferences'
import { channels, type BackupReview, type LogEntry, type ReportReview, type UpdateState } from '../shared/services'
import { optionsError } from '../shared/validate'
import { api, amount, Button, dateTime, DialogActions, Field, IconButton, label, Logo, Modal, Select } from './kit'
import { RunOptions, SwitchRow } from './Editors'

const panels = [
  ['general','General',SlidersHorizontal], ['defaults','Task defaults',Gauge],
  ['keys','Shortcuts',Keyboard], ['updates','Updates',RefreshCw], ['data','Data & backups',Database],
  ['logs','Diagnostics',Activity], ['system','System',Monitor]
] as const
type Tab = typeof panels[number][0]
type Confirmation = {type:'reset'} | {type:'restore'; review:BackupReview} | {type:'report'; review:ReportReview}
type Props = {
  initialTab:Tab
  prefs:Preferences; save:(value:Preferences)=>Promise<void>; close:()=>void; machine:Machine
  busy:boolean; mac:boolean; updates:UpdateState; setUpdates:(state:UpdateState)=>void
  updated:(message:string)=>void; imported:(run:RunInfo)=>void
}

function UpdateCard({state,busy,check,install,restart,open}:{
  state:UpdateState; busy:boolean; check:()=>void; install:()=>void; restart:()=>void; open:()=>void
}) {
  const {phase,checkedAt,candidate,running,selected,packaged}=state
  const message={
    idle:running.channel===selected?'Ready to check for updates':'Check for updates to switch channels',
    checking:'Checking '+channels[selected]+'…',current:'You’re up to date',
    available:channels[selected]+' '+candidate?.version+' is available',
    installing:'Downloading and verifying the release…',
    ready:'Restart to use '+channels[selected]+' '+candidate?.version,
    error:'Could not check or install the update'
  }[phase]
  const Icon=phase==='error'?CircleAlert:phase==='current'||phase==='ready'?CheckCircle2:RefreshCw
  return <div className={'release-card '+phase}>
    <div className="row"><Icon size={17}/><strong role="status">{message}</strong></div>
    {state.error && <div className="hint red" role="alert">{state.error}</div>}
    {phase==='available' && !packaged && <p className="hint">Run the Benchline installer from GitHub Releases to enable in-app updates.</p>}
    {phase==='available' && busy && <p className="hint">Finish the current run before installing.</p>}
    {phase==='ready' && <p className="hint">Your tasks and history will reopen after restart. You can also close and reopen Benchline later.</p>}
    {checkedAt && <p className="hint">Last checked {dateTime(checkedAt,true)} · {state.source==='github'?'GitHub Releases':'Local release folder'}</p>}
    <div className="row">
      {phase==='ready' ? <Button icon={RefreshCw} look="primary" onClick={restart} disabled={busy}>Restart now</Button> :
        <>
          {phase==='available' && packaged && <Button look="primary" icon={Download} onClick={install} disabled={busy}>Install update</Button>}
          <Button disabled={phase==='checking'||phase==='installing'} onClick={check}>
            {phase==='error'?'Try again':phase==='available'?'Check again':'Check for updates'}
          </Button>
        </>}
      <Button size="sm" look="quiet" onClick={open} icon={ExternalLink}>GitHub Releases</Button>
    </div>
  </div>
}

export function Settings({initialTab,prefs,save,close,machine,busy,mac,updates,setUpdates,updated,imported}:Props) {
  const [value,set]=useState(prefs)
  const [tab,show]=useState<Tab>(initialTab)
  const [error,fail]=useState('')
  const [status,say]=useState('')
  const [working,wait]=useState(false)
  const [confirmation,review]=useState<Confirmation>()
  const [lines,log]=useState<LogEntry[]>([])
  const [preview,setPreview]=useState<UpdateState>()
  const patch=(next:Partial<Preferences>)=>{set({...value,...next});fail('');say('')}
  const ready=()=>{ if (!working) close() }
  const navigate=(page:Tab)=>{fail('');say('');show(page)}
  const perform=async(job:()=>Promise<void>)=>{
    if (working) return
    wait(true);fail('');say('')
    try { await job() } catch(e) { fail(describeError(e).replace(/^Error invoking remote method '[^']+': Error: /,'')) }
    finally { wait(false) }
  }
  const logs=async()=>log(await api.diagnostics())
  useEffect(()=>{ if (tab==='logs') void logs().catch(e=>fail(describeError(e))) },[tab])
  useEffect(()=>()=>{void api.cancelUpdatePreview().catch(()=>{})},[])
  const commit=()=>perform(async()=>{
    const invalid=optionsError(value.defaults)
    if (invalid) {show('defaults'); fail(invalid); return}
    const problem=shortcutError(value.shortcuts)
    if (problem) {show('keys'); fail(problem); return}
    await save(value)
    close()
  })
  const cancel=()=>{
    if (working) return
    if (confirmation && confirmation.type!=='reset') void api.cancelImport(confirmation.review.token).catch(e=>fail(describeError(e)))
    review(undefined)
  }
  const confirm=()=>perform(async()=>{
    if (!confirmation) return
    if (confirmation.type==='reset') {
      const next=defaultPreferences()
      await save(next)
      set(next)
      say('Default preferences restored.')
    } else if (confirmation.type==='restore') {
      await api.restoreBackup(confirmation.review.token)
      location.reload()
    } else {
      const result=await api.importReport(confirmation.review.token)
      imported(result)
      updated('Run added to history')
    }
    review(undefined)
  })
  const updatePrefs=async()=>{
    const {channel,autoCheck,notifyUpdates}=value
    if (channel!==prefs.channel || autoCheck!==prefs.autoCheck || notifyUpdates!==prefs.notifyUpdates)
      await save({...prefs,channel,autoCheck,notifyUpdates})
  }
  const running=updates.running
  const switching=value.channel!==running.channel
  const previewChannel=(channel:Preferences['channel'])=>{
    const pending:UpdateState={running,selected:channel,phase:'checking',packaged:updates.packaged,source:updates.source}
    setPreview(pending)
    // A later selection can finish first, even when returning to the same channel.
    const showResult=(result:UpdateState)=>setPreview(current=>current===pending?result:current)
    void api.checkUpdates(channel).then(showResult,e=>showResult({...pending,phase:'error',error:describeError(e)}))
  }
  const previewing=updates.selected!==value.channel && preview?.selected===value.channel
  const release=previewing ? preview : updates
  const check=()=>previewing ? previewChannel(value.channel) : perform(async()=>{
    await updatePrefs()
    setUpdates(await api.checkUpdates())
  })
  const disabled=busy||working
  return <Modal width={838} className="settings-dialog" title="Settings" close={ready}
    footer={<>{!error && <Button look="quiet" icon={RotateCcw} disabled={working} onClick={()=>review({type:'reset'})}>Reset preferences</Button>}
      {status && !error && <span className="good hint" role="status">{status}</span>}
      <DialogActions close={ready} title="Save changes" error={confirmation?'':error} disabled={working} confirm={commit}/></>}>
    <div className="settings-grid">
      <nav aria-label="Settings sections">
        {panels.map(([key,name,Icon])=><button key={key} aria-pressed={tab===key} onClick={()=>navigate(key)} disabled={working}>
          <Icon size={16}/>{name}{key==='updates' && ['available','ready'].includes(release.phase) && <i/>}</button>)}
        <div className="grow"/>
        <div className="settings-brand"><Logo/><div><strong>Benchline</strong><div>{channels[running.channel]} · {running.version}</div></div></div>
      </nav>
      <div key={tab} className="modal-body form settings-content" aria-busy={working}>
        <h2>{panels.find(p=>p[0]===tab)?.[1]}</h2>
        {tab==='general' && <>
          <Field title="Appearance"><Select label="Appearance" options={{dark:'Dark',light:'Light',system:'Match system'}} value={value.theme} set={theme=>patch({theme})}/></Field>
          <SwitchRow label="Compact layout" info="Reduce spacing in the task view and result tables." value={value.compact} set={compact=>patch({compact})}/>
          <SwitchRow label="Live system usage" info="Show local CPU and memory usage in the sidebar." value={value.showSystem} set={showSystem=>patch({showSystem})}/>
          <div className="group-heading">Notifications</div>
          <SwitchRow label="Completed runs" info="Show a message when a run finishes or stops." value={value.notifyComplete} set={notifyComplete=>patch({notifyComplete})}/>
          <SwitchRow label="Runs with errors" info="Show a failure summary. Individual errors always stay visible in the run." value={value.notifyErrors} set={notifyErrors=>patch({notifyErrors})}/>
        </>}
        {tab==='defaults' && <>
          <p className="hint">These defaults apply to new tasks and inherited settings. Open a task’s configuration to review or remove its overrides.</p>
          <RunOptions value={value.defaults} set={defaults=>patch({defaults})}/>
          <SwitchRow label="Save output previews" info="Save up to 4 KiB per output. Failed checks may still include snippets." value={value.savePreviews} set={savePreviews=>patch({savePreviews})}/>
        </>}
        {tab==='keys' && <>
          <p className="hint">Select a shortcut and press a new combination with {mac?'⌘ or Option':'Ctrl or Alt'}. Use the reset arrow to restore one shortcut.</p>
          <div className="key-list">{shortcutIds.map(key=><div key={key}>
            <label htmlFor={'key-'+key}>{shortcutNames[key]}</label>
            <input id={'key-'+key} readOnly value={displayShortcut(value.shortcuts[key],mac)} onKeyDown={e=>{
              if (e.key==='Escape'||e.key==='Tab') return
              e.preventDefault()
              const binding=shortcutFromKey(e)
              if (binding) patch({shortcuts:{...value.shortcuts,[key]:binding}})
              else if (!['Control','Alt','Shift','Meta'].includes(e.key)) fail('Hold '+(mac?'⌘ or Option':'Ctrl or Alt')+' and press another key.')
            }}/>
            <IconButton icon={RotateCcw} label={'Reset '+shortcutNames[key]} size={14}
              onClick={()=>patch({shortcuts:{...value.shortcuts,[key]:defaultPreferences().shortcuts[key]}})}/>
          </div>)}</div>
          {shortcutError(value.shortcuts) && !error && <p className="hint red" role="alert">{shortcutError(value.shortcuts)}</p>}
        </>}
        {tab==='updates' && <>
          <div className="version-line"><strong>Running {channels[running.channel]} {running.version}</strong>
            {switching && <span>Switch to {channels[value.channel]} pending</span>}</div>
          <Field title="Release channel" hint={value.channel==='nightly'?'Nightly includes pre-release changes and may be less stable.':'Stable receives tested public releases.'}>
            <Select label="Release channel" options={channels} value={value.channel} set={channel=>{
              patch({channel})
              previewChannel(channel)
            }} disabled={working||updates.phase==='installing'}/>
          </Field>
          <UpdateCard state={release} busy={disabled} check={check}
            install={()=>perform(async()=>{await updatePrefs();setUpdates(await api.installUpdate())})}
            restart={()=>perform(()=>api.restart())} open={()=>perform(()=>api.openReleases())}/>
          <SwitchRow label="Automatic update checks" info="Check GitHub on startup and every six hours while idle." value={value.autoCheck} set={autoCheck=>patch({autoCheck})}/>
          <SwitchRow label="Update notifications" info="Show available updates in the workspace title bar." value={value.notifyUpdates} set={notifyUpdates=>patch({notifyUpdates})}/>
        </>}
        {tab==='data' && <>
          <p className="hint">A workspace backup includes tasks, preferences, history, session layout and retained output files. Commands, environment values and results are stored in plain text. Keep backups private.</p>
          <div className="data-commands">
            <Button icon={ArrowUpFromLine} disabled={disabled} onClick={()=>perform(async()=>{
              if (await api.backup()) say('Workspace backup saved.')
            })}>Back up workspace</Button>
            <Button icon={ArrowDownToLine} disabled={disabled} onClick={()=>perform(async()=>{
              const info=await api.previewBackup()
              if (info) review({type:'restore',review:info})
            })}>Restore workspace</Button>
          </div>
          <div className="group-heading">Run history</div>
          <p className="hint">Import a JSON report as a separate run. Benchline keeps its original measurements and settings. Use a workspace backup for full output files.</p>
          <div><Button icon={FileJson} disabled={disabled} onClick={()=>perform(async()=>{
            const info=await api.previewReport()
            if (info) review({type:'report',review:info})
          })}>Import run report</Button></div>
          {busy && <p className="note">Finish the current benchmark to back up or import data.</p>}
          <div><Button icon={FolderOpen} look="quiet" onClick={()=>perform(()=>api.openFolder('data'))}>Open local data folder</Button></div>
        </>}
        {tab==='logs' && <>
          <p className="hint">The last 250 app events stay on this device. Commands, paths, credentials and output are excluded. Export only what you want to share.</p>
          <div className="row"><Button icon={Download} disabled={working||!lines.length} onClick={()=>perform(async()=>{
            if (await api.exportDiagnostics()) say('Diagnostic log saved.')
          })}>Export log</Button><Button icon={RefreshCw} look="quiet" onClick={()=>perform(logs)}>Refresh</Button></div>
          <div className="diagnostic-log" role="log" tabIndex={0} aria-label="Local events">
            {!lines.length && 'No events yet.'}
            {lines.map(({at,event,detail},i)=><div key={i}><time title={new Date(at).toISOString()}>{dateTime(at,true)}</time><div>{event}{detail && <span className="red">{detail}</span>}</div></div>)}
          </div>
        </>}
        {tab==='system' && <>
          <div className="about"><Logo/>Benchline <span>{channels[running.channel]} · v{machine.version}</span></div>
          <dl>{[['Platform',machine.platform+' · '+machine.arch],['Processor',machine.cpu],['Logical cores',machine.cores],['Memory',amount(machine.ram)],['Native metrics',machine.native?'Available':'Unavailable']].map(([k,v])=>
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <p className="hint">Tasks run with your user permissions. Benchline stores results locally and sends no analytics or crash reports. Update checks contact GitHub.</p>
        </>}
      </div>
    </div>
    {confirmation && <Modal width={510} close={cancel} title={confirmation.type==='restore'?'Restore this workspace?':confirmation.type==='reset'?'Reset preferences?':'Import this run?'}
      footer={<DialogActions disabled={working} close={cancel} confirm={confirm} error={error} danger={confirmation.type!=='report'}
        title={confirmation.type==='restore'?'Replace workspace':confirmation.type==='reset'?'Restore defaults':'Add to history'}/>}>
      <div className="modal-body form prose">
        {confirmation.type==='reset' && <p>This resets appearance, shortcuts, task defaults, notifications and the selected update channel. Your tasks, overrides, history and output files will stay here.</p>}
        {confirmation.type==='restore' && <>
          <strong>{label(confirmation.review.tasks,'task')} · {label(confirmation.review.runs,'run')} · {label(confirmation.review.outputs,'output file')} · {amount(confirmation.review.bytes)}</strong>
          <p>Benchline will replace the current workspace and reopen it. A recovery copy of the previous workspace will stay beside your data folder. Only restore backups you trust. Review commands before running them.</p>
        </>}
        {confirmation.type==='report' && <>
          <strong>{confirmation.review.name}</strong>
          <p>{label(confirmation.review.samples,'sample')} · {label(confirmation.review.failures,'failure')}</p>
          <p>Benchline will add this run without executing its commands. Review them before rerunning.</p>
          {confirmation.review.retained && <p className="hint">Retained files are separate from this report. Saved previews and hashes are included.</p>}
        </>}
      </div>
    </Modal>}
  </Modal>
}
