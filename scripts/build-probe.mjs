import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const windows = process.argv.includes('--win') || process.platform === 'win32'
const file = join('bin', windows ? 'probe.exe' : 'probe')
const src = 'native/probe.c'
mkdirSync('bin', { recursive: true })
const compiler = process.env.CC || (windows ? (process.platform === 'win32' ? 'cl' : 'x86_64-w64-mingw32-gcc') : 'cc')
const msvc = /(^|[/\\])cl(\.exe)?$/i.test(compiler)
const args = msvc
  ? ['/nologo', '/O2', '/W4', '/D_CRT_SECURE_NO_WARNINGS', '/Fobin/probe.obj', '/Fe' + file, src, 'psapi.lib']
  : ['-std=c11', '-Wall', '-Wextra', '-O2', src, '-o', file, ...(windows ? ['-municode', '-lpsapi'] : ['-pthread'])]

const result = spawnSync(compiler, args, { stdio: 'inherit' })
if (result.error) {
  if (result.error.code !== 'ENOENT') throw result.error
  if (!existsSync(file)) console.warn('C compiler not found. Only wall time, exit status and outputs will be available. Set CC to build the native probe.')
  else if (!readFileSync(file).includes('Benchline probe v2'))
    throw Error('The existing helper uses an older measurement protocol. Set CC to rebuild it or move ' + file + ' out of bin to use wall time only.')
} else if (result.status !== 0) process.exit(result.status ?? 1)
