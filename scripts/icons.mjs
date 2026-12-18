// Optional art build. Normal builds use the checked-in desktop icons.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const raster = new Map()
function png(size) {
  if (!raster.has(size)) raster.set(size, execFileSync('rsvg-convert',['-w',String(size),'-h',String(size),'assets/icon.svg']))
  return raster.get(size)
}
writeFileSync('assets/icon.png',png(1024))
writeFileSync('assets/icon-256.png',png(256))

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

// NSIS Modern UI uses a 164 × 314 panel. Keep a double-resolution BMP for
// high-DPI displays. Only artwork regeneration needs librsvg and Netpbm.
const logo=readFileSync('assets/icon.svg','utf8').replace('width="1024" height="1024"','x="45" y="64" width="74" height="74"')
const panel=`<svg xmlns="http://www.w3.org/2000/svg" width="328" height="628" viewBox="0 0 164 314">
  <defs>
    <linearGradient id="bg" x2="0" y2="1"><stop stop-color="#232629"/><stop offset="1" stop-color="#101113"/></linearGradient>
    <linearGradient id="area" x2="0" y2="1"><stop stop-color="#b4fb79" stop-opacity=".22"/><stop offset="1" stop-color="#b4fb79" stop-opacity="0"/></linearGradient>
    <pattern id="dots" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".65" fill="#ffffff" fill-opacity=".14"/></pattern>
  </defs>
  <path fill="url(#bg)" d="M0 0h164v314H0z"/>
  <path fill="url(#dots)" d="M0 0h164v314H0z"/>
  ${logo}
  <path fill="none" stroke="#58616c" d="M-5 264 29 238 63 258 97 224 131 235 170 211"/>
  <path fill="url(#area)" d="M-5 246 29 259 63 224 97 233 131 191 170 204V320H-5z"/>
  <path fill="none" stroke="#bcf77a" stroke-width="1.8" d="M-5 246 29 259 63 224 97 233 131 191 170 204"/>
  <circle cx="131" cy="191" r="4" fill="#15171a" stroke="#bcf77a" stroke-width="2"/>
</svg>`
const image=execFileSync('rsvg-convert',[],{input:panel})
const pixels=execFileSync('pngtopnm',[],{input:image})
writeFileSync('assets/setup.bmp',execFileSync('ppmtobmp',['-bpp=24'],{input:pixels}))
