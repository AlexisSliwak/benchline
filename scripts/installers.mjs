import { execFileSync } from 'node:child_process'
import { chmod, copyFile, cp, mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { channelFor } from '../dist/desktop/releases.js'
import { projectUrl } from '../dist/shared/services.js'

// A tilde sorts a prerelease before the corresponding final version in both
// dpkg and RPM. Keep the original semver in the app and download names.
export function installerInfo(version,platform,arch) {
  if (!channelFor(version)) throw Error('Invalid Benchline release version.')
  if (arch!=='x64' || !['linux','win32'].includes(platform))
    throw Error('Installers support Windows and Linux x64. Use npm run package for an unpacked app.')
  const prefix=`Benchline-${version}`
  const names=platform==='win32' ? [prefix+'-windows-x64-setup.exe'] : [prefix+'-linux-x64.deb',prefix+'-linux-x64.rpm']
  return {names,linuxVersion:version.replace('-nightly.','~nightly.'),windowsVersion:version.split('-')[0]+'.0'}
}

async function windowsSetup(dir,stage,version,windowsVersion,setup) {
  // Only remove known program files. Never recursively delete an install directory.
  const remove=[]
  let size=0
  const entries=await readdir(dir,{recursive:true,withFileTypes:true})
  for (const entry of entries) {
    const source=join(entry.parentPath,entry.name)
    const name=relative(dir,source).split(sep).join('\\')
    if ((!entry.isDirectory() && !entry.isFile()) || /["$*?\r\n]/.test(name))
      throw Error('Unexpected file in the packaged Windows app.')
    if (entry.isFile()) size+=(await stat(source)).size
    remove.push(`${entry.isDirectory()?'RMDir':'Delete'} "$Files\\${name}"`)
  }
  const manifest=join(stage,'remove.nsh')
  // Remove the deepest entries first, regardless of the filesystem's listing order.
  remove.sort((a,b)=>b.split('\\').length-a.split('\\').length)
  await writeFile(manifest,remove.join('\n')+'\n')
  const flag=process.platform==='win32'?'/':'-'
  const defines={APP:dir,SETUP:setup,VERSION:version,NUMERIC_VERSION:windowsVersion,
    SIZE:Math.ceil(size/1024),REMOVE_FILES:manifest,WEBSITE:projectUrl,ASSETS:resolve('assets')}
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
