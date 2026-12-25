import * as THREE from 'three'
import { dropCanvas } from '@/core/assets'
import { mulberry32 } from '@/core/rng'

const wrap = (i: number, n: number) => ((i % n) + n) % n

/** Tiling value noise on an n×n lattice, sampled at (x, y) in 0..1. */
function lattice(n: number, rand: () => number) {
  const v = Float32Array.from({ length: n * n }, rand)
  return (x: number, y: number) => {
    const fx = x * n, fy = y * n, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty)
    const a = v[wrap(iy, n) * n + wrap(ix, n)], b = v[wrap(iy, n) * n + wrap(ix + 1, n)], c = v[wrap(iy + 1, n) * n + wrap(ix, n)], d = v[wrap(iy + 1, n) * n + wrap(ix + 1, n)]
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy
  }
}

let noise: THREE.DataTexture | null = null
/** One tiling utility texture for all car and effect shaders: R fbm, G fine fbm, B sheet-metal creases, A white noise. */
export function noiseTexture(): THREE.DataTexture {
  if (noise) return noise
  const N = 256, r = mulberry32(91), data = new Uint8Array(N * N * 4)
  const coarse = [6, 12, 24, 48].map((n) => lattice(n, r)), fine = [32, 64, 128].map((n) => lattice(n, r))
  // creases: distance to the nearest edge of a jittered cell pattern, folded so ridges are sharp
  const G = 9, pts = Float32Array.from({ length: G * G * 2 }, r)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, o = (y * N + x) * 4
    let a = 0, w = 0.5, f = 0, g = 0.55
    for (const l of coarse) { a += l(u, v) * w; w *= 0.5 }
    for (const l of fine) { f += l(u, v) * g; g *= 0.5 }
    const gx = Math.floor(u * G), gy = Math.floor(v * G); let d1 = 9, d2 = 9
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = (wrap(gy + j, G) * G + wrap(gx + i, G)) * 2, d = Math.hypot(gx + i + pts[k] - u * G, gy + j + pts[k + 1] - v * G)
      if (d < d1) { d2 = d1; d1 = d } else if (d < d2) d2 = d
    }
    data[o] = Math.min(255, a * 270); data[o + 1] = Math.min(255, f * 262); data[o + 2] = Math.min(255, (d2 - d1) * 290); data[o + 3] = r() * 255
  }
  noise = new THREE.DataTexture(data, N, N)
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping; noise.magFilter = THREE.LinearFilter; noise.minFilter = THREE.LinearMipmapLinearFilter
  noise.generateMipmaps = true; noise.anisotropy = 4; noise.needsUpdate = true
  return noise
}

const plates = new Map<number, THREE.Texture>()
/** traffic never stops coming, so cars share a fixed set of plates; two alike are rarely in view together */
const PLATES = 32
/** Fictional registration plate. */
export function plateTexture(id: string): THREE.Texture {
  const slot = ([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 17) >>> 0) % PLATES
  let t = plates.get(slot)
  if (t) return t
  const r = mulberry32(slot * 7919 + 17), pick = (s: string) => s[Math.floor(r() * s.length)]
  const text = `${pick('ABCDEFGHKLMNPRSTVX')}${pick('ABCDEFGHKLMNPRSTVX')} ${pick('123456789')}${pick('0123456789')}${pick('0123456789')} ${pick('ABCDEFGHKLMNPRSTVX')}`
  const c = document.createElement('canvas'); c.width = 512; c.height = 128
  const x = c.getContext('2d')!
  x.fillStyle = '#eceee8'; x.fillRect(0, 0, 512, 128); x.strokeStyle = '#16181a'; x.lineWidth = 6; x.strokeRect(6, 6, 500, 116)
  x.fillStyle = '#0d4f8b'; x.fillRect(9, 9, 46, 110); x.fillStyle = '#fff'; x.font = '700 26px Archivo Variable, Arial'; x.textAlign = 'center'; x.fillText('AC', 32, 106)
  x.fillStyle = '#111416'; x.font = '700 92px "B612 Mono", Menlo, monospace'; x.textBaseline = 'middle'; x.fillText(text, 284, 70, 430)
  t = dropCanvas(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  plates.set(slot, t)
  return t
}

let blank: THREE.DataTexture | null = null
/** Undamaged cars all share this 1×1 black texture. */
export function blankTexture(): THREE.DataTexture {
  if (!blank) { blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); blank.needsUpdate = true }
  return blank
}

let white: THREE.DataTexture | null = null
export function whiteTexture(): THREE.DataTexture {
  if (!white) { white = new THREE.DataTexture(new Uint8Array([222, 224, 218, 255]), 1, 1); white.colorSpace = THREE.SRGBColorSpace; white.needsUpdate = true }
  return white
}
