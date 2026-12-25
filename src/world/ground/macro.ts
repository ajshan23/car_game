/** Low-frequency maps painted once at load: what a road looks like after ten years of traffic, and where paths run through the park. */
import * as THREE from 'three'
import { dropCanvas } from '@/core/assets'
import { budget } from '@/core/budget'
import { mulberry32 } from '@/core/rng'
import { CIRCUIT, CIRCUIT_LENGTH, LAKE, ROADS, RING_HW, roadAt } from '../layout'
import { PATHS } from '../plan/streets'
import { TREES } from '../plan/trees'

/** Minimum-curvature line round the circuit as lateral offsets (positive = left), by relaxing an elastic band at falling scales. */
export const RACING_LINE: Float32Array = (() => {
  const n = CIRCUIT.length, o = new Float32Array(n)
  for (const span of [24, 16, 10, 6, 3, 2]) for (let it = 0; it < 90; it++) for (let i = 0; i < n; i++) {
    const a = CIRCUIT[(i - span + n) % n], b = CIRCUIT[(i + span) % n], p = CIRCUIT[i], oa = o[(i - span + n) % n], ob = o[(i + span) % n]
    const mx = (a.x + a.nx * oa + b.x + b.nx * ob) / 2, mz = (a.z + a.nz * oa + b.z + b.nz * ob) / 2
    const t = (mx - p.x) * p.nx + (mz - p.z) * p.nz
    o[i] = Math.max(-(p.wr - 1.5), Math.min(p.wl - 1.5, o[i] + (t - o[i]) * 0.6))
  }
  return o
})()

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: false })!; return { c, g } }
const texture = (c: HTMLCanvasElement) => { const t = dropCanvas(new THREE.CanvasTexture(c)); t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8; return t }

/** R rubber and grime, G newer resurfaced stretches, B polished wheel paths. Covers x,z ∈ [-500, 500]. */
export function roadMacro(): THREE.Texture {
  const N = budget().paintMap, k = N / 1000, { c, g } = canvas(N, N)
  g.fillStyle = '#000'; g.fillRect(0, 0, N, N); g.globalCompositeOperation = 'lighter'
  g.setTransform(k, 0, 0, k, N / 2, N / 2); g.lineCap = 'butt'; g.lineJoin = 'round'
  const r = mulberry32(17)
  // wheel paths in every lane
  for (const road of ROADS) for (const lat of [1.75, 5.25, -1.75, -5.25]) for (const t of [-0.78, 0.78]) {
    g.strokeStyle = `rgba(0,0,255,${0.2 + r() * 0.14})`; g.lineWidth = 0.55; g.beginPath()
    for (let s = 0; s <= road.length; s += 3) { const p = roadAt(road, s), o = lat + t; g.lineTo(p.x + p.tz * o, p.z - p.tx * o) }
    g.stroke()
  }
  // whole stretches laid at different times
  for (const road of ROADS) for (let s = 30 + r() * 60; s < road.length - 40; s += 90 + r() * 160) {
    const len = 14 + r() * 46, half = r() < 0.5, sg = r() < 0.5 ? 1 : -1
    g.strokeStyle = `rgba(0,${120 + Math.floor(r() * 120)},0,1)`; g.lineWidth = half ? road.hw : road.hw * 2; g.beginPath()
    for (let q = s; q <= s + len; q += 2) { const p = roadAt(road, q), o = half ? (sg * road.hw) / 2 : 0; g.lineTo(p.x + p.tz * o, p.z - p.tx * o) }
    g.stroke()
  }
  // rubbered-in racing line: wide soft band, narrow dark core, heavier where the line bends
  for (const [w, a] of [[5, 0.16], [3.4, 0.2], [2.2, 0.24], [1.2, 0.16]]) for (let i = 0; i < CIRCUIT.length; i += 4) {
    const p0 = CIRCUIT[i], heavy = Math.min(1, 0.55 + Math.abs(p0.k) * 26)
    g.strokeStyle = `rgba(255,0,0,${a * heavy})`; g.lineWidth = w; g.beginPath()
    for (let j = 0; j <= 4; j++) { const q = (i + j) % CIRCUIT.length, p = CIRCUIT[q], o = RACING_LINE[q]; g.lineTo(p.x + p.nx * o, p.z + p.nz * o) }
    g.stroke()
  }
  // oil and tyre grime where traffic queues
  for (let i = 0; i < 900; i++) { const road = ROADS[Math.floor(r() * ROADS.length)], p = roadAt(road, r() * road.length), o = (r() * 2 - 1) * road.hw * 0.9, q = 0.3 + r() * 1.1; g.fillStyle = `rgba(255,0,0,${0.05 + r() * 0.16})`; g.beginPath(); g.ellipse(p.x + p.tz * o, p.z - p.tx * o, q, q * 0.6, r() * 3, 0, 7); g.fill() }
  return texture(c)
}
/** Park map over x ∈ [-512, 512], z ∈ [-512, 512]: R path wear, G shade and litter under trees, B mown grass round the lake and verges. */
export function parkMap(): THREE.Texture {
  const N = budget().parkMap, k = N / 1024, { c, g } = canvas(N, N)
  g.fillStyle = '#000'; g.fillRect(0, 0, N, N); g.globalCompositeOperation = 'lighter'
  g.setTransform(k, 0, 0, k, N / 2, N / 2); g.lineCap = 'round'; g.lineJoin = 'round'
  // soft discs under the canopies; a pre-rendered sprite is far faster than thousands of gradients
  const sp = canvas(64, 64), gr = sp.g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(0,255,0,.85)'); gr.addColorStop(0.55, 'rgba(0,255,0,.5)'); gr.addColorStop(1, 'rgba(0,255,0,0)'); sp.g.fillStyle = gr; sp.g.fillRect(0, 0, 64, 64)
  for (const t of TREES) if (t.kind !== 'palm') { const q = (t.kind === 'pine' ? 3.6 : 4.8) * t.scale; g.drawImage(sp.c, t.x - q, t.z - q, q * 2, q * 2) }
  g.strokeStyle = 'rgba(0,0,255,1)'; g.lineWidth = 9
  { const p = ROADS[0]; g.lineWidth = (RING_HW + 7) * 2; g.beginPath(); for (let s = 0; s < CIRCUIT_LENGTH && s < p.length; s += 4) { const q = roadAt(p, s); g.lineTo(q.x, q.z) } g.stroke() }
  g.beginPath(); g.ellipse(LAKE.x, LAKE.z, LAKE.rx * 1.5, LAKE.rz * 1.7, 0, 0, 7); g.fillStyle = 'rgba(0,0,255,1)'; g.fill()
  for (const [w, a] of [[2.6, 0.25], [1.2, 0.35], [0, 0.6]]) for (const p of PATHS) { g.strokeStyle = `rgba(255,0,0,${a})`; g.lineWidth = p.hw * 2 + w; g.beginPath(); for (const [x, z] of p.pts) g.lineTo(x, z); if (p.closed) g.closePath(); g.stroke() }
  return texture(c)
}
