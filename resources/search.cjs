const fs = require('node:fs')
const term = fs.readFileSync(0, 'utf8')
if (!term) throw Error('Enter a search term on stdin.')
const text = 'A quick brown fox jumps over the lazy dog.\n'.repeat(50000)
let count = 0
switch (process.argv[2]) {
  case 'split': count = text.split(term).length - 1; break
  case 'index': {
    for (let i = 0; (i = text.indexOf(term, i)) !== -1; i += term.length) count++
    break
  }
  case 'regex': count = (text.match(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length; break
  default: throw Error('Unknown strategy.')
}
console.log(count)
