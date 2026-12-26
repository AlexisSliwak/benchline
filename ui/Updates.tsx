import { useState } from 'react'
import { CheckCircle2, CircleAlert, Download, ExternalLink, FolderOpen, RefreshCw } from 'lucide-react'
import { describeError } from '../shared/model'
import { channels, type Build, type UpdateState } from '../shared/services'
import { releaseNotes } from '../shared/releaseNotes'
import { amount, Button, dateTime, Modal } from './kit'

export const updateSource=(state:UpdateState)=>state.source==='github'?'GitHub Releases':'the local release folder'

export function UpdateConsent({state,choose}:{state:UpdateState; choose:(value:boolean)=>Promise<void>}) {
  const [saving,setSaving]=useState(false)
  const [error,fail]=useState('')
  async function answer(allow:boolean) {
    if (saving) return
    setSaving(true)
    try { await choose(allow) }
    catch(e) { fail(describeError(e)); setSaving(false) }
  }
  return <Modal width={480} title="Check for updates automatically?" close={()=>answer(false)}
    footer={<><span className="grow"/><Button disabled={saving} onClick={()=>answer(false)}>No thanks</Button>
      <Button disabled={saving} look="primary" onClick={()=>answer(true)}>Allow checks</Button></>}>
    <div className="modal-body prose form">
      <p>Benchline can check {updateSource(state)} for {channels[state.selected]} releases at launch and every six hours while the app is idle.</p>
      <p>Downloads require separate permission. You can check manually or change your choice in Settings → Updates.</p>
      {error && <p className="red" role="alert">{error}</p>}
    </div>
  </Modal>
}

export function WhatsNew({build,offered,notes}:{build:Build; offered?:boolean; notes?:string}) {
  return <details className="release-notes">
    <summary>What’s New in {channels[build.channel]} {build.version}</summary>
    {offered ? <p>{notes || 'The publisher did not include notes for this release.'}</p> :
      <ul>{releaseNotes.map(line=><li key={line}>{line}</li>)}</ul>}
  </details>
}

function downloadDetail({received,total}:NonNullable<UpdateState['progress']>) {
  const size=amount(received)
  if (!total) return size+' downloaded'
  const expected=amount(total)
  const bytes=received<total && size===expected ? amount(total-received)+' remaining' : size+' of '+expected
  const percent=Math.floor(received*100/total)
  return (received && !percent ? '<1' : percent)+'% · '+bytes
}

export function UpdateCard({state,busy,working,check,install,cancel,restart,later,open,installer}:{
  state:UpdateState; busy:boolean; working:boolean; check:()=>void; install:()=>void; cancel:()=>void
  restart:()=>void; later:()=>void; open:()=>void; installer:(name:string)=>void
}) {
  const {phase,checkedAt,candidate,packaged,selected,running,source,installerOnly}=state
  const message={
    idle:running.channel===selected?'Ready to check for updates':'Check for updates to switch channels',
    checking:'Checking '+channels[selected]+'…',current:'You’re up to date',
    available:channels[selected]+' '+candidate?.version+' is available',
    installing:state.verifying?'Verifying the update…':'Downloading '+candidate?.version+'…',
    ready:'Ready to use '+channels[selected]+' '+candidate?.version,
    error:candidate?'Could not prepare the update':'Could not check for updates'
  }[phase]
  const Icon=phase==='error'?CircleAlert:phase==='current'||phase==='ready'?CheckCircle2:RefreshCw
  const manual=!packaged || installerOnly || phase==='error'
  const progress=phase==='installing' && !state.verifying ? state.progress : undefined
  const detail=progress && downloadDetail(progress)
  return <div className={'release-card '+phase}>
    <div className="row"><Icon size={17}/><strong role="status">{message}</strong>
      {detail && <><span className="grow"/><span className="hint">{detail}</span></>}
    </div>
    {progress?.total ? <progress aria-label="Update download" aria-valuetext={detail} value={progress.received} max={progress.total}/> : null}
    {state.error && <div className="hint red" role="alert">{state.error}</div>}
    {candidate && <WhatsNew key={candidate.version} build={candidate} offered notes={state.notes}/>}
    {phase==='available' && manual && <p className="hint">Close Benchline, then run the installer for your system.</p>}
    {busy && (phase==='ready'||phase==='available') && <p className="hint">Finish or stop the current run before updating.</p>}
    {phase==='installing' && <p className="hint">You can close Settings and keep working. Benchline will wait for you to restart.</p>}
    {phase==='ready' && <p className="hint">Choose Later to keep using this build, even after reopening. Your download stays here until you update or switch channels.</p>}
    {checkedAt && <p className="hint">Last checked {dateTime(checkedAt,true)} · {source==='github'?'GitHub Releases':'Local release folder'}</p>}
    {phase!=='installing' && phase!=='ready' && !!state.installers?.length &&
      <div className="row installer-links">{state.installers.map(name=>
        <Button key={name} look={manual?'primary':'quiet'} size="sm" icon={source==='folder'?FolderOpen:Download}
          disabled={working} onClick={()=>installer(name)} title={name}>
          {source==='folder'?'Show ':'Download '}{name.endsWith('.exe')?'Windows setup':name.endsWith('.deb')?'Debian / Ubuntu (.deb)':'Fedora (.rpm)'}
        </Button>)}</div>}
    <div className="row">
      {phase==='ready' ? <>
        <Button icon={RefreshCw} look="primary" onClick={restart} disabled={busy||working}>Update and Restart</Button>
        <Button onClick={later} disabled={working}>Later</Button>
        <Button disabled={working||state.refreshing} onClick={check}>{state.refreshing?'Checking…':'Check again'}</Button>
      </> : phase==='installing' ?
        <Button disabled={working||state.verifying} onClick={cancel}>Cancel download</Button> : <>
          {phase==='available' && !manual && <Button look="primary" icon={Download} onClick={install} disabled={busy||working}>Download update</Button>}
          <Button disabled={phase==='checking'||working} onClick={check}>
            {phase==='error'?'Try again':phase==='available'?'Check again':'Check for updates'}
          </Button>
        </>}
      <Button size="sm" look="quiet" onClick={open} icon={ExternalLink}>GitHub Releases</Button>
    </div>
  </div>
}
