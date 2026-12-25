import * as THREE from 'three'
import { mulberry32 } from '@/core/rng'

/** Periodic value noise on an n×n lattice, evaluated at (x, y) in lattice units. */
function lattice(n: number, seed: number) {
  const r = mulberry32(seed), v = Float32Array.from({ length: n * n }, () => r())
  return (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, w = y - j, a = u * u * u * (u * (u * 6 - 15) + 10), b = w * w * w * (w * (w * 6 - 15) + 10)
    const g = (p: number, q: number) => v[(((q % n) + n) % n) * n + (((p % n) + n) % n)]
    return (g(i, j) * (1 - a) + g(i + 1, j) * a) * (1 - b) + (g(i, j + 1) * (1 - a) + g(i + 1, j + 1) * a) * b
  }
}
let tex: THREE.DataTexture | null = null
/** 256² tiling noise shared by every world shader: R fbm from 8 cells, G fbm from 16 cells, B fine from 64 cells, A white. */
export function noiseTexture(): THREE.DataTexture {
  if (tex) return tex
  const N = 256, d = new Uint8Array(N * N * 4), w = mulberry32(5)
  const oct = (base: number, seed: number, k: number) => { const fs = Array.from({ length: k }, (_, i) => lattice(base << i, seed + i)); return (x: number, y: number) => { let s = 0, a = 0.5, t = 0; for (let i = 0; i < k; i++) { const m = (base << i) / N; s += fs[i](x * m, y * m) * a; t += a; a *= 0.5 } return s / t } }
  const a = oct(8, 11, 4), b = oct(16, 31, 3), c = oct(64, 57, 2)
  const st = (v: number) => Math.max(0, Math.min(255, Math.round((0.5 + (v - 0.5) * 1.6) * 255)))
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4; d[i] = st(a(x, y)); d[i + 1] = st(b(x, y)); d[i + 2] = st(c(x, y)); d[i + 3] = Math.floor(w() * 256) }
  tex = new THREE.DataTexture(d, N, N, THREE.RGBAFormat)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true
  return tex
}
