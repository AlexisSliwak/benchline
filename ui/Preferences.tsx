import { useEffect, useLayoutEffect, useState } from 'react'
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Copy, FileJson, FolderOpen, Pencil, RotateCcw, Undo2 } from 'lucide-react'
import { describeError, type Machine, type Preferences, type RunInfo, type Task } from '../shared/model'
import { defaultPreferences, displayShortcut, optionKeys, shortcutError, shortcutFromKey, shortcutIds, shortcutNames, type Action } from '../shared/preferences'
import { changedRelease, channels, matchesBuild, type BackupReview, type Build, type ReportReview, type UpdateState } from '../shared/services'
import { same } from '../shared/taskChanges'
import { optionsError } from '../shared/validate'
import { api, amount, Button, DialogActions, Field, IconButton, Logo, Modal, Select } from './kit'
import { RunOptions, SwitchRow } from './Editors'
import { BackgroundUpdates, DownloadWarning, UpdateCard, updateSource, WhatsNew } from './Updates'
import { optionNames, panels, useSettingsSearch, type SettingsTab as Tab } from './SettingsSearch'
import { TaskDefaultsReview } from './TaskDefaultsReview'
import { DiagnosticEvents } from './DiagnosticEvents'
import { ImportReview, RestoreReview, WorkspaceOverview } from './TransferReview'

type Confirmation = {type:'reset'} | {type:'restore'; review:BackupReview} | {type:'report'; review:ReportReview}
const initial=defaultPreferences()
type Props = {
  initialTab:Tab; tasks:Task[]; history:RunInfo[]
  pendingSave?:'saving'|'failed'
  prefs:Preferences; save:(value:Preferences)=>Promise<void>; close:()=>void; machine:Machine
  previewAppearance?:(appearance:Pick<Preferences,'theme'|'compact'> | undefined)=>void
  busy:boolean; mac:boolean; updates:UpdateState
  updated:(message:string)=>void; imported:(run:RunInfo)=>void
}

function sections({theme,compact,showSystem,notifyComplete,notifyErrors,defaults,savePreviews,shortcuts,
  channel,updateChoice,autoCheck,autoDownload,notifyUpdates}:Preferences):Record<Tab,Partial<Preferences>> {
  return {
    general:{theme,compact,showSystem,notifyComplete,notifyErrors},
    defaults:{defaults,savePreviews},keys:{shortcuts},
    updates:{channel,updateChoice,autoCheck,autoDownload,notifyUpdates},
    data:{},logs:{},system:{}
  }
}

