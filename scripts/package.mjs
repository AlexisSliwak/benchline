import { packager } from '@electron/packager'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { buildInstallers } from './installers.mjs'
import { buildUpdate, checksums, nightlyVersion, signingKey, writeReleasePage } from './release.mjs'

const manifest = JSON.parse(await readFile('package.json','utf8'))
const { name, version:stable, main, description, author } = manifest
const channels = process.argv.includes('--channels')
if (channels && (process.platform!=='linux' || process.arch!=='x64'))
  throw Error('Build complete releases on Linux x64. Use npm run dist for local installers.')
const installers = channels || process.argv.includes('--installers')
const versions = channels ? [stable,nightlyVersion(stable)] : [stable]
const key = channels ? await signingKey() : undefined
const platforms = [process.platform]
if ((channels || process.argv.includes('--windows')) && process.platform !== 'win32') {
  if (process.arch !== 'x64') throw Error('The Windows cross-build needs an x64 host and an x86_64 MinGW compiler.')
  execFileSync(process.execPath,['scripts/build-probe.mjs','--win'],{
    stdio:'inherit',env:{...process.env,CC:process.env.CC_FOR_WINDOWS || 'x86_64-w64-mingw32-gcc'}
  })
  platforms.push('win32')
}
const output = resolve('release')
const stage = await mkdtemp(join(tmpdir(),'benchline-package-'))
const app = join(stage,'app')
const workloads = join(stage,'workloads')

async function packageVersion(version) {
  const folder=version===stable ? output : join(output,'nightly')
  const files=[]
  // The packager writes appVersion back into the staged package.json.
  // Preserve the complete tag independently of Windows' numeric version.
  await writeFile(join(app,'package.json'),JSON.stringify({name,version,benchlineVersion:version,description,author,main}))
  for (const platform of platforms) {
    const windows = platform === 'win32'
    const probe = resolve('bin',windows ? 'probe.exe' : 'probe')
    if (!existsSync(probe)) throw Error('Missing native measurement helper for ' + platform + '. Build it with a C compiler before packaging.')
    const [dir] = await packager({
      dir:app, out:folder, name:'Benchline', executableName:platform === 'linux' ? 'benchline' : 'Benchline',
      // PE file resources use numeric components.
      appBundleId:'dev.benchline.desktop',appVersion:windows ? version.split('-')[0] : version,
      ...(windows && version!==stable ? {win32metadata:{FileDescription:'Benchline Nightly '+version}} : {}),
      electronVersion:manifest.devDependencies.electron, arch:process.arch, platform,
      icon:resolve('assets/icon'), asar:true, overwrite:true, prune:false,
      extraResource:[probe,workloads,resolve('assets/icon.png'),resolve('bin/THIRD_PARTY_NOTICES.txt'),
        ...(windows?[resolve('dist/desktop/removal.js')]:[])]
    })
    console.log('Built',dir)
    if (installers) files.push(...await buildInstallers({platform,version,dir,output}))
    if (key) files.push(await buildUpdate({version,output,app,workloads,probe,key,
      target:{platform,arch:process.arch,engine:manifest.devDependencies.electron}}))
  }
  if (channels) await writeReleasePage(output,version,files)
  if (installers) await checksums(output,version,files)
}

try {
  // Stage just the compiled app. No development dependencies, user data or test files.
  await mkdir(join(app,'assets'),{recursive:true})
  await cp('assets/update-public.txt',join(app,'assets','update-public.txt'))
  await cp('dist',join(app,'dist'),{recursive:true})
  await cp('resources',workloads,{recursive:true})
  for (const version of versions) await packageVersion(version)
} finally {
  await rm(stage,{recursive:true,force:true})
}
