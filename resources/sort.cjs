// A repeatable workload. Every algorithm receives the same pseudorandom
// 32-bit words at a given iteration and emits the digest of the sorted bytes.
const { createHash } = require('node:crypto')
const [method, count = '300000', seed = '1'] = process.argv.slice(2)
const length = Number(count)
if (!Number.isInteger(length) || length < 1 || length > 10_000_000) throw Error('Choose a count from 1 to 10000000.')
let state = (Number(seed) || 1) ^ 0x5e12a13
// Vary key cardinality deterministically across seeds, from byte keys to full words.
const bits = 8 + (Math.imul(2654435761, Number(seed)) >>> 0) % 25
const a = new Uint32Array(length)
for (let i = 0; i < a.length; ++i) {
  state ^= state << 13
  state ^= state >>> 17
  state ^= state << 5
  a[i] = state >>> (32 - bits)
}

function quick(lo, hi) {
  let left = lo, right = hi
  const pivot = a[(lo + hi) >>> 1]
  while (left <= right) {
    while (a[left] < pivot) left++
    while (a[right] > pivot) right--
    if (left <= right) {
      const tmp = a[left]
      a[left++] = a[right]
      a[right--] = tmp
    }
  }
  if (lo < right) quick(lo, right)
  if (left < hi) quick(left, hi)
}

function merge() {
  let source = a, target = new Uint32Array(length)
  for (let width = 1; width < length; width *= 2) {
    for (let start = 0; start < length; start += 2 * width) {
      const middle = Math.min(start + width, length)
      const end = Math.min(start + 2 * width, length)
      let l = start, r = middle
      for (let i = start; i < end; i++)
        target[i] = r === end || (l < middle && source[l] <= source[r]) ? source[l++] : source[r++]
    }
    const tmp = source
    source = target
    target = tmp
  }
  if (source !== a) a.set(source)
}

function heap() {
  function sift(i, end) {
    while (2 * i + 1 < end) {
      let peak = 2 * i + 1
      if (peak + 1 < end && a[peak] < a[peak + 1]) peak++
      if (a[i] >= a[peak]) break
      const tmp = a[i]
      a[i] = a[peak]
      a[peak] = tmp
      i = peak
    }
  }
  for (let i = (length >>> 1) - 1; i >= 0; --i) sift(i, length)
  for (let end = length - 1; end > 0; --end) {
    const tmp = a[end]
    a[end] = a[0]
    a[0] = tmp
    sift(0, end)
  }
}

function radix() {
  let source = a, target = new Uint32Array(length)
  for (let shift = 0; shift < 32; shift += 8) {
    const counts = new Uint32Array(256)
    for (let i = 0; i < length; ++i) counts[(source[i] >>> shift) & 255]++
    let pos = 0
    for (let i = 0; i < 256; i++) {
      const count = counts[i]
      counts[i] = pos
      pos += count
    }
    for (let i = 0; i < length; ++i) target[counts[(source[i] >>> shift) & 255]++] = source[i]
    const tmp = source
    source = target
    target = tmp
  }
}

switch (method) {
  case 'quick': quick(0, length - 1); break
  case 'merge': merge(); break
  case 'heap': heap(); break
  case 'radix': radix(); break
  default: throw Error('Unknown sorting algorithm.')
}
for (let i = 1; i < length; ++i) if (a[i - 1] > a[i]) throw Error('Numbers are out of order.')
console.log(createHash('sha256').update(a).digest('hex'))
