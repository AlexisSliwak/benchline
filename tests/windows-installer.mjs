// Run on a Windows test account with no existing Benchline installation.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { exercise } from './app-driver.mjs'

assert.equal(process.platform,'win32')
const root=join(process.env.LOCALAPPDATA,'Programs','Benchline')
const exe=join(root,'Benchline.exe')
const uninstaller=join(root,'Uninstall.exe')
const shortcut=join(process.env.APPDATA,'Microsoft','Windows','Start Menu','Programs','Benchline.lnk')
const key='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Benchline'
const reg=join(process.env.SystemRoot,'System32','reg.exe')
const query=()=>spawnSync(reg,['query',key,'/reg:64'],{encoding:'utf8',windowsHide:true})
const {version}=JSON.parse(readFileSync('package.json','utf8'))
const folder=resolve(process.env.BENCHLINE_RELEASE_DIR || 'release')
const suffix='-windows-x64-setup.exe'
const setup=v=>join(folder,'Benchline-'+v+suffix)
const nightly=readdirSync(folder).filter(s=>/^Benchline-0\.\d+\.\d+-nightly\.\d+(?:\.\d+)?-windows-x64-setup\.exe$/.test(s))
assert.equal(nightly.length,1,'Use a release folder containing one Nightly installer.')
const preview=nightly[0].slice('Benchline-'.length,-suffix.length)
assert.ok(existsSync(setup(version)))
assert.ok(!existsSync(root) && !existsSync(shortcut) && !existsSync(join(process.env.APPDATA,'Benchline')) && query().status===1,
  'Use a clean Windows account. Refusing to change an existing installation, profile, shortcut or registration.')
const run=(file,args)=>execFileSync(file,args,{stdio:'inherit',windowsHide:true,timeout:120000})
const runSetup=promisify(execFile)
async function install(v) {
  await runSetup(setup(v),['/S'],{windowsHide:true,timeout:120000})
  assert.ok(existsSync(exe) && existsSync(shortcut) && existsSync(uninstaller))
  const state=query()
  assert.equal(state.status,0)
  assert.ok(state.stdout.includes(root) && state.stdout.includes('"'+uninstaller+'" /S'))
  assert.equal(state.stdout.match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1],v)
}
async function uninstall() {
  run(uninstaller,['/S'])
  // The NSIS bootstrapper starts the actual uninstaller from a temporary folder.
  for(let i=0;i<150 && (existsSync(uninstaller)||query().status===0);i++) await delay(100)
  assert.ok(!existsSync(exe) && !existsSync(uninstaller) && !existsSync(shortcut))
  assert.equal(query().status,1)
}
function checkProfileCleanup(data) {
  // Exercise both helper modes against real Chromium files inside the test profile.
  const entries=readdirSync(data)
  const roaming=join(data,'Roaming')
  const profile=join(roaming,'Benchline')
  mkdirSync(roaming)
  mkdirSync(profile)
  for (const item of entries) renameSync(join(data,item),join(profile,item))
  writeFileSync(join(profile,'.benchline-install'),exe,{flag:'wx'})
  const workspace=join(profile,'workspace','workspace.json')
  const saved=readFileSync(workspace)
  const backup=join(profile,'external.benchline-backup')
  writeFileSync(backup,'Keep me',{flag:'wx'})
  const clean=mode=>execFileSync(exe,[join(root,'resources','removal.js'),mode],{
    env:{...process.env,APPDATA:roaming,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,timeout:30000
  })
  clean('keep')
  assert.deepEqual(readFileSync(workspace),saved)
  clean('delete')
  assert.deepEqual(readdirSync(profile),['external.benchline-backup'])
  assert.equal(readFileSync(backup,'utf8'),'Keep me')
}
process.env.BENCHLINE_EXECUTABLE=exe
try {
  await install(version)
  const installedShortcut=readFileSync(shortcut)
  try {
    writeFileSync(shortcut,'Different shortcut')
    await assert.rejects(runSetup(setup(preview),['/S'],{windowsHide:true,timeout:120000}),{code:2})
    assert.equal(readFileSync(shortcut,'utf8'),'Different shortcut')
    assert.equal(query().stdout.match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1],version)
  } finally { writeFileSync(shortcut,installedShortcut) }
  await exercise(async ctx=>{
    const first=await ctx.session()
    assert.equal(first.machine.version,version)
    const task=first.workspace.tasks[0]
    task.options={...task.options,iterations:1,warmups:0}
    task.processes=task.processes.slice(0,1)
    const run=await ctx.execute(task,'Before installer upgrade')
    assert.equal(run.failed,0)
    const saved=await ctx.session()
    const blocked=spawnSync(setup(preview),['/S'],{windowsHide:true,timeout:120000})
    assert.equal(blocked.status,2,'The installer must refuse to replace an open app.')
    assert.equal((await ctx.session()).machine.version,version)
    // A persistent lock must fail above. A short lock during shutdown should clear.
    const closing=delay(600).then(ctx.close)
    try { await install(preview) } finally { await closing }
    await ctx.launch()
    const after=await ctx.session()
    assert.equal(after.machine.version,preview)
    assert.deepEqual(after.workspace,saved.workspace)
    assert.deepEqual(after.history,saved.history)
    await ctx.close()
    const extra=join(root,'user-created-file.txt')
    writeFileSync(extra,'Keep me',{flag:'wx'})
    await uninstall()
    assert.deepEqual(readdirSync(root),['user-created-file.txt'])
    assert.equal(readFileSync(extra,'utf8'),'Keep me')
    unlinkSync(extra)
    rmdirSync(root)
    await install(version)
    await ctx.launch()
    const again=await ctx.session()
    assert.deepEqual(again.history,saved.history)
    assert.deepEqual(again.workspace,saved.workspace)
    assert.equal((await ctx.page.evaluate(id=>window.benchline.getRun(id),run.id)).machine.version,version)
    await ctx.close()
    checkProfileCleanup(ctx.data)
    console.log('Windows setup, locked app, upgrade, uninstall, retained run, reinstall and profile cleanup passed')
  })
  for(const script of ['desktop','standards','look','channels']) run(process.execPath,['tests/'+script+'.mjs'])
  await install(preview)
  run(process.execPath,['tests/channels.mjs','--nightly'])
} finally {
  if (existsSync(uninstaller) && query().stdout.includes(root)) await uninstall()
}
assert.ok(!existsSync(root))
console.log('Windows installation and shortcuts removed')
