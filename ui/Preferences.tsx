import { useEffect, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, FileJson, FolderOpen, RotateCcw } from 'lucide-react'
import { describeError, type Machine, type Preferences, type RunInfo, type Task } from '../shared/model'
import { defaultPreferences, displayShortcut, shortcutError, shortcutFromKey, shortcutIds, shortcutNames } from '../shared/preferences'
import { channels, type BackupReview, type ReportReview, type UpdateState } from '../shared/services'
import { optionsError } from '../shared/validate'
import { api, amount, Button, DialogActions, Field, IconButton, Logo, Modal, Select } from './kit'
import { RunOptions, SwitchRow } from './Editors'
import { UpdateCard, updateSource, WhatsNew } from './Updates'
import { panels, useSettingsSearch, type SettingsTab as Tab } from './SettingsSearch'
import { TaskDefaultsReview } from './TaskDefaultsReview'
import { DiagnosticEvents } from './DiagnosticEvents'
import { ImportReview, RestoreReview, WorkspaceOverview } from './TransferReview'

type Confirmation = {type:'reset'} | {type:'restore'; review:BackupReview} | {type:'report'; review:ReportReview}
type Props = {
  initialTab:Tab; tasks:Task[]; history:RunInfo[]
  prefs:Preferences; save:(value:Preferences)=>Promise<void>; close:()=>void; machine:Machine
  busy:boolean; mac:boolean; updates:UpdateState
  updated:(message:string)=>void; imported:(run:RunInfo)=>void
}

