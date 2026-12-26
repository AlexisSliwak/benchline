import { execFileSync } from 'node:child_process'
import { chmod, copyFile, cp, mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { channelFor, installerNames } from '../dist/desktop/releases.js'
import { projectUrl } from '../dist/shared/services.js'

// A tilde sorts a prerelease before the corresponding final version in both
// dpkg and RPM. Keep the original semver in the app and download names.
export function installerInfo(version,platform,arch) {
  if (!channelFor(version)) throw Error('Invalid Benchline release version.')
  if (arch!=='x64' || !['linux','win32'].includes(platform))
    throw Error('Installers support Windows and Linux x64. Use npm run package for an unpacked app.')
  const names=installerNames(version,{platform,arch})
  return {names,linuxVersion:version.replace('-nightly.','~nightly.'),windowsVersion:version.split('-')[0]+'.0'}
}

async function windowsSetup(dir,stage,version,windowsVersion,setup) {
  // Record names and types with the installed build. An upgrade may ship a different tree.
  const files=[]
  let size=0
  const entries=await readdir(dir,{recursive:true,withFileTypes:true})
  for (const entry of entries) {
    const source=join(entry.parentPath,entry.name)
    const name=relative(dir,source).split(sep).join('\\')
    if ((!entry.isDirectory() && !entry.isFile()) || /["$*?\r\n]/.test(name))
      throw Error('Unexpected file in the packaged Windows app.')
    if (entry.isFile()) size+=(await stat(source)).size
    files.push([name,entry.isDirectory()])
  }
  const manifest=async (file,entries)=>{
    const path=join(stage,file)
    const commands=entries.map(([name,dir])=>`WriteRegDWORD HKCU "$FileList" "${name}" ${dir?16:0}`)
    await writeFile(path,commands.join('\n')+'\n')
    return path
  }
  // Stable 0.1.2 and its Nightly shipped before setup recorded file ownership.
  const locales='af am ar bg bn ca cs da de el en-GB en-US es es-419 et fa fi fil fr gu he hi hr hu id it ja kn ko lt lv ml mr ms nb nl pl pt-BR pt-PT ro ru sk sl sr sv sw ta te th tr uk ur vi zh-CN zh-TW'
  const legacy=[
    ...['locales','resources','resources\\workloads'].map(name=>[name,true]),
    ...['Benchline.exe','chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll',
      'electron_wer.dll','ffmpeg.dll','icudtl.dat','LICENSE','LICENSES.chromium.html','resources.pak',
      'snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader.dll','vk_swiftshader_icd.json','vulkan-1.dll',
      ...locales.split(' ').map(lang=>'locales\\'+lang+'.pak'),
      ...['app.asar','icon.png','probe.exe','THIRD_PARTY_NOTICES.txt'].map(name=>'resources\\'+name),
      ...['compress.cjs','json.cjs','recordings.json','search.cjs','series.benchline.json','series.cjs','sort.cjs']
        .map(name=>'resources\\workloads\\'+name)].map(name=>[name,false])
  ]
  const flag=process.platform==='win32'?'/':'-'
  const defines={APP:dir,SETUP:setup,VERSION:version,NUMERIC_VERSION:windowsVersion,
    SIZE:Math.ceil(size/1024),PROGRAM_FILES:await manifest('files.nsh',files),LEGACY_FILES:await manifest('legacy.nsh',legacy),
    WEBSITE:projectUrl,ASSETS:resolve('assets')}
  execFileSync('makensis',[flag+'V2',flag+'WX',...Object.entries(defines).map(([k,v])=>flag+'D'+k+'='+v),
    resolve('scripts/windows.nsi')],{stdio:'inherit'})
}

async function linuxPackages(dir,stage,version,deb,rpm) {
  const root=join(stage,'payload')
  const app=join(root,'opt/benchline')
  const desktop=join(root,'usr/share/applications')
  const icons=join(root,'usr/share/icons/hicolor/256x256/apps')
  const bin=join(root,'usr/bin')
  for (const path of [app,desktop,icons,bin]) await mkdir(path,{recursive:true})
  await cp(dir,app,{recursive:true})
  await copyFile('scripts/benchline.desktop',join(desktop,'benchline.desktop'))
  await copyFile('assets/icon-256.png',join(icons,'benchline.png'))
  await symlink('../../opt/benchline/benchline',join(bin,'benchline'))
  // Windows-mounted checkouts can mark every file as executable. Normalize
  // the entire payload and keep the sandbox helper owned by root in the package.
  const executables=['opt/benchline/benchline','opt/benchline/chrome_crashpad_handler','opt/benchline/resources/probe']
  let size=0
  for (const entry of await readdir(root,{recursive:true,withFileTypes:true})) {
    const file=join(entry.parentPath,entry.name)
    const name=relative(root,file)
    if (name==='usr/bin/benchline') continue
    if (!entry.isDirectory() && !entry.isFile()) throw Error('Unexpected link in the Linux app.')
    let mode=entry.isDirectory() || executables.includes(name) ? 0o755 : 0o644
    if (name==='opt/benchline/chrome-sandbox') mode=0o4755
    await chmod(file,mode)
    if (entry.isFile()) size+=Math.ceil((await stat(file)).size/1024)
  }
  // Build both package formats from the same tree, before adding DEBIAN metadata.
  execFileSync('rpmbuild',['-bb','--quiet','--define','_topdir '+stage,'--define','_rpmfilename benchline.rpm',
    '--define','benchline_version '+version,resolve('scripts/benchline.spec')],
    {stdio:'inherit',env:{...process.env,BENCHLINE_PAYLOAD:root}})
  await copyFile(join(stage,'RPMS/benchline.rpm'),rpm)
  await mkdir(join(root,'DEBIAN'))
  await chmod(join(root,'DEBIAN'),0o755)
  await writeFile(join(root,'DEBIAN/control'),`Package: benchline
Version: ${version}
Section: devel
Priority: optional
Architecture: amd64
Maintainer: Benchline <166281396+AlexisSliwak@users.noreply.github.com>
Homepage: ${projectUrl}
Installed-Size: ${size}
Depends: libc6 (>= 2.34), libgtk-3-0, libnss3, libnspr4, libasound2t64 | libasound2 (>= 1.0.17), libgbm1, libxkbcommon0, libudev1, libcups2, libatk-bridge2.0-0, libx11-6, libxrandr2, libxcomposite1, libxdamage1, libxfixes3, libxcb1, libatspi2.0-0, libdbus-1-3
Description: Benchmark executable commands
 Compare implementations on shared inputs, validate outputs and review
 timings, memory usage and saved benchmark results.
`)
  execFileSync('dpkg-deb',['--root-owner-group','-Zxz','-z4','--build',root,deb],{stdio:'inherit'})
}

export async function buildInstallers({platform,version,dir,output}) {
  const {names,linuxVersion,windowsVersion}=installerInfo(version,platform,process.arch)
  const files=names.map(name=>resolve(output,name))
  const stage=await mkdtemp(join(tmpdir(),'benchline-installer-'))
  try {
    if (platform==='win32') await windowsSetup(dir,stage,version,windowsVersion,files[0])
    else await linuxPackages(dir,stage,linuxVersion,...files)
    for (const file of files) console.log('Built installer',file)
    return files
  } finally {
    await rm(stage,{recursive:true,force:true})
  }
}
