/**
 * Encode the raw maps written by blender/textures/gen.py to KTX2 (Basis Universal) and refresh the manifest.
 *   node tools/encode_textures.mjs --in <work dir> [--from 4k] [--to 4k] [--set asphalt,brick] [--kind albedo,normal] [--jobs 3] [--force 1]
 * --from is the folder of .rgba inputs, --to the folder(s) under public/textures (comma separated).
 * Colour, ORM and emissive go to ETC1S (small, colour matters most); normals to UASTC with rate-distortion optimisation.
 * Outputs newer than their input are skipped, so an interrupted run just continues.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
const root = join(dirname(self), '..')
const a = {}
for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].replace(/^--/, '')] = process.argv[i + 1]

/**
 * The bundled encoder refuses sources above 12 Mpix to protect its 2 GB heap. One 4096 x 4096 slice (16 Mpix) does fit in
 * a fresh process, so raise the limit in memory. Both places are matched by their exact surrounding bytes.
 */
function wasmFor4K() {
  const w = new Uint8Array(readFileSync(join(root, 'node_modules/ktx2-encoder/dist/basis/basis_encoder.wasm')))
  const buf = Buffer.from(w.buffer)
  for (const [sig, at] of [[[0x42, 0x80, 0x80, 0x80, 0x06, 0x56], 4], [[0x0b, 0x41, 0x80, 0x80, 0x80, 0x06, 0x0b], 5]]) {
    const p = buf.indexOf(Buffer.from(sig))
    if (p < 0 || buf.indexOf(Buffer.from(sig), p + 1) >= 0) throw new Error('ktx2-encoder changed: size limit not found, update wasmFor4K()')
    w[p + at] = 0x08 // 12 * 2^20 -> 16 * 2^20 in LEB128
  }
  return w.buffer
}

/** Tangled surfaces hide compression error well, so they can give up more bits. */
const CHAOTIC = /(grass|gravel|bark)_normal/
/** Mirror-like panes: their tilt is a few 8-bit steps, which stronger optimisation would flatten into blocks. */
const MIRROR = /facade_glass_normal/

async function encodeOne(src, dst, kind) {
  const BASIS = (await import(join(root, 'node_modules/ktx2-encoder/dist/basis/basis_encoder.js'))).default
  const mod = await BASIS({ wasmBinary: wasmFor4K(), print: () => {}, printErr: (m) => console.error(m) })
  mod.initializeBasis()
  const data = new Uint8Array(readFileSync(src))
  const n = Math.sqrt(data.length / 4)
  if (n & (n - 1)) throw new Error(`${src}: not a square power-of-two RGBA image`)
  const e = new mod.BasisEncoder()
  const srgb = kind === 'albedo' || kind === 'emissive'
  e.setDebug(false); e.setComputeStats(false); e.setStatusOutput(false)
  e.setCreateKTX2File(true)
  e.setTexType(0)
  e.setMipGen(true); e.setMipWrapping(true)
  if (kind === 'normal') {
    e.setUASTC(true)
    e.setNormalMapPreset()
    e.setMipRenormalize(true)
    e.setPackUASTCFlags(+(a.pack ?? 1))
    const lambda = +(a.rdo ?? (CHAOTIC.test(src) ? 6 : MIRROR.test(src) ? 1 : 3))
    e.setRDOUASTC(lambda > 0)
    e.setRDOUASTCQualityScalar(lambda)
    e.setRDOUASTCDictSize(+(a.dict ?? 256))
    // the default of 8 exempts every busy block, which for ground textures is all of them
    e.setRDOUASTCSkipBlockRMSThresh(lambda > 4 ? 30 : 20)
    e.setKTX2UASTCSupercompression(true)
  } else {
    e.setUASTC(false)
    e.setQualityLevel(+(a.quality ?? (kind === 'orm' ? 128 : 200)))
    e.setETC1SCompressionLevel(+(a.effort ?? 1))
  }
  e.setPerceptual(srgb); e.setMipSRGB(srgb); e.setKTX2AndBasisSRGBTransferFunc(srgb)
  if (e.setSliceSourceImage(0, data, n, n, 0) === false) throw new Error(`${src}: encoder refused the image`)
  const out = new Uint8Array(Math.ceil(n * n * 1.5) + 65536)
  const len = e.encode(out)
  if (!len) throw new Error(`${src}: encoding failed`)
  writeFileSync(dst + '.tmp', out.subarray(0, len))
  renameSync(dst + '.tmp', dst)
  e.delete()
  return len
}

if (a.one) {
  const t = Date.now()
  const len = await encodeOne(a.one, a.dst, a.kind)
  console.log(`${a.dst.split('/').slice(-2).join('/')} ${(len / 1048576).toFixed(2)} MB ${((Date.now() - t) / 1000).toFixed(0)}s`)
  process.exit(0)
}

const from = a.from ?? '4k'
const dirs = (a.to ?? from).split(',').map((d) => join(root, 'public/textures', d))
for (const d of dirs) mkdirSync(d, { recursive: true })
const sets = a.set?.split(','), kinds = a.kind?.split(',')
const [first, ...copies] = dirs
const jobs = readdirSync(join(a.in, from)).filter((f) => f.endsWith('.rgba')).map((f) => {
  const [, set, kind] = f.match(/^(.*)_(albedo|normal|orm|emissive)\.rgba$/)
  return { set, kind, src: join(a.in, from, f), name: `${set}_${kind}.ktx2` }
}).filter((j) => (!sets || sets.includes(j.set)) && (!kinds || kinds.includes(j.kind)))
  .filter((j) => a.force || dirs.some((d) => !existsSync(join(d, j.name)) || statSync(join(d, j.name)).mtimeMs < statSync(j.src).mtimeMs))
  // ETC1S first: colour is what a half-finished folder needs most
  .sort((p, q) => (p.kind === 'normal') - (q.kind === 'normal'))

const flags = ['pack', 'rdo', 'dict', 'quality', 'effort'].flatMap((k) => (a[k] ? [`--${k}`, a[k]] : []))
let failed = 0
async function worker() {
  for (let j; (j = jobs.shift());) {
    const dst = join(first, j.name)
    const code = await new Promise((r) => spawn(process.execPath, [self, '--one', j.src, '--dst', dst, '--kind', j.kind, ...flags], { stdio: 'inherit' }).on('exit', r))
    if (code) { failed++; console.error(`FAILED ${j.name}`); continue }
    for (const d of copies) writeFileSync(join(d, j.name), readFileSync(dst))
  }
}
await Promise.all(Array.from({ length: Math.min(3, +(a.jobs ?? 3)) }, worker))

const meta = join(a.in, 'meta')
const path = join(root, 'public/textures/manifest.json')
const manifest = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
for (const f of readdirSync(meta).sort()) manifest[f.replace('.json', '')] = JSON.parse(readFileSync(join(meta, f), 'utf8'))
writeFileSync(path, JSON.stringify(manifest, null, 1) + '\n')
console.log(failed ? `${failed} maps failed` : 'done')
process.exit(failed ? 1 : 0)
