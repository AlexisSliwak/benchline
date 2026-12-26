import { app, dialog } from 'electron'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describeError, type Workspace } from '../shared/model'
import { upgradeWorkspace } from '../shared/preferences'
import type { Build, Channel } from '../shared/services'
import { validateWorkspace } from '../shared/validate'
import { channelFor, Installation, type Target } from './releases'
import { readJson } from './storage'
import { pruneImages } from './removal'

export type Launch = {
  build:Build
  installation:Installation
  root?:string
  trial?:boolean
  warning?:string
  confirm?:()=>Promise<void>
}
app.setName('Benchline')
if (process.env.BENCHLINE_DATA_DIR) {
  const path = resolve(process.env.BENCHLINE_DATA_DIR)
  mkdirSync(path, { recursive: true })
  app.setPath('userData', path)
}

// Keep the trusted loader and public key in the originally installed package.
// A downloaded build is verified on every boot, before any of its code runs.
async function boot() {
  const user = app.getPath('userData')
  const manifest=await readJson<{version:string;benchlineVersion?:string}>(join(app.getAppPath(),'package.json'))
  const version=manifest.benchlineVersion ?? manifest.version
  const channel=channelFor(version)
  if (!channel) throw Error('This package has an invalid version. Download a new copy from GitHub Releases.')
  const build:Build = {version,channel}
  const key = readFileSync(join(app.getAppPath(),'assets','update-public.txt'),'utf8')
  const target:Target = {platform:process.platform,arch:process.arch,engine:process.versions.electron}
  const installation = new Installation(join(user,'releases'),key,target,build)
  const launch:Launch = {build,installation}
  let entry:typeof import('./main') | undefined
  if (app.isPackaged) {
    try {
      await installation.load()
      await pruneImages(installation.directory).catch(()=>{})
      let selected:Channel|undefined
      if (installation.pending) {
        try {
          const saved=upgradeWorkspace(await readJson<Workspace>(join(user,'workspace','workspace.json')))
          validateWorkspace(saved)
          selected=saved.prefs.channel
        } catch {
          launch.warning='Benchline could not verify the workspace for this update. Check your saved data before trying the update again.'
        }
      }
      const image=await installation.activate(selected)
      if (image) {
        app.once('quit',()=>{
          if (dirname(image.root)!==installation.directory) return
          try { rmSync(image.root,{recursive:true,force:true}) }
          catch { /* A locked file can wait until the next launch. */ }
        })
        entry=require(join(image.root,'dist','desktop','main.js'))
        if (typeof entry?.startApp!=='function') throw Error('Invalid entry point.')
        Object.assign(launch,image)
      }
    } catch {
      entry=undefined
      launch.warning='An installed update could not be verified or opened. Benchline started the bundled app. Check for updates again in Settings.'
    }
  }
  await (entry ?? require('./main') as typeof import('./main')).startApp(launch)
}
if (!app.requestSingleInstanceLock()) app.quit()
else void boot().catch(error=>{
  dialog.showErrorBox('Could not open Benchline',describeError(error)+'\nCheck access to your data folder and reopen Benchline. A pending update will fall back to the last working build.')
  app.exit(1)
})
