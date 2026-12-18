import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, relative, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { assetName, channelFor, verifyBundle } from '../dist/desktop/releases.js'
import { repository } from '../dist/shared/services.js'

export function nightlyVersion(version,override=process.env.BENCHLINE_NIGHTLY_VERSION) {
  const [major,minor,patch]=version.split('.')
  const date=new Date().toISOString().slice(0,10).replaceAll('-','')
  const next=override || `${major}.${minor}.${Number(patch)+1}-nightly.${date}.1`
  if (channelFor(version)!=='stable' || channelFor(next)!=='nightly' || !next.startsWith(major+'.'))
    throw Error('Expected Stable and Nightly versions with the same major number.')
  return next
}

export async function signingKey() {
  const file=process.env.BENCHLINE_SIGNING_KEY || join(homedir(),'.config','benchline-release','ed25519.pem')
  const key=createPrivateKey(await readFile(file))
  const expected=createPublicKey(await readFile('assets/update-public.txt'))
  if (key.asymmetricKeyType!=='ed25519'||!createPublicKey(key).equals(expected))
    throw Error('The signing key does not match the bundled public key.')
  return key
}

export async function buildUpdate({version,output,app,workloads,probe,target,key}) {
  const build={channel:channelFor(version),version}
  const files=[]
  async function add(path,source) {
    files.push({path,data:(await readFile(source)).toString('base64')})
  }
  for (const [prefix,dir] of [['dist',join(app,'dist')],['workloads',workloads]]) {
    for (const entry of await readdir(dir,{recursive:true,withFileTypes:true})) {
      if (!entry.isFile()) continue
      const file=join(entry.parentPath,entry.name)
      await add(prefix+'/'+relative(dir,file).split(sep).join('/'),file)
    }
  }
  await add(basename(probe),probe)
  await add('icon.png','assets/icon.png')
  await add('THIRD_PARTY_NOTICES.txt','bin/THIRD_PARTY_NOTICES.txt')
  files.sort((a,b)=>a.path.localeCompare(b.path,'en'))
  const data=gzipSync(JSON.stringify({format:1,repo:repository,...target,...build,files}),{level:9})
  const bytes=Buffer.concat([sign(null,data,key),data])
  verifyBundle(bytes,await readFile('assets/update-public.txt','utf8'),target,build)
  const path=join(output,assetName(version,target))
  await writeFile(path,bytes)
  console.log('Signed and verified',path)
  return path
}

export async function checksums(output,version,files) {
  const lines=[]
  for (const path of files.sort()) {
    const hash=createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    lines.push(hash.digest('hex')+'  '+basename(path))
  }
  const file=join(output,'Benchline-'+version+'-SHA256SUMS.txt')
  await writeFile(file,lines.join('\n')+'\n')
  console.log('Wrote',file)
}
