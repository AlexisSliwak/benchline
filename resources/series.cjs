// Optional input sweep. The off-by-one mode is deliberately incorrect.
const { writeFileSync } = require('node:fs')
const [method, size, flag, output] = process.argv.slice(2)
const n = Number(size)
if (!Number.isSafeInteger(n) || n < 1 || n > 100000000) throw Error('Choose a size from 1 to 100,000,000.')
if (flag && (flag !== '-o' || !output)) throw Error('Use -o followed by a file path.')

let sum = 0
if (method === 'formula') sum = n * (n + 1) / 2
else if (method === 'loop') {
  for (let i = 1; i <= n; i++) sum += i
} else if (method === 'off-by-one') sum = (n - 1) * n / 2
else throw Error('Choose loop, formula or off-by-one.')

const result = String(sum) + '\n'
if (output) writeFileSync(output, result)
else process.stdout.write(result)
console.error(JSON.stringify({ terms: n }))
