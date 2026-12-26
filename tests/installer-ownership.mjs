// Run under Linux with Wine and a display. The synthetic apps cannot launch.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { buildInstallers } from '../scripts/installers.mjs'

assert.equal(process.platform,'linux')
const output=await mkdtemp(join(tmpdir(),'benchline-setup-'))
const env={...process.env,WINEPREFIX:join(output,'wine'),WINEARCH:'win64',WINEDEBUG:'-all'}
const execute=(file,...args)=>execFileSync(file,args,{stdio:'inherit',env,timeout:120000})
const wine=process.env.WINE64 || 'wine64'
const run=file=>execute(wine,file,'/S')
const wait=()=>execute(process.env.WINESERVER || 'wineserver','-w')
try {
  const versions=[]
  for (const [version,name] of [['0.1.2','retired'],['0.1.3','replacement']]) {
    const dir=join(output,version)
    await mkdir(join(dir,'resources',name),{recursive:true})
    for (const file of ['Benchline.exe',name+'.dll','resources/same.dll','resources/'+name+'/script.js'])
      await writeFile(join(dir,file),version)
    const [installer]=await buildInstallers({platform:'win32',version,dir,output})
    versions.push(installer)
  }
  const programs=join(env.WINEPREFIX,'drive_c/users',userInfo().username,'AppData/Local/Programs')
  const root=join(programs,'Benchline')
  const previousFolders=async()=>(await readdir(programs)).filter(s=>s.endsWith('.previous'))
  // Shipped builds predate the registry list. Some subsequent local builds
  // also included a removal helper. Never claim a user's file of that name.
  const dir=join(output,'legacy')
  await mkdir(join(dir,'resources'),{recursive:true})
  for (const name of ['Benchline.exe','resources/app.asar']) await writeFile(join(dir,name),'0.1.2')
  const setup=join(output,'legacy-setup')
  await mkdir(setup)
  const [legacy]=await buildInstallers({platform:'win32',version:'0.1.2',dir,output:setup})
  const forgetList=()=>execute(wine,'reg','delete',
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Benchline\\Files','/f','/reg:64')
  run(legacy)
  forgetList()
  if (process.argv[2]) await writeFile(join(root,'resources/removal.js'),await readFile(process.argv[2]),{flag:'wx'})
  run(legacy)
  assert.deepEqual(await previousFolders(),[])
  forgetList()
  await writeFile(join(root,'resources/removal.js'),'Mine',{flag:'wx'})
  run(versions[0])
  const leftovers=await previousFolders()
  assert.equal(leftovers.length,1)
  const preserved=join(programs,leftovers[0])
  assert.deepEqual(await readdir(preserved),['resources'])
  assert.deepEqual(await readdir(join(preserved,'resources')),['removal.js'])
  assert.equal(await readFile(join(preserved,'resources/removal.js'),'utf8'),'Mine')
  assert.equal(await readFile(join(root,'retired.dll'),'utf8'),'0.1.2')
  const manual=['personal.txt','replacement.dll']
  for (const name of manual) await writeFile(join(root,name),'Mine',{flag:'wx'})
  run(versions[1])
  assert.equal(await readFile(join(root,'Benchline.exe'),'utf8'),'0.1.3')
  const old=(await previousFolders()).filter(s=>s!==leftovers[0])
  assert.equal(old.length,1)
  const previous=join(programs,old[0])
  assert.deepEqual((await readdir(previous,{recursive:true})).sort(),manual)
  for (const name of manual) assert.equal(await readFile(join(previous,name),'utf8'),'Mine')
  await writeFile(join(root,'notes.txt'),'Mine',{flag:'wx'})
  run(join(root,'Uninstall.exe'))
  wait()
  assert.deepEqual(await readdir(root),['notes.txt'])
  console.log('Windows setup removed retired files and kept unrelated files across upgrade and uninstall')
} finally {
  try { wait() } finally { await rm(output,{recursive:true,force:true}) }
}
