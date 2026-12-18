// Ship notices for renderer dependencies that are bundled by Vite.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const sources = ['react', 'react-dom', 'scheduler', 'lucide-react', '@fontsource-variable/inter', '@fontsource-variable/jetbrains-mono']
const notices = await Promise.all(sources.map(async name => {
  const root = join('node_modules',name)
  const { version } = JSON.parse(await readFile(join(root,'package.json'),'utf8'))
  const text = await readFile(join(root,'LICENSE'),'utf8')
  return name + ' ' + version + '\n\n' + text.trim() + '\n'
}))
await mkdir('bin',{recursive:true})
await writeFile('bin/THIRD_PARTY_NOTICES.txt',notices.join('\n' + '-'.repeat(72) + '\n\n'))