function SystemDetails({machine,updates}:Pick<Props,'machine'|'updates'>) {
  const [result,report]=useState<'copied'|'manual'>()
  const build=channels[updates.running.channel]+' · v'+machine.version
  const rows=[
    ['Platform',machine.platform+' · '+machine.arch],['Processor',machine.cpu],
    ['Logical cores',machine.cores],['Memory',amount(machine.ram)],['Native metrics',machine.native?'Available':'Unavailable']
  ]
  const text=['Benchline '+build,...rows.map(row=>row.join(' · '))].join('\n')
  const copy=async()=>{
    try {await api.copyText(text);report('copied')}
    catch {report('manual')}
  }
  return <>
    <div className="about"><Logo/>Benchline <span>{build}</span></div>
    <dl className="system-details">{rows.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    <div className="row">
      <Button size="sm" icon={Copy} onClick={copy}>Copy system details</Button>
      {result && <span role="status" className="hint">{result==='copied'?'System details copied.':'Clipboard unavailable. Select and copy the text below.'}</span>}
    </div>
    {result==='manual' && <textarea readOnly className="mono" aria-label="System details to copy" rows={6}
      onFocus={e=>e.currentTarget.select()} value={text}/>}
    <p className="hint">Tasks run with your user permissions. Benchline stores results locally and sends no analytics or crash reports. Update checks use {updateSource(updates)}.</p>
  </>
}

export function Settings({initialTab,prefs,tasks,history,save,close,previewAppearance,pendingSave,machine,busy,mac,updates,updated,imported}:Props) {
  const [value,set]=useState(prefs)
  const [tab,show]=useState<Tab>(initialTab)
  const [error,fail]=useState('')
  const [status,say]=useState('')
  const [working,wait]=useState(false)
  const [transfer,setTransfer]=useState('')
  const [confirmation,review]=useState<Confirmation>()
  const [exit,requestExit]=useState<'later'|Build>()
  const [preview,setPreview]=useState<UpdateState>()
  const [lastKeys,remember]=useState(prefs.shortcuts)
  const original=sections(prefs), draft=sections(value)
  const changed=panels.filter(([key])=>!same(original[key],draft[key])).map(([key])=>key)
  const changedNames=panels.filter(([key])=>changed.includes(key)).map(([,name])=>name).join(', ')
  const patch=(next:Partial<Preferences>)=>{
    if (next.shortcuts && !shortcutError(next.shortcuts)) remember(next.shortcuts)
    set({...value,...next});fail('');say('')
  }
  useLayoutEffect(()=>{
    if (!previewAppearance || (value.theme===prefs.theme && value.compact===prefs.compact)) return
    previewAppearance({theme:value.theme,compact:value.compact})
    return ()=>previewAppearance(undefined)
  },[previewAppearance,value.theme,value.compact,prefs.theme,prefs.compact])
  const ready=()=>{ if (!working) close() }
  const navigate=(page:Tab)=>{fail('');say('');show(page)}
  const search=useSettingsSearch(prefs,value,mac,working,navigate)
  const cancelPreview=()=>{
    if (!preview) return
    setPreview(undefined)
    void api.cancelUpdatePreview().catch(e=>fail(describeError(e)))
  }
  const revert=()=>{
    patch(original[tab])
    if (tab==='updates') cancelPreview()
    search.panel.current?.querySelector('h2')?.focus()
  }
  const keyError=shortcutError(value.shortcuts)
  // Only offer an exchange if returning this action's old binding would resolve the conflict.
  const edited=keyError && shortcutIds.find(id=>lastKeys[id]!==value.shortcuts[id] &&
    !shortcutError({...value.shortcuts,[id]:lastKeys[id]}))
  const conflict=(id:Action)=>shortcutIds.find(other=>other!==id && value.shortcuts[id]===value.shortcuts[other])
  const other=edited && conflict(edited)
  const perform=async(job:()=>Promise<void>,stage='')=>{
    if (working) return
    wait(true);fail('');say('');setTransfer(stage)
    try { await job() } catch(e) { fail(describeError(e)) }
    finally { wait(false);setTransfer('') }
  }
  useEffect(()=>()=>{void api.cancelUpdatePreview().catch(()=>{})},[])
  const commit=(restart?:Build)=>perform(async()=>{
    if (restart && (release.phase!=='ready' || !matchesBuild(restart,release.candidate))) throw Error(changedRelease)
    const invalid=optionsError(value.defaults)
    if (invalid) {
      // Validate one edit at a time with the shared rules to find the offending field.
      const option=optionKeys.find(key=>optionsError({...prefs.defaults,[key]:value.defaults[key]})===invalid)
      search.choose({tab:'defaults',name:option ? optionNames[option] : 'Task overrides'})
      fail(invalid)
      return
    }
    if (keyError) {
      const key=edited || shortcutIds.find(key=>conflict(key)) || shortcutIds.find(key=>value.shortcuts[key]!==lastKeys[key])
      search.choose({tab:'keys',name:'Shortcuts',target:key?'#key-'+key:undefined})
      fail(keyError)
      return
    }
    if (restart || changed.length) await save(value)
    if (restart) await api.restart(restart)
    else close()
  })
  const finishUpdate=(action:'later'|'restart')=>{
    const reviewed=action==='later' ? 'later' : release.candidate
    if (!reviewed) return fail(changedRelease)
    if (changed.length) requestExit(reviewed)
    else if (reviewed!=='later') void commit(reviewed)
    else ready()
  }
  const cancel=()=>{
    if (working) return
    if (confirmation && confirmation.type!=='reset') void api.cancelImport(confirmation.review.token).catch(e=>fail(describeError(e)))
    review(undefined)
  }
  const confirm=()=>perform(async()=>{
    if (!confirmation) return
    if (confirmation.type==='reset') {
      const next={...initial,updateChoice:prefs.updateChoice}
      await save(next)
      set(next)
      remember(next.shortcuts)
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
    const reviewed=release.candidate
    if (!reviewed) throw Error(changedRelease)
    if (value.channel!==prefs.channel) await save({...prefs,channel:value.channel})
    // The update event stream owns progress. The transfer outlives this dialog.
    void api.installUpdate(reviewed).catch(e=>fail(describeError(e)))
  })
  const disabled=busy||working
  return <Modal width={838} className={value.compact?'settings-dialog settings-compact':'settings-dialog'} title="Settings" close={ready} navigation={<>
    {search.edits(changed.length)}
    {search.field}</>}
    footer={transfer ? <><span role="status">{transfer}</span><span className="grow"/>
        <Button onClick={()=>void api.cancelTransfer().catch(e=>fail(describeError(e)))}>Cancel transfer</Button></> :
      <>{!error && <Button look="quiet" icon={RotateCcw} disabled={working} onClick={()=>review({type:'reset'})}>Reset preferences</Button>}
      {status && !error && <span className="good hint" role="status">{status}</span>}
      <DialogActions close={ready} title="Save changes" error={confirmation?'':error} disabled={working} confirm={()=>commit()}/></>}>
    <div className="settings-grid">
      <nav aria-label="Settings sections">
        {panels.map(([key,name,Icon])=><button key={key} aria-pressed={!search.matches && tab===key} onClick={()=>{search.clear();navigate(key)}} disabled={working}
          aria-description={changed.includes(key)?'Unsaved changes':undefined}>
          <Icon size={16}/>{name}
          {changed.includes(key) && <Pencil className="settings-edited" size={13} aria-hidden/>}
          {key==='updates' && ['available','ready'].includes(release.phase) && <i/>}</button>)}
        <div className="grow"/>
        <div className="settings-brand"><Logo/><div><strong>Benchline</strong><div>{channels[running.channel]} · {running.version}</div></div></div>
      </nav>
      {search.matches}
      <div key={tab} ref={search.panel} hidden={!!search.matches} className="modal-body form settings-content" aria-busy={working}>
        <div className="settings-section">
          <h2 tabIndex={-1}>{panels.find(p=>p[0]===tab)?.[1]}</h2>
          {changed.includes(tab) && <Button size="sm" look="quiet" icon={Undo2} disabled={working} onClick={revert}>Revert section</Button>}
        </div>
        {tab==='general' && <>
          <Field title="Appearance" hint="Preview the theme and spacing here. Cancel restores your saved appearance.">
            <Select label="Appearance" options={{dark:'Dark',light:'Light',system:'Match system'}} value={value.theme} set={theme=>patch({theme})}/>
          </Field>
          <SwitchRow label="Compact layout" info="Reduce spacing here, in tasks and in result tables." value={value.compact} set={compact=>patch({compact})}/>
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
          <p className="hint">Select a shortcut and press a new combination with {mac?'⌘ or Option':'Ctrl or Alt'}. The reset arrow restores one default.</p>
          {keyError && !edited && error!==keyError && <p className="hint red" role="alert">{keyError}</p>}
          <div className="key-list">{shortcutIds.map(key=><div key={key}>
            <div className="key-name"><label htmlFor={'key-'+key}>{shortcutNames[key]}</label>
              {value.shortcuts[key]!==initial.shortcuts[key] && <span className="hint">Default · {displayShortcut(initial.shortcuts[key],mac)}</span>}
            </div>
            <input id={'key-'+key} readOnly value={displayShortcut(value.shortcuts[key],mac)}
              aria-invalid={!!conflict(key) || (key===edited && !!keyError) || undefined} onKeyDown={e=>{
              if (e.key==='Escape'||e.key==='Tab') return
              e.preventDefault()
              const binding=shortcutFromKey(e)
              if (binding) patch({shortcuts:{...value.shortcuts,[key]:binding}})
              else if (!['Control','Alt','Shift','Meta'].includes(e.key)) fail('Hold '+(mac?'⌘ or Option':'Ctrl or Alt')+' and press another key.')
            }}/>
            <IconButton icon={RotateCcw} label={'Reset '+shortcutNames[key]} size={14}
              disabled={value.shortcuts[key]===initial.shortcuts[key] || working}
              onClick={()=>{
                patch({shortcuts:{...value.shortcuts,[key]:initial.shortcuts[key]}})
                document.getElementById('key-'+key)?.focus()
              }}/>
            {key===edited && keyError && <div className="key-problem">
              {error!==keyError && <p className="hint red" role="alert">{keyError}</p>}
              <div className="row">
                {other && <Button size="sm" icon={ArrowLeftRight} onClick={()=>{
                  patch({shortcuts:{...value.shortcuts,[other]:lastKeys[key]}})
                  document.getElementById('key-'+key)?.focus()
                }}>Swap shortcuts</Button>}
                <Button size="sm" icon={Undo2} onClick={()=>{
                  patch({shortcuts:{...value.shortcuts,[key]:lastKeys[key]}})
                  document.getElementById('key-'+key)?.focus()
                }}>Undo key change</Button>
                {other && <span className="hint">{shortcutNames[other]} will use <kbd>{displayShortcut(lastKeys[key],mac)}</kbd></span>}
              </div>
            </div>}
          </div>)}</div>
          <div className="row"><Button size="sm" icon={RotateCcw} data-reset-keys
            disabled={working || same(value.shortcuts,initial.shortcuts)}
            onClick={()=>{
              patch({shortcuts:initial.shortcuts})
              search.panel.current?.querySelector('h2')?.focus()
            }}>Restore default shortcuts</Button></div>
        </>}
        {tab==='updates' && <>
          <div className="version-line"><strong>Running {channels[running.channel]} {running.version}</strong>
            {switching && <span>Switch to {channels[value.channel]} pending</span>}</div>
          <WhatsNew build={running}/>
          <Field title="Release channel" hint={<>Choosing a channel checks it immediately. {value.channel==='nightly'?'Nightly includes pre-release changes and may be less stable.':'Stable receives tested public releases.'}</>}>
            <Select label="Release channel" options={channels} value={value.channel} set={channel=>{
              patch({channel})
              previewChannel(channel)
            }} disabled={working||updates.phase==='installing'}/>
          </Field>
          {value.channel!==prefs.channel && <div className="channel-preview hint">
            <p>Saved channel · {channels[prefs.channel]}. {release.packaged && release.phase==='available' && !release.installerOnly &&
              'Download update saves the new channel immediately. Other edits wait for Save changes.'}</p>
            <DownloadWarning state={updates} channel={value.channel}/>
            <button className="link" disabled={working} onClick={()=>{
              patch({channel:prefs.channel})
              cancelPreview()
              search.panel.current?.querySelector<HTMLSelectElement>('[aria-label="Release channel"]')?.focus()
            }}>Undo channel change</button>
          </div>}
          <UpdateCard state={release} busy={busy} working={working} check={check} install={install}
            cancel={()=>perform(()=>api.cancelDownload())} restart={()=>finishUpdate('restart')} later={()=>finishUpdate('later')}
            open={()=>perform(()=>api.openReleases())} installer={name=>perform(()=>api.openInstaller(name))}/>
          {updates.packaged && <BackgroundUpdates saved={prefs} draft={value}/>}
          <SwitchRow label="Automatic update checks" disabled={!updates.packaged||working}
            info={updates.packaged?'Check '+updateSource(updates)+' at launch and every six hours while idle.':'Development builds check only when you ask.'}
            value={value.autoCheck} set={autoCheck=>patch({updateChoice:true,autoCheck,autoDownload:autoCheck && value.autoDownload})}/>
          <SwitchRow label="Automatic downloads" disabled={!updates.packaged||!value.autoCheck||working}
            info={value.autoCheck?'Download and verify updates found during automatic checks. You choose when to restart.':'Turn on automatic checks to allow background downloads.'}
            value={value.autoDownload} set={autoDownload=>patch({autoDownload})}/>
          <SwitchRow label="Update notifications" info="Show updates in the workspace title bar. You can always review them here." value={value.notifyUpdates} set={notifyUpdates=>patch({notifyUpdates})}/>
        </>}
        {tab==='data' && <>
          {!!changed.length && <p className="hint">Backups use saved preferences. Your changes in {changedNames} are still unsaved.</p>}
          <WorkspaceOverview tasks={tasks.length} history={history}/>
          {pendingSave && <p className="hint" role="status">{pendingSave==='saving' ? 'Saving workspace changes…' :
            'Workspace edits are still in memory. Close Settings and choose Retry saving before backing up or restoring.'}</p>}
          <div className="data-commands">
            <Button icon={ArrowUpFromLine} disabled={disabled || !!pendingSave} onClick={()=>perform(async()=>{
              say(await api.backup()?'Workspace backup saved.':'Backup canceled.')
            },'Writing workspace backup…')}>Back up workspace</Button>
            <Button icon={ArrowDownToLine} disabled={disabled || !!pendingSave} onClick={()=>perform(async()=>{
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
        {tab==='system' && <SystemDetails machine={machine} updates={updates}/>}
      </div>
    </div>
    {exit && <Modal width={460} close={()=>requestExit(undefined)} title="Save changes to Settings?"
      footer={<DialogActions close={()=>requestExit(undefined)} title={exit==='later'?'Save and close':'Save and restart'}
        confirm={()=>{requestExit(undefined);void commit(exit==='later' ? undefined : exit)}}/>}>
      <div className="modal-body prose">You have unsaved changes in {changedNames}.
        {exit!=='later' && <> Restarting will use {channels[exit.channel]} {exit.version}.</>}
        Cancel to review them or revert a section first.</div>
    </Modal>}
    {confirmation && <Modal width={510} close={cancel} title={confirmation.type==='restore'?'Restore this workspace?':confirmation.type==='reset'?'Reset preferences?':'Import this run?'}
      footer={<DialogActions disabled={working} close={cancel} confirm={confirm} error={error} danger={confirmation.type!=='report'}
        title={confirmation.type==='restore'?'Replace workspace':confirmation.type==='reset'?'Restore defaults':'Add to history'}/>}>
      <div className="modal-body form prose">
        {!!changed.length && <p>This will discard your unsaved changes in {changedNames}.</p>}
        {confirmation.type!=='report' && <DownloadWarning state={updates}
          channel={confirmation.type==='reset'?initial.channel:confirmation.review.channel}/>}
        {confirmation.type==='reset' && <>
          <p>This resets appearance, shortcuts, task defaults and notifications, returns to Stable, and turns off automatic checks and downloads. Your tasks, overrides, history and output files will stay here.</p>
          {!prefs.savePreviews && <p>This turns output previews back on for new tasks and tasks that follow this default.</p>}
          <TaskDefaultsReview tasks={tasks} saved={prefs} draft={initial}/>
        </>}
        {confirmation.type==='restore' && <RestoreReview review={confirmation.review} history={history} tasks={tasks.length} prefs={prefs}/>}
        {confirmation.type==='report' && <ImportReview review={confirmation.review} history={history}/>}
      </div>
    </Modal>}
  </Modal>
}
