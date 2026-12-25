/**
 * Make the 1K texture set out of the 2K one by leaving out the largest mip level of every KTX2 file. Nothing is decoded or
 * encoded again, so it takes a second and loses nothing.   node tools/shrink_textures.mjs [--from 2k] [--to 1k]
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { read, write } from 'three/examples/jsm/libs/ktx-parse.module.js'

const a = {}; for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1]
const from = `public/textures/${a.from ?? '2k'}`, to = `public/textures/${a.to ?? '1k'}`
mkdirSync(to, { recursive: true })
let was = 0, now = 0
for (const f of readdirSync(from).filter((n) => n.endsWith('.ktx2'))) {
  const src = readFileSync(`${from}/${f}`), k = read(src)
  if (k.levels.length < 2) throw new Error(`${f} has no mip levels`)
  k.levels.shift(); k.levelCount = k.levels.length
  // ETC1S keeps one description per image, largest level first, next to the shared codebooks
  if (k.globalData) k.globalData.imageDescs.shift()
  k.pixelWidth >>= 1; k.pixelHeight >>= 1
  const out = write(k)
  writeFileSync(`${to}/${f}`, out); was += src.length; now += out.length
}
console.log(`${to}: ${(now / 1e6).toFixed(1)} MB, from ${(was / 1e6).toFixed(1)} MB`)
