// Optional art build. Normal builds use the checked-in desktop icons.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const raster = new Map()
function png(size) {
  if (!raster.has(size)) raster.set(size, execFileSync('rsvg-convert',['-w',String(size),'-h',String(size),'assets/icon.svg']))
  return raster.get(size)
}
writeFileSync('assets/icon.png',png(1024))

const sizes = [16,24,32,48,64,128,256]
const index = Buffer.alloc(6 + 16 * sizes.length)
index.writeUInt16LE(1,2)
index.writeUInt16LE(sizes.length,4)
let offset = index.length
sizes.forEach((size,i)=>{
  const pos = 6 + i * 16
  index[pos] = index[pos+1] = size === 256 ? 0 : size
  index.writeUInt16LE(1,pos+4)
  index.writeUInt16LE(32,pos+6)
  index.writeUInt32LE(png(size).length,pos+8)
  index.writeUInt32LE(offset,pos+12)
  offset += png(size).length
})
writeFileSync('assets/icon.ico',Buffer.concat([index,...sizes.map(png)]))

function chunk(name,contents) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32BE(contents.length + 8,4)
  return Buffer.concat([header,contents])
}
const types = { icp4:16, icp5:32, icp6:64, ic07:128, ic08:256, ic09:512, ic10:1024 }
const icons = Object.entries(types).map(([name,size])=>chunk(name,png(size)))
writeFileSync('assets/icon.icns',chunk('icns',Buffer.concat(icons)))
