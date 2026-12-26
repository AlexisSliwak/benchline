// This module is also run by Windows setup under the bundled Node runtime.
// It must not depend on the renderer, installed updates or external packages.
import { lstat, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

const owner='.benchline-install'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const workspace=new RegExp('^(?:workspace(?:-previous-'+uuid+')?|incoming-[a-zA-Z0-9]{6})$')
const metadata=/^(?:workspace\.json(?:\.unreadable-\d+)?|view\.json|editor-draft\.json)$/
const run=/^runs\/[a-zA-Z0-9_-]{1,100}\/(config\.json|info\.json|samples\.ndjson)$/
const output=/^artifacts\/[a-zA-Z0-9_-]{1,100}\/[1-9]\d{0,4}\/(stdout|stderr|result|exit-code)$/
const reportStage=new RegExp('^\\.report-'+uuid+'$')
const temporary=new RegExp('\\.'+uuid+'\\.tmp$')
const downloadStage=new RegExp('^releases/'+uuid+'\\.tmp$')
const update=/^releases\/(?:installed\.json|[a-f0-9]{64}\.blupdate|image-[a-zA-Z0-9]{6}\/(?:dist\/(?:desktop|shared)\/[\w.-]+\.js|dist\/ui\/(?:index\.html|assets\/[\w.-]+)|workloads\/[\w.-]+|probe\.exe|icon\.png|THIRD_PARTY_NOTICES\.txt))$/
const preferences=/^(?:diagnostic-events\.json|window\.json|restore-in-progress\.json|Local State|Preferences|Network Persistent State|DevToolsActivePort)$/
const databases=/^(?:SharedStorage|DIPS|declarative_performance_observer\.db)(?:-wal|-shm|-journal)?$/
const caches=new Set(['Cache','Code Cache','GPUCache','GPUPersistentCache','ShaderCache','GrShaderCache','DawnGraphiteCache',
  'DawnWebGPUCache','Local Storage','Session Storage','Shared Dictionary','Extension State','Network','Crashpad','Crash Reports',
  'blob_storage','IndexedDB','WebStorage'])

function ownedDirectory(name:string,removeData:boolean) {
  if (/^releases(?:\/image-[a-zA-Z0-9]{6}(?:\/(?:workloads|dist(?:\/(?:desktop|shared|ui(?:\/assets)?))?))?)?$/.test(name)) return true
  if (!removeData) return false
  const [folder,...rest]=name.split('/')
  return caches.has(folder) || (workspace.test(folder) && (!rest.length || reportStage.test(rest.join('/')) ||
    /^(?:runs(?:\/[a-zA-Z0-9_-]{1,100})?|artifacts(?:\/[a-zA-Z0-9_-]{1,100}(?:\/[1-9]\d{0,4})?)?)$/.test(rest.join('/'))))
}

function belongs(name:string,removeData:boolean) {
  const file=name.replace(temporary,'')
  if (update.test(file) || downloadStage.test(file)) return true
  if (!removeData) return false
  const [folder,...rest]=file.split('/')
  if (caches.has(folder) && rest.length) return true
  if (!workspace.test(folder)) return preferences.test(file) || databases.test(file)
  if (rest.length===2 && reportStage.test(rest[0])) return /^(?:config\.json|info\.json|samples\.ndjson)$/.test(rest[1])
  const path=rest.join('/')
  return metadata.test(path) || run.test(path) || output.test(path)
}

export async function identifyProfile(profile:string,appData:string,executable:string,local:string) {
  if (relative(join(appData,'Benchline'),profile) || relative(join(local,'Programs','Benchline','Benchline.exe'),executable)) return
  if (!(await lstat(profile)).isDirectory()) return
  const marker=join(profile,owner)
  try { await writeFile(marker,executable,{flag:'wx',mode:0o600}) }
  catch(error) { if ((error as NodeJS.ErrnoException).code!=='EEXIST') throw error }
}

export async function removeProfile(appData:string,executable:string,removeData:boolean) {
  const root=join(appData,'Benchline')
  const marker=join(root,owner)
  if (!(await lstat(root)).isDirectory() || !(await lstat(marker)).isFile() ||
      relative(executable,await readFile(marker,'utf8'))) throw Error('Unrecognized Benchline profile.')

  // Never recurse through a junction or delete a directory containing unknown files.
  async function visit(dir:string,prefix:string) {
    const entries=await readdir(dir,{withFileTypes:true})
    for (const entry of entries) {
      const path=join(dir,entry.name)
      const name=prefix+entry.name
      if (entry.isFile() && belongs(name,removeData)) await unlink(path)
      else if (entry.isDirectory() && ownedDirectory(name,removeData)) {
        await visit(path,name+'/')
      }
    }
    if (prefix && !(await readdir(dir)).length) await rmdir(dir)
  }
  await visit(root,'')
  if (removeData) {
    await unlink(marker)
    if (!(await readdir(root)).length) await rmdir(root)
  }
}

if (require.main===module) {
  const {APPDATA,LOCALAPPDATA}=process.env
  const mode=process.argv[2]
  if (process.platform!=='win32' || !APPDATA || !LOCALAPPDATA ||
      relative(join(LOCALAPPDATA,'Programs','Benchline','Benchline.exe'),process.execPath) ||
      (mode!=='keep' && mode!=='delete')) process.exitCode=2
  else void removeProfile(APPDATA,process.execPath,mode==='delete').catch(()=>{process.exitCode=2})
}
