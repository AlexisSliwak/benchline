const { createHash } = require('node:crypto')
const rows = Array.from({ length: 20000 }, (_, i) => JSON.stringify({ id: i, title: 'Row ' + i, ok: i % 3 === 0 }))
const input = rows.join('\n')
let result
switch (process.argv[2]) {
  case 'batch': result = JSON.parse('[' + input.replaceAll('\n', ',') + ']'); break
  case 'lines': result = input.split('\n').map(line => JSON.parse(line)); break
  case 'chunks': {
    result = []
    for (let i = 0; i < rows.length; i += 100) result.push(...JSON.parse('[' + rows.slice(i, i + 100).join(',') + ']'))
    break
  }
  default: throw Error('Unknown parser.')
}
console.log(createHash('sha256').update(JSON.stringify(result)).digest('hex'))
