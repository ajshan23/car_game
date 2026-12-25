/** Draws the app icons: the two slanted marks of the start gantry on tarmac, with a strip of race kerb.   node tools/icons.mjs */
import { mkdirSync, writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const TAR = [12, 14, 16], TOP = [30, 34, 38], SODIUM = [255, 163, 31], KERB = [217, 43, 28], CHALK = [240, 237, 228]
/** colour at (x, y) in a unit square; `pad` keeps the drawing inside a maskable icon's safe circle */
function at(x, y, pad) {
  const u = (x - 0.5) / (1 - pad) + 0.5, v = (y - 0.5) / (1 - pad) + 0.5
  const lean = u + (v - 0.5) * 0.42
  if (v > 0.19 && v < 0.69) for (const c of [0.36, 0.6]) if (Math.abs(lean - c) < 0.078) return mix([255, 190, 82], SODIUM, (v - 0.19) / 0.5)
  if (v > 0.775 && v < 0.845 && u > 0.13 && u < 0.87) return Math.floor((u - 0.13) / 0.1057) % 2 ? CHALK : KERB
  return mix(TOP, TAR, Math.min(1, y * 1.25))
}
function png(size, pad, round) {
  const S = 4, raw = Buffer.alloc(size * (size * 4 + 1))
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, a = 0
    for (let q = 0; q < S * S; q++) {
      const x = (i + ((q % S) + 0.5) / S) / size, y = (j + (Math.floor(q / S) + 0.5) / S) / size
      const dx = Math.max(Math.abs(x - 0.5) - 0.5 + round, 0), dy = Math.max(Math.abs(y - 0.5) - 0.5 + round, 0)
      if (Math.hypot(dx, dy) > round && round) continue
      const c = at(x, y, pad); r += c[0]; g += c[1]; b += c[2]; a++
    }
    const o = j * (size * 4 + 1) + 1 + i * 4
    if (a) { raw[o] = r / a; raw[o + 1] = g / a; raw[o + 2] = b / a; raw[o + 3] = (255 * a) / (S * S) }
  }
  const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length, 0); t.copy(out, 4); out.writeUInt32BE(crc32(t) >>> 0, data.length + 8); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
mkdirSync('public/icons', { recursive: true })
for (const [name, size, pad, round] of [['icon-192', 192, 0.06, 0.2], ['icon-512', 512, 0.06, 0.2], ['maskable-512', 512, 0.24, 0], ['apple-touch-icon', 180, 0.1, 0]]) writeFileSync(`public/icons/${name}.png`, png(size, pad, round))