export function Settings({initialTab,prefs,tasks,history,save,close,machine,busy,mac,updates,updated,imported}:Props) {
  const [value,set]=useState(prefs)
  const [tab,show]=useState<Tab>(initialTab)
  const [error,fail]=useState('')
  const [status,say]=useState('')
  const [working,wait]=useState(false)
  const [transfer,setTransfer]=useState('')
  const [confirmation,review]=useState<Confirmation>()
  const [preview,setPreview]=useState<UpdateState>()
  const patch=(next:Partial<Preferences>)=>{set({...value,...next});fail('');say('')}
  const ready=()=>{ if (!working) close() }
  const navigate=(page:Tab)=>{fail('');say('');show(page)}
  const search=useSettingsSearch(value.shortcuts,mac,working,navigate)
  const perform=async(job:()=>Promise<void>,stage='')=>{
    if (working) return
    wait(true);fail('');say('');setTransfer(stage)
    try { await job() } catch(e) { fail(describeError(e)) }
    finally { wait(false);setTransfer('') }
  }
  useEffect(()=>()=>{void api.cancelUpdatePreview().catch(()=>{})},[])
  const commit=(restart=false)=>perform(async()=>{
    const invalid=optionsError(value.defaults)
    if (invalid) {search.clear(); show('defaults'); fail(invalid); return}
    const problem=shortcutError(value.shortcuts)
    if (problem) {search.clear(); show('keys'); fail(problem); return}
    if (restart || value!==prefs) await save(value)
    if (restart) await api.restart()
    else close()
  })
  const cancel=()=>{
    if (working) return
    if (confirmation && confirmation.type!=='reset') void api.cancelImport(confirmation.review.token).catch(e=>fail(describeError(e)))
    review(undefined)
  }
  const confirm=()=>perform(async()=>{
    if (!confirmation) return
    if (confirmation.type==='reset') {
      const next={...defaultPreferences(),updateChoice:prefs.updateChoice}
      await save(next)
      set(next)
      search.clear()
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
  const running=updates.running
  const switching=value.channel!==running.channel
  const previewChannel=(channel:Preferences['channel'])=>{
    const pending:UpdateState={running,selected:channel,phase:'checking',packaged:updates.packaged,source:updates.source}
    setPreview(pending)
    // A later selection can finish first, even when returning to the same channel.
    const showResult=(result:UpdateState)=>setPreview(current=>current===pending?result:current)
    void api.checkUpdates(channel).then(showResult,e=>showResult({...pending,phase:'error',error:describeError(e)}))
  }
  const previewing=updates.phase!=='installing' && updates.selected!==value.channel && preview?.selected===value.channel
  const release=previewing ? preview : updates
  const check=()=>{
    fail('')
    if (previewing) previewChannel(value.channel)
    else void api.checkUpdates().catch(e=>fail(describeError(e)))
  }
  const install=()=>perform(async()=>{
    if (value.channel!==prefs.channel) await save({...prefs,channel:value.channel})
    // The update event stream owns progress. The transfer outlives this dialog.
    void api.installUpdate().catch(e=>fail(describeError(e)))
  })
  const disabled=busy||working
  return <Modal width={838} className="settings-dialog" title="Settings" close={ready} navigation={search.field}
    footer={transfer ? <><span role="status">{transfer}</span><span className="grow"/>
        <Button onClick={()=>void api.cancelTransfer().catch(e=>fail(describeError(e)))}>Cancel transfer</Button></> :
      <>{!error && <Button look="quiet" icon={RotateCcw} disabled={working} onClick={()=>review({type:'reset'})}>Reset preferences</Button>}
      {status && !error && <span className="good hint" role="status">{status}</span>}
      <DialogActions close={ready} title="Save changes" error={confirmation?'':error} disabled={working} confirm={()=>commit()}/></>}>
    <div className="settings-grid">
      <nav aria-label="Settings sections">
        {panels.map(([key,name,Icon])=><button key={key} aria-pressed={!search.matches && tab===key} onClick={()=>{search.clear();navigate(key)}} disabled={working}>
          <Icon size={16}/>{name}{key==='updates' && ['available','ready'].includes(release.phase) && <i/>}</button>)}
        <div className="grow"/>
        <div className="settings-brand"><Logo/><div><strong>Benchline</strong><div>{channels[running.channel]} · {running.version}</div></div></div>
      </nav>
      {search.matches}
      <div key={tab} ref={search.panel} hidden={!!search.matches} className="modal-body form settings-content" aria-busy={working}>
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
          <p className="hint">These defaults apply to new tasks and to settings that existing tasks inherit.</p>
          <TaskDefaultsReview tasks={tasks} saved={prefs} draft={value}/>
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
          <WhatsNew build={running}/>
          <Field title="Release channel" hint={value.channel==='nightly'?'Nightly includes pre-release changes and may be less stable.':'Stable receives tested public releases.'}>
            <Select label="Release channel" options={channels} value={value.channel} set={channel=>{
              patch({channel})
              previewChannel(channel)
            }} disabled={working||updates.phase==='installing'}/>
          </Field>
          <UpdateCard state={release} busy={busy} working={working} check={check} install={install}
            cancel={()=>perform(()=>api.cancelDownload())} restart={()=>commit(true)} later={()=>commit()}
            open={()=>perform(()=>api.openReleases())} installer={name=>perform(()=>api.openInstaller(name))}/>
          <SwitchRow label="Automatic update checks" disabled={!updates.packaged||working}
            info={updates.packaged?'Check '+updateSource(updates)+' at launch and every six hours while idle.':'Development builds check only when you ask.'}
            value={value.autoCheck} set={autoCheck=>patch({updateChoice:true,autoCheck,autoDownload:autoCheck && value.autoDownload})}/>
          <SwitchRow label="Automatic downloads" disabled={!updates.packaged||!value.autoCheck||working}
            info={value.autoCheck?'Download and verify updates found during automatic checks. You choose when to restart.':'Turn on automatic checks to allow background downloads.'}
            value={value.autoDownload} set={autoDownload=>patch({autoDownload})}/>
          <SwitchRow label="Update notifications" info="Show updates in the workspace title bar. You can always review them here." value={value.notifyUpdates} set={notifyUpdates=>patch({notifyUpdates})}/>
        </>}
        {tab==='data' && <>
          <WorkspaceOverview tasks={tasks.length} history={history}/>
          <div className="data-commands">
            <Button icon={ArrowUpFromLine} disabled={disabled} onClick={()=>perform(async()=>{
              say(await api.backup()?'Workspace backup saved.':'Backup canceled.')
            },'Writing workspace backup…')}>Back up workspace</Button>
            <Button icon={ArrowDownToLine} disabled={disabled} onClick={()=>perform(async()=>{
              const info=await api.previewBackup()
              if (info) review({type:'restore',review:info})
              else say('Restore canceled.')
            },'Checking workspace backup…')}>Restore workspace</Button>
          </div>
          <div className="group-heading">Run history</div>
          <p className="hint">Import a JSON report as a separate run. Benchline keeps its original measurements and settings. Use a workspace backup for full output files.</p>
          <div><Button icon={FileJson} disabled={disabled} onClick={()=>perform(async()=>{
            const info=await api.previewReport()
            if (info) review({type:'report',review:info})
            else say('Import canceled.')
          },'Checking run report…')}>Import run report</Button></div>
          {busy && <p className="note">Finish the current benchmark to back up or import data.</p>}
          <div><Button icon={FolderOpen} look="quiet" onClick={()=>perform(()=>api.openFolder('data'))}>Open local data folder</Button></div>
        </>}
        {tab==='logs' && <DiagnosticEvents working={working} exportLog={()=>perform(async()=>{
          say(await api.exportDiagnostics()?'Diagnostic log saved.':'Log export canceled.')
        })}/>}
        {tab==='system' && <>
          <div className="about"><Logo/>Benchline <span>{channels[running.channel]} · v{machine.version}</span></div>
          <dl>{[['Platform',machine.platform+' · '+machine.arch],['Processor',machine.cpu],['Logical cores',machine.cores],['Memory',amount(machine.ram)],['Native metrics',machine.native?'Available':'Unavailable']].map(([k,v])=>
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <p className="hint">Tasks run with your user permissions. Benchline stores results locally and sends no analytics or crash reports. Update checks use {updateSource(updates)}.</p>
        </>}
      </div>
    </div>
    {confirmation && <Modal width={510} close={cancel} title={confirmation.type==='restore'?'Restore this workspace?':confirmation.type==='reset'?'Reset preferences?':'Import this run?'}
      footer={<DialogActions disabled={working} close={cancel} confirm={confirm} error={error} danger={confirmation.type!=='report'}
        title={confirmation.type==='restore'?'Replace workspace':confirmation.type==='reset'?'Restore defaults':'Add to history'}/>}>
      <div className="modal-body form prose">
        {confirmation.type==='reset' && <p>This resets appearance, shortcuts, task defaults and notifications, returns to Stable, and turns off automatic checks and downloads. Your tasks, overrides, history and output files will stay here.</p>}
        {confirmation.type==='restore' && <RestoreReview review={confirmation.review} history={history} tasks={tasks.length} channel={prefs.channel}/>}
        {confirmation.type==='report' && <ImportReview review={confirmation.review} history={history}/>}
      </div>
    </Modal>}
  </Modal>
}
