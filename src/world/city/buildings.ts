/** Turns the plan's plain boxes into architecture. Everything is written into per-block Meshers keyed by material. */
import * as THREE from 'three'
import { mulberry32 } from '@/core/rng'
import { roadSDF } from '../layout'
import { FLOOR_H, GROUND_FLOOR, PARAPET, type Building } from '../plan/buildings'
import { Mesher } from '../kit/mesher'
import { matte, metal } from '../kit/solid'
import { BRANDS, brandUv } from '../structures/brands'
import type { Mat } from './materials'

export type Kit = (m: Mat) => Mesher
const lin = (hex: string) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b] as const }
const PLASTER = ['#f1e3c6', '#e9c9a0', '#e8b48c', '#dfe0d6', '#cfd6cf', '#f0d9b4', '#d9a58a', '#e6d2c0', '#c9cfd8', '#f3ead8', '#d8b27c'].map(lin)
const SHUTTER = ['#2f4a3a', '#3c5a6b', '#6a2f28', '#4b3a2a', '#d8d4c8', '#2c3440'].map(lin)
const AWNING = ['#1f5a45', '#a8322d', '#24407c', '#8a5a1e', '#3a3a3e'].map(lin)
const G = 0.15 // pavement level
const ROT = [0, Math.PI / 2, Math.PI, -Math.PI / 2]

/** One wall of a box building in a frame where +X runs left to right for a viewer outside and +Z points out. */
interface Side { i: number; hw: number; off: number; open: boolean; street: boolean; frame(m: Mesher): Mesher }
function sides(b: Building): Side[] {
  return ROT.map((rot, i) => {
    const hw = (i % 2 ? b.d : b.w) / 2, off = (i % 2 ? b.w : b.d) / 2, a = b.yaw + rot, nx = Math.sin(a), nz = Math.cos(a)
    return { i, hw, off, open: !!((b.open >> i) & 1), street: roadSDF(b.x + nx * (off + 3), b.z + nz * (off + 3)) < 12, frame: (m) => m.frame(b.x, 0, b.z, a) }
  })
}
const wall = (m: Mesher, x0: number, x1: number, y0: number, y1: number, z: number, u0: number, v0: number, u1: number, v1: number) => m.quad(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, u0, v0, u1, v1)
/** Wall in metres, for tiling materials. */
const plain = (m: Mesher, x0: number, x1: number, y0: number, y1: number, z: number) => wall(m, x0, x1, y0, y1, z, x0, y0, x1, y1)

const FACADE_BAY = { glass: 3.5, office: 3.5, resi: 3.25 } as const
/** Facade tiles laid so whole bays meet at the corners and floors at the storey lines. */
function facadeSides(k: Kit, b: Building, S: Side[], set: 'glass' | 'office' | 'resi', y0: number, floors: number, tint: readonly [number, number, number], seed: number, out = 0) {
  const m = k(set), h = floors * FLOOR_H[b.style], bay = FACADE_BAY[set], r = mulberry32(seed)
  for (const s of S) {
    const n = Math.max(1, Math.round((s.hw * 2) / bay)), u = Math.floor(r() * 4) / 4, v = Math.floor(r() * 4) / 4
    s.frame(m).tint(tint[0], tint[1], tint[2], ((seed >> 3) % 251) / 255)
    wall(m, -s.hw - out, s.hw + out, y0, y0 + h, s.off + out, u, v, u + n / 4, v + floors / 4)
  }
}
/** Slab-like ring round the building, from inner to outer face. */
function ring(m: Mesher, S: Side[], y0: number, y1: number, out: number, inn = 0) {
  for (const s of S) { s.frame(m); m.box(-s.hw - out, y0, s.off - inn, s.hw + out, y1, s.off + out, inn > 0 ? 'lr' : 'klr') }
}

/** Shops and entrances along the ground floor. */
function groundFloor(k: Kit, b: Building, S: Side[], r: () => number, tint: readonly [number, number, number]) {
  const lobbyLed = b.part === 'podium' && b.style === 'glass'
  for (const s of S) {
    const n = Math.max(1, Math.round((s.hw * 2) / 3.5)), bw = (s.hw * 2) / n, door = Math.floor(n / 2)
    if (!s.open) { const c = s.frame(k('concrete')); c.tint(0.62, 0.6, 0.57, 0.6); plain(c, -s.hw, s.hw, 0, GROUND_FLOOR, s.off); continue }
    if (b.part === 'slab' && !s.street && b.style !== 'glass' && b.style !== 'office') { // courtyard side: homes and a stair door
      const p = s.frame(k('stucco')), t = PLASTER[b.seed % 3]; p.tint(t[0], t[1], t[2], 0.7); plain(p, -s.hw, s.hw, 0, GROUND_FLOOR, s.off); const q = s.frame(k('trim')); q.tint(0.34, 0.32, 0.29, matte(0.9)); q.box(-s.hw, 0, s.off, s.hw, 0.8, s.off + 0.05, 'kblr')
      for (let i = 0; i < n; i++) { const x = -s.hw + (i + 0.5) * bw; if (i !== door) { casement(k, s, x, 1.45, r, { w: 1.4, h: 1.8 }); continue } q.tint(0.09, 0.12, 0.11, matte(0.4)); q.box(x - 0.75, G, s.off, x + 0.75, 2.9, s.off + 0.06, 'k'); q.tint(0.5, 0.48, 0.43, matte(0.8)); q.box(x - 1.2, 3.0, s.off, x + 1.2, 3.14, s.off + 1.1, 'k') }
      continue
    }
    const set = 0.32, c = s.frame(k('concrete'))
    c.tint(tint[0] * 0.92, tint[1] * 0.92, tint[2] * 0.92, 0.75)
    // piers at the bay lines, plinth and lintel: the shop fronts sit back between them
    for (let i = 0; i <= n; i++) { const x = -s.hw + i * bw, w = i === 0 || i === n ? 0.3 : 0.19; c.box(Math.max(-s.hw, x - w), 0, s.off - set, Math.min(s.hw, x + w), GROUND_FLOOR - 0.5, s.off + 0.02, 'btk') }
    c.box(-s.hw, GROUND_FLOOR - 0.52, s.off - set, s.hw, GROUND_FLOOR, s.off + 0.02, 'tk')
    for (let i = 0; i < n; i++) {
      const x0 = -s.hw + i * bw, x1 = x0 + bw, q = r()
      if (!s.street && q < 0.55) { // back lanes: roller doors and louvres
        const p = s.frame(k('panel')); p.tint(0.5, 0.5, 0.5, 0.55); plain(p, x0, x1, 0, GROUND_FLOOR, s.off - set); continue
      }
      if (lobbyLed || (b.part !== 'house' && i === door) || b.part === 'hall') { // glazed lobby with entrance
        const g = s.frame(k('lobby')), t = PLASTER[(b.seed + s.i) % PLASTER.length]; g.tint(t[0], t[1], t[2], ((b.seed + i) % 255) / 255)
        plain(g, x0, x1, G, GROUND_FLOOR, s.off - set)
        const f = s.frame(k('trim')); f.tint(0.05, 0.052, 0.055, metal(0.35))
        for (const x of [x0 + bw / 3, x0 + (bw * 2) / 3]) f.box(x - 0.03, G, s.off - set, x + 0.03, GROUND_FLOOR - 0.5, s.off - set + 0.07, 'bk')
        f.box(x0, 2.62, s.off - set, x1, 2.7, s.off - set + 0.08, 'k')
        if (i === door) { // canopy and door pulls
          f.box(x0 - 0.5, 3.15, s.off, x1 + 0.5, 3.3, s.off + 1.9, 'k'); f.tint(0.6, 0.6, 0.6, metal(0.25)); for (const e of [-0.09, 0.09]) f.box(x0 + bw / 2 + e - 0.018, 0.9, s.off - set + 0.02, x0 + bw / 2 + e + 0.018, 2.1, s.off - set + 0.09, '')
          const l = s.frame(k('sign')); l.tint(1, 0.86, 0.66, 0.35); for (let j = 0; j < 3; j++) l.quad(x0 + 0.4 + (j * (bw - 1)) / 2.4, 3.145, s.off + 1.05, x0 + 0.4 + (j * (bw - 1)) / 2.4, 3.145, s.off + 0.85, x0 + 0.65 + (j * (bw - 1)) / 2.4, 3.145, s.off + 0.85, x0 + 0.65 + (j * (bw - 1)) / 2.4, 3.145, s.off + 1.05)
        }
        continue
      }
      const cell = Math.floor(r() * 4), m = s.frame(k('shop')); m.tint(1, 1, 1, ((b.seed + i * 31) % 255) / 255)
      wall(m, x0, x1, G, GROUND_FLOOR + 0.0, s.off - set, cell / 4, 0, (cell + 1) / 4, 1)
      if (cell % 2 === 0 && s.street) awning(s.frame(k('solid')), x0 + 0.22, x1 - 0.22, s.off - set + 0.04, cell === 0 ? AWNING[0] : AWNING[1])
      if (r() < 0.22) blade(k, s, x1 - 0.05, r)
    }
  }
}
function awning(m: Mesher, x0: number, x1: number, z: number, col: readonly [number, number, number]) {
  const n = 8, w = (x1 - x0) / n, y0 = 3.12, y1 = 2.62, out = 1.35
  for (let i = 0; i < n; i++) {
    const a = x0 + i * w, b = a + w
    if (i % 2) m.tint(0.72, 0.7, 0.65, matte(0.9)); else m.tint(col[0], col[1], col[2], matte(0.9))
    m.quad(a, y1, z + out, b, y1, z + out, b, y0, z, a, y0, z); m.quad(b, y1 - 0.01, z + out, a, y1 - 0.01, z + out, a, y0 - 0.01, z, b, y0 - 0.01, z)
    m.quad(a, y1 - 0.24, z + out, b, y1 - 0.24, z + out, b, y1, z + out, a, y1, z + out); m.quad(b, y1 - 0.24, z + out - 0.01, a, y1 - 0.24, z + out - 0.01, a, y1, z + out - 0.01, b, y1, z + out - 0.01)
  }
  m.tint(col[0] * 0.8, col[1] * 0.8, col[2] * 0.8, matte(0.9)); m.tri(x0, y0, z, x0, y1, z, x0, y1, z + out, [0, 0, 0, 0, 0, 0]); m.tri(x1, y0, z, x1, y1, z + out, x1, y1, z, [0, 0, 0, 0, 0, 0])
  m.tint(0.2, 0.2, 0.2, metal(0.4)); for (const x of [x0 + 0.03, x1 - 0.03]) m.bar(x, 2.35, z, x, y1 - 0.02, z + out - 0.05, 0.012, 4)
}
/** Projecting light box with bracket. */
function blade(k: Kit, s: Side, x: number, r: () => number) {
  const c = [[1, 0.35, 0.2], [0.25, 0.75, 1], [1, 0.8, 0.35], [0.4, 1, 0.65]][Math.floor(r() * 4)], m = s.frame(k('sign')), y = 3.0, z = s.off + 0.25
  // a lit edge in one colour, the emblem of a local firm on both faces
  m.tint(c[0], c[1], c[2], 0.22); m.box(x - 0.05, y, z, x + 0.05, y + 0.62, z + 0.76, 'rl')
  const [u0, v0, , v1] = brandUv(Math.floor(r() * BRANDS)), u1 = u0 + 0.078, e = s.frame(k('brand')); e.tint(1, 1, 1, 1)
  e.quad(x + 0.052, y, z + 0.76, x + 0.052, y, z, x + 0.052, y + 0.62, z, x + 0.052, y + 0.62, z + 0.76, u0, v0, u1, v1); e.quad(x - 0.052, y, z, x - 0.052, y, z + 0.76, x - 0.052, y + 0.62, z + 0.76, x - 0.052, y + 0.62, z, u0, v0, u1, v1)
  const f = s.frame(k('trim')); f.tint(0.03, 0.03, 0.03, metal(0.5)); f.box(x - 0.065, y - 0.02, z - 0.02, x + 0.065, y, z + 0.78, ''); f.box(x - 0.065, y + 0.62, z - 0.02, x + 0.065, y + 0.64, z + 0.78, ''); f.bar(x, y + 0.68, s.off, x, y + 0.68, z + 0.74, 0.015, 5)
}
/** Real balconies in front of the French windows painted on tile bays 0 and 2. */
function balconies(k: Kit, s: Side, y0: number, floors: number, u: number) {
  const n = Math.max(1, Math.round((s.hw * 2) / 3.25)), bw = (s.hw * 2) / n, off = Math.round(u * 4), out = 0.95
  for (let i = 0; i < n; i++) {
    if ((i + off) % 2) continue
    const x = -s.hw + (i + 0.5) * bw
    for (let f = 0; f < floors; f++) {
      const y = y0 + f * 3.25, w = 1.36, m = s.frame(k('solid')); m.tint(0.6, 0.57, 0.51, matte(0.8)); m.box(x - w, y - 0.13, s.off, x + w, y + 0.03, s.off + out, 'k')
      for (const e of [-0.95, 0.95]) m.box(x + e - 0.07, y - 0.36, s.off, x + e + 0.07, y - 0.13, s.off + 0.5, 'kt')
      const g = s.frame(k('rail')), a = y + 0.03, b = y + 1.02
      g.quad(x - w + 0.03, a, s.off + out - 0.04, x + w - 0.03, a, s.off + out - 0.04, x + w - 0.03, b, s.off + out - 0.04, x - w + 0.03, b, s.off + out - 0.04, 0, 0, w * 2 - 0.06, 1)
      for (const e of [-1, 1]) g.quad(x + e * (w - 0.03), a, s.off, x + e * (w - 0.03), a, s.off + out - 0.04, x + e * (w - 0.03), b, s.off + out - 0.04, x + e * (w - 0.03), b, s.off, 0, 0, out, 1)
    }
  }
}

/** Casement window cut out of the residential tile, with stone sill and lintel. */
function casement(k: Kit, s: Side, x: number, y: number, r: () => number, o: { shutter?: readonly [number, number, number]; w?: number; h?: number; arch?: boolean }) {
  const bay = r() < 0.5 ? 1 : 3, fl = Math.floor(r() * 4), w = (o.w ?? 1.2) / 2, h = o.h ?? 1.62, z = s.off
  const uc = (bay + 0.5) / 4, du = 0.228 / 4, v0 = (fl + 0.278) / 4, v1 = (fl + 0.812) / 4
  const m = s.frame(k('resi')); m.tint(1, 1, 1, r()); wall(m, x - w, x + w, y, y + h, z + 0.012, uc - du, v0, uc + du, v1)
  const t = s.frame(k('trim')); t.tint(0.56, 0.53, 0.47, matte(0.85)); t.box(x - w - 0.1, y - 0.09, z, x + w + 0.1, y, z + 0.13, 'k'); t.box(x - w - 0.08, y + h, z, x + w + 0.08, y + h + 0.13, z + 0.06, 'k')
  t.box(x - w - 0.07, y, z, x - w, y + h, z + 0.045, 'ktb'); t.box(x + w, y, z, x + w + 0.07, y + h, z + 0.045, 'ktb')
  if (o.shutter) for (const e of [-1, 1]) {
    const a = x + e * (w + 0.08), q = x + e * (w + 0.62); t.tint(o.shutter[0], o.shutter[1], o.shutter[2], matte(0.65)); t.box(Math.min(a, q), y, z + 0.02, Math.max(a, q), y + h, z + 0.065, 'kb')
    t.tint(o.shutter[0] * 0.55, o.shutter[1] * 0.55, o.shutter[2] * 0.55, matte(0.8)); for (const [p0, p1] of [[0.07, 0.48], [0.54, 0.95]]) wall(t, Math.min(a, q) + 0.07, Math.max(a, q) - 0.07, y + h * p0, y + h * p1, z + 0.067, 0, 0, 1, 1)
  }
}
function windowsRow(k: Kit, s: Side, y0: number, floors: number, fh: number, r: () => number, o: Parameters<typeof casement>[5], pitch: number) {
  const n = Math.max(1, Math.floor((s.hw * 2 - 0.8) / pitch)), bw = (s.hw * 2) / n
  for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) casement(k, s, -s.hw + (i + 0.5) * bw, y0 + f * fh + 0.85, r, o)
}

/* ───────── roofs ───────── */
function flatRoof(k: Kit, b: Building, S: Side[], tint: readonly [number, number, number], coping: readonly [number, number, number]) {
  const y = b.h - PARAPET, m = k('roof').frame(b.x, 0, b.z, b.yaw); m.tint(1, 1, 1, 0.8)
  m.quad(-b.w / 2, y, b.d / 2, b.w / 2, y, b.d / 2, b.w / 2, y, -b.d / 2, -b.w / 2, y, -b.d / 2, 0, 0, b.w, b.d)
  const c = k('concrete'); c.tint(tint[0], tint[1], tint[2], 0.7)
  for (const s of S) { s.frame(c); plain(c, -s.hw, s.hw, y, b.h, s.off); c.quad(s.hw - 0.3, y, s.off - 0.3, -s.hw + 0.3, y, s.off - 0.3, -s.hw + 0.3, b.h, s.off - 0.3, s.hw - 0.3, b.h, s.off - 0.3, 0, 0, s.hw * 2, PARAPET) }
  const t = k('solid'); t.tint(coping[0], coping[1], coping[2], matte(0.6))
  for (const s of S) { s.frame(t); t.box(-s.hw - 0.06, b.h, s.off - 0.36, s.hw + 0.06, b.h + 0.07, s.off + 0.06, '') }
}
function plant(k: Kit, b: Building, r: () => number, clear?: { x0: number; x1: number; z0: number; z1: number }) {
  const y = b.h - PARAPET, big = b.w * b.d > 500, n = Math.round((b.w * b.d) / 110) + 1, m = k('trim').frame(b.x, 0, b.z, b.yaw)
  const ok = (x: number, z: number, a: number) => Math.abs(x) < b.w / 2 - a - 0.8 && Math.abs(z) < b.d / 2 - a - 0.8 && !(clear && x + b.x > clear.x0 - a - 1 && x + b.x < clear.x1 + a + 1 && z + b.z > clear.z0 - a - 1 && z + b.z < clear.z1 + a + 1)
  const at = (a: number): [number, number] | null => { for (let i = 0; i < 12; i++) { const x = (r() - 0.5) * b.w, z = (r() - 0.5) * b.d; if (ok(x, z, a)) return [x, z] } return null }
  const p0 = at(2.2)
  if (p0) { const [x, z] = p0, c = k('concrete').frame(b.x, 0, b.z, b.yaw); c.tint(0.7, 0.68, 0.64, 0.6); const w = big ? 3 : 1.6, h = big ? 3.4 : 2.6; c.box(x - w, y, z - 1.8, x + w, y + h, z + 1.8); m.tint(0.12, 0.13, 0.14, matte(0.5)); m.box(x - 0.5, y, z + 1.8, x + 0.5, y + 2.1, z + 1.84) }
  for (let i = 0; i < n; i++) {
    const q = at(1.3); if (!q) continue; const [x, z] = q, s = 0.8 + r() * 0.5
    m.tint(0.45, 0.46, 0.46, metal(0.55)); m.box(x - s, y + 0.25, z - s * 0.8, x + s, y + 1.35, z + s * 0.8, ''); m.tint(0.08, 0.08, 0.085, matte(0.7)); m.box(x - s, y, z - s * 0.8, x - s + 0.1, y + 0.25, z + s * 0.8); m.box(x + s - 0.1, y, z - s * 0.8, x + s, y + 0.25, z + s * 0.8)
    m.cyl(x, z, y + 1.35, y + 1.42, s * 0.6, s * 0.6, 14); m.tint(0.3, 0.3, 0.3, metal(0.5)); m.box(x - s * 0.6, y + 1.42, z - 0.03, x + s * 0.6, y + 1.45, z + 0.03); m.box(x - 0.03, y + 1.42, z - s * 0.6, x + 0.03, y + 1.45, z + s * 0.6)
  }
  if (big && r() < 0.6) { const q = at(2); if (q) { const [x, z] = q; m.tint(0.5, 0.51, 0.52, metal(0.5)); let len = 4 + r() * 8; while (len > 1 && !ok(x + len, z, 0.4)) len -= 1; m.box(x, y + 0.4, z - 0.35, x + len, y + 1.0, z + 0.35, ''); for (let i = 0; i < len; i += 2) m.box(x + i, y, z - 0.3, x + i + 0.08, y + 0.4, z + 0.3) } }
  if (r() < 0.45) { const q = at(0.6); if (q) { const [x, z] = q; m.tint(0.35, 0.35, 0.36, metal(0.4)); m.cyl(x, z, y, y + 5 + r() * 4, 0.05, 0.02, 6); for (let i = 0; i < 3; i++) m.box(x - 0.5, y + 3 + i * 0.6, z - 0.015, x + 0.5, y + 3.03 + i * 0.6, z + 0.015, '') } }
}
function gableRoof(k: Kit, b: Building, wallMat: Mat, tint: readonly [number, number, number], r: () => number) {
  const alongX = (b.open & 5) !== 0 || (b.open & 10) === 0, L = (alongX ? b.w : b.d) / 2, D = (alongX ? b.d : b.w) / 2, rise = D * (0.62 + r() * 0.2), e = 0.42, y = b.h, a = b.yaw + (alongX ? 0 : Math.PI / 2)
  const t = k('tiles').frame(b.x, 0, b.z, a), c = [[0.42, 0.16, 0.085], [0.36, 0.14, 0.08], [0.47, 0.2, 0.1], [0.3, 0.13, 0.085]][Math.floor(r() * 4)]
  t.tint(c[0], c[1], c[2], 1)
  const slope = Math.hypot(D + e, rise * (1 + e / D)), dy = rise * (e / D), gl = 0.12
  t.quad(-L - gl, y - dy, D + e, L + gl, y - dy, D + e, L + gl, y + rise, 0, -L - gl, y + rise, 0, 0, 0, L * 2 + gl * 2, slope)
  t.quad(L + gl, y - dy, -D - e, -L - gl, y - dy, -D - e, -L - gl, y + rise, 0, L + gl, y + rise, 0, 0, 0, L * 2 + gl * 2, slope)
  const w = k(wallMat).frame(b.x, 0, b.z, a); w.tint(tint[0], tint[1], tint[2], 0.75)
  w.tri(L, y, D, L, y, -D, L, y + rise, 0, [0, 0, D * 2, 0, D, rise]); w.tri(-L, y, -D, -L, y, D, -L, y + rise, 0, [0, 0, D * 2, 0, D, rise])
  const m = k('trim').frame(b.x, 0, b.z, a); m.tint(0.1, 0.07, 0.045, matte(0.8))
  for (const s of [1, -1]) { // soffit, fascia and gutter
    m.box(-L - gl, y - dy - 0.14, s > 0 ? D + e - 0.04 : -D - e, L + gl, y - dy + 0.02, s > 0 ? D + e : -D - e + 0.04, ''); s > 0 ? m.quad(-L, y - dy - 0.12, D, L, y - dy - 0.12, D, L, y - dy - 0.12, D + e, -L, y - dy - 0.12, D + e) : m.quad(-L, y - dy - 0.12, -D - e, L, y - dy - 0.12, -D - e, L, y - dy - 0.12, -D, -L, y - dy - 0.12, -D)
    m.tint(0.2, 0.21, 0.22, metal(0.5)); m.bar(-L - gl, y - dy - 0.02, s * (D + e + 0.07), L + gl, y - dy - 0.02, s * (D + e + 0.07), 0.07, 6); m.bar(L - 0.2, y - dy - 0.06, s * (D + e * 0.3 + 0.12), L - 0.2, G, s * (D + 0.07), 0.04, 5); m.tint(0.1, 0.07, 0.045, matte(0.8))
  }
  t.tint(c[0] * 0.8, c[1] * 0.8, c[2] * 0.8, 1); t.bar(-L - gl, y + rise + 0.01, 0, L + gl, y + rise + 0.01, 0, 0.12, 8)
  if (r() < 0.75) { const x = (r() - 0.5) * L * 1.3, z = (r() < 0.5 ? -1 : 1) * D * 0.35, q = k('brick').frame(b.x, 0, b.z, a), top = y + rise + 0.9; q.tint(0.9, 0.85, 0.8, 0.5); q.box(x - 0.4, y + rise * 0.4, z - 0.3, x + 0.4, top, z + 0.3); m.tint(0.5, 0.47, 0.42, matte(0.9)); m.box(x - 0.46, top, z - 0.36, x + 0.46, top + 0.09, z + 0.36, ''); t.tint(c[0], c[1], c[2], 1); for (const o of [-0.18, 0.18]) t.cyl(x + o, z, top + 0.09, top + 0.45, 0.1, 0.08, 8) }
  if (r() < 0.4) for (const s of [1, -1]) { const x = (r() - 0.5) * L, z = D * 0.5, yy = y + rise * (1 - z / D) + 0.03, g = k('lobby').frame(b.x, 0, b.z, a + (s > 0 ? 0 : Math.PI)); g.tint(0.5, 0.45, 0.4, r()); const q = 0.45, dz = 0.5; g.quad(x - q, yy - (rise / D) * dz, z + dz, x + q, yy - (rise / D) * dz, z + dz, x + q, yy + (rise / D) * dz, z - dz, x - q, yy + (rise / D) * dz, z - dz, 0, 1.4, 0.9, 2.6) }
}

/* ───────── building types ───────── */
const WHITE = [1, 1, 1] as const
function house(k: Kit, b: Building, S: Side[]) {
  const r = mulberry32(b.seed), brick = b.style === 'brick', mat: Mat = brick ? 'brick' : 'stucco', t = brick ? ([0.75 + r() * 0.3, 0.72 + r() * 0.28, 0.7 + r() * 0.25] as const) : PLASTER[Math.floor(r() * PLASTER.length)]
  const shutter = r() < 0.75 ? SHUTTER[Math.floor(r() * SHUTTER.length)] : undefined, shop = r() < 0.42, fh = FLOOR_H[b.style]
  for (const s of S) {
    const front = s.open, m = s.frame(k(mat)); m.tint(t[0], t[1], t[2], 0.72); plain(m, -s.hw, s.hw, shop && front ? GROUND_FLOOR : 0, b.h, s.off)
    if (!front) continue
    const c = s.frame(k('trim')); c.tint(0.5, 0.47, 0.41, matte(0.85)); c.box(-s.hw, GROUND_FLOOR - 0.12, s.off, s.hw, GROUND_FLOOR + 0.06, s.off + 0.08, 'klr')
    if (!shop) {
      c.tint(0.36, 0.34, 0.31, matte(0.9)); c.box(-s.hw, 0, s.off, s.hw, 0.75, s.off + 0.05, 'kblr')
      const n = Math.max(2, Math.floor((s.hw * 2) / 3)), bw = (s.hw * 2) / n, dr = Math.floor(r() * n), wood = SHUTTER[Math.floor(r() * SHUTTER.length)]
      for (let i = 0; i < n; i++) {
        const x = -s.hw + (i + 0.5) * bw
        if (i !== dr) { casement(k, s, x, 1.35, r, { w: 1.25, h: 1.75, shutter }); continue }
        c.tint(0.56, 0.53, 0.47, matte(0.85)); c.box(x - 0.72, G, s.off, x - 0.55, 2.75, s.off + 0.12, 'kb'); c.box(x + 0.55, G, s.off, x + 0.72, 2.75, s.off + 0.12, 'kb'); c.box(x - 0.8, 2.75, s.off, x + 0.8, 3.0, s.off + 0.2, 'k'); c.box(x - 0.8, G, s.off, x + 0.8, G + 0.13, s.off + 0.35, 'k')
        c.tint(wood[0], wood[1], wood[2], matte(0.45)); c.box(x - 0.55, G, s.off, x + 0.55, 2.75, s.off + 0.03, 'k'); c.tint(wood[0] * 0.6, wood[1] * 0.6, wood[2] * 0.6, matte(0.5)); for (const e of [-0.27, 0.27]) for (const [y0, y1] of [[0.4, 1.1], [1.25, 2.1]]) wall(c, x + e - 0.18, x + e + 0.18, y0, y1, s.off + 0.032, 0, 0, 1, 1); c.tint(0.6, 0.45, 0.15, metal(0.3)); c.box(x - 0.05, 1.15, s.off + 0.03, x - 0.02, 1.3, s.off + 0.07, '')
      }
    }
    windowsRow(k, s, GROUND_FLOOR, b.floors, fh, r, { shutter, w: 1.1 + r() * 0.15, h: 1.55 }, 2.7)
  }
  if (shop) groundFloor(k, b, S, r, t)
  gableRoof(k, b, mat, t, r)
}
function slab(k: Kit, b: Building, S: Side[]) {
  const r = mulberry32(b.seed), tint = b.style === 'resi' ? ([[1, 1, 1], [1.0, 0.94, 0.86], [0.9, 0.95, 1.0], [1, 0.88, 0.8], [0.93, 0.97, 0.9], [0.86, 0.86, 0.88]] as const)[Math.floor(r() * 6)] : WHITE
  if (b.style === 'brick') {
    const t = [0.8 + r() * 0.25, 0.75 + r() * 0.25, 0.72 + r() * 0.22] as const, m = k('brick')
    for (const s of S) { s.frame(m).tint(t[0], t[1], t[2], 0.72); plain(m, -s.hw, s.hw, GROUND_FLOOR, b.h - PARAPET, s.off); if (s.open) windowsRow(k, s, GROUND_FLOOR, b.floors, FLOOR_H.brick, r, { w: 1.45, h: 1.75 }, 3.1) }
    const c = k('solid'); c.tint(0.55, 0.52, 0.46, matte(0.85)); for (let f = 0; f <= b.floors; f += Math.max(2, Math.floor(b.floors / 2))) ring(c, S, GROUND_FLOOR + f * FLOOR_H.brick - 0.1, GROUND_FLOOR + f * FLOOR_H.brick + 0.12, 0.1)
  } else if (b.style === 'resi') {
    const seed = b.seed, q = mulberry32(seed)
    facadeSides(k, b, S, 'resi', GROUND_FLOOR, b.floors, tint, seed)
    for (const s of S) { const u = Math.floor(q() * 4) / 4; q(); if (s.open && s.street) balconies(k, s, GROUND_FLOOR, b.floors, u) }
  } else facadeSides(k, b, S, b.style === 'glass' ? 'glass' : 'office', GROUND_FLOOR, b.floors, tint, b.seed)
  groundFloor(k, b, S, r, b.style === 'brick' ? [0.75, 0.7, 0.63] : [0.86, 0.82, 0.74])
  ring(k('solid').tint(0.56, 0.53, 0.47, matte(0.8)), S, b.h - PARAPET - 0.35, b.h - PARAPET, 0.38); ring(k('solid').tint(0.5, 0.47, 0.42, matte(0.8)), S, GROUND_FLOOR - 0.02, GROUND_FLOOR + 0.16, 0.16)
  flatRoof(k, b, S, b.style === 'brick' ? [0.62, 0.5, 0.44] : tint, [0.45, 0.43, 0.4]); plant(k, b, r)
}
function podium(k: Kit, b: Building, S: Side[], above?: Building) {
  const r = mulberry32(b.seed), tint = b.style === 'office' ? ([1, 0.97, 0.92] as const) : WHITE
  if (b.style === 'brick') { const m = k('stone'); for (const s of S) { s.frame(m).tint(0.95, 0.92, 0.88, 0.7); plain(m, -s.hw, s.hw, GROUND_FLOOR, b.h - PARAPET, s.off); if (s.open) windowsRow(k, s, GROUND_FLOOR, b.floors, FLOOR_H.brick, r, { w: 1.7, h: 2 }, 3.4) } }
  else if (b.floors > 0) facadeSides(k, b, S, b.style === 'glass' ? 'glass' : 'office', GROUND_FLOOR, b.floors, tint, b.seed)
  groundFloor(k, b, S, r, [0.8, 0.78, 0.74])
  const c = k('solid').tint(0.5, 0.49, 0.47, matte(0.7)); ring(c, S, GROUND_FLOOR - 0.05, GROUND_FLOOR + 0.22, 0.22); ring(c, S, b.h - PARAPET - 0.3, b.h - PARAPET + 0.05, 0.3)
  flatRoof(k, b, S, [0.85, 0.83, 0.8], [0.4, 0.4, 0.4])
  plant(k, b, r, above && { x0: above.x - above.w / 2, x1: above.x + above.w / 2, z0: above.z - above.d / 2, z1: above.z + above.d / 2 })
}
function tower(k: Kit, b: Building, S: Side[], crowned: boolean) {
  const r = mulberry32(b.seed), set = b.style === 'glass' ? 'glass' : 'office', fh = FLOOR_H[b.style], first = Math.max(0, Math.floor((b.base - GROUND_FLOOR) / fh)), y0 = GROUND_FLOOR + first * fh, top = b.h - PARAPET, floors = b.floors - first
  const tint = set === 'glass' ? ([[1, 1, 1], [0.82, 0.92, 1.05], [0.78, 0.98, 0.95], [1.05, 0.95, 0.85], [0.62, 0.68, 0.76]] as const)[Math.floor(r() * 5)] : ([[1, 1, 1], [0.8, 0.82, 0.86], [1, 0.9, 0.8], [0.62, 0.6, 0.6]] as const)[Math.floor(r() * 4)]
  facadeSides(k, b, S, set, y0, floors, tint.map((v) => Math.min(1, v)) as unknown as readonly [number, number, number], b.seed)
  const m = k('solid'), steelTone = 0.3 + r() * 0.35, kind = Math.floor(r() * 4)
  m.tint(steelTone, steelTone, steelTone * 1.03, metal(0.38))
  for (const s of S) { s.frame(m); m.box(s.hw - 0.16, y0, s.off - 0.16, s.hw + 0.16, top, s.off + 0.16, 'tb') } // corner posts
  if (kind === 0 || kind === 3) { // vertical fins on the bay lines
    const deep = set === 'glass' ? 0.42 : 0.3, step = kind === 0 ? 1 : 2
    for (const s of S) { const n = Math.max(1, Math.round((s.hw * 2) / 3.5)); s.frame(m); for (let i = step; i < n; i += step) { const x = -s.hw + (i / n) * s.hw * 2; m.box(x - 0.07, y0, s.off, x + 0.07, top, s.off + deep, 'ktb') } }
  } else if (kind === 1) for (let f = 1; f <= floors; f++) ring(m, S, y0 + f * fh - 0.12, y0 + f * fh + 0.03, 0.45) // brise-soleil at every floor
  else for (let f = 4; f < floors; f += 5) ring(m, S, y0 + f * fh - 0.6, y0 + f * fh + 0.1, 0.12)
  if (floors > 16) { const y = y0 + Math.floor(floors * 0.55) * fh, p = k('panel'); p.tint(0.42, 0.43, 0.45, 0.8); for (const s of S) { s.frame(p); wall(p, -s.hw, s.hw, y, y + fh, s.off + 0.05, 0, 0, s.hw * 2, fh) } } // louvred plant floor
  flatRoof(k, b, S, [0.7, 0.7, 0.72], [steelTone, steelTone, steelTone])
  if (!crowned) return
  // the crown: raised fins or a recessed glass storey, then the core and its mast
  if (kind === 0 || kind === 3) for (const s of S) { const n = Math.max(1, Math.round((s.hw * 2) / 3.5)); s.frame(m); for (let i = 0; i <= n; i++) { const x = -s.hw + (i / n) * s.hw * 2; m.box(x - 0.07, top, s.off - 0.05, x + 0.07, top + 5.6, s.off + 0.32, 'b') } m.box(-s.hw, top + 5.4, s.off - 0.05, s.hw, top + 5.7, s.off + 0.32, '') }
  else { const q = { ...b, w: b.w - 5, d: b.d - 5 }, T = sides(q); facadeSides(k, { ...q, style: b.style }, T, set, top, 1, [0.9, 0.9, 0.9], b.seed + 1); m.tint(steelTone, steelTone, steelTone, metal(0.38)); ring(m, T, top + fh - 0.1, top + fh + 0.5, 0.5); const g = k('roof').frame(b.x, 0, b.z, b.yaw); g.tint(1, 1, 1, 0.8); g.quad(-q.w / 2, top + fh + 0.2, q.d / 2, q.w / 2, top + fh + 0.2, q.d / 2, q.w / 2, top + fh + 0.2, -q.d / 2, -q.w / 2, top + fh + 0.2, -q.d / 2, 0, 0, q.w, q.d) }
  if (b.h > 52 && b.w > 15 && r() < 0.6) { // name in lights under the parapet
    const br = k('brand'), [u0, v0, u1, v1] = brandUv(b.seed % BRANDS), L = Math.min(13, b.w * 0.7); for (const s of [S[0], S[3]]) { s.frame(br).tint(1, 1, 1, 1); wall(br, -L / 2, L / 2, top - L / 8 - 1.2, top - 1.2, s.off + 0.5, u0, v0, u1, v1); s.frame(m).tint(0.05, 0.05, 0.05, metal(0.5)); m.box(-L / 2 - 0.1, top - L / 8 - 1.3, s.off, L / 2 + 0.1, top - 1.1, s.off + 0.48, 'k') }
  }
  const p = k('panel').frame(b.x, 0, b.z, b.yaw), w = b.w * 0.24, d = b.d * 0.24; p.tint(0.6, 0.61, 0.63, 0.8); p.box(-w, top, -d, w, top + 6.4, d); m.frame(b.x, 0, b.z, b.yaw); m.tint(0.2, 0.2, 0.21, metal(0.5)); m.box(-w - 0.1, top + 6.4, -d - 0.1, w + 0.1, top + 6.6, d + 0.1, '')
  for (let i = 0; i < 4; i++) { const x = -b.w / 2 + 2 + ((b.w - 4) * i) / 3; if (Math.abs(x) > w + 1.4) { m.tint(0.45, 0.46, 0.47, metal(0.5)); m.cyl(x, 0, top, top + 2.4, 1.2, 1.35, 14); m.tint(0.05, 0.05, 0.05, matte(0.8)); m.cyl(x, 0, top + 2.4, top + 2.41, 1.1, 1.1, 14) } }
  if (b.h > 82) { const H = 9 + r() * 20; m.tint(0.42, 0.42, 0.43, metal(0.4)); m.cyl(w * 0.4, 0, top + 6.6, top + 6.6 + H, 0.22, 0.05, 8); for (let i = 1; i < 4; i++) m.cyl(w * 0.4, 0, top + 6.6 + (H * i) / 4, top + 6.75 + (H * i) / 4, 0.4 - i * 0.07, 0.4 - i * 0.07, 8); beacon(b.x + w * 0.4 * Math.cos(b.yaw), top + 6.7 + H, b.z) }
  for (const [ex, ez] of [[1, 1], [-1, -1]]) beacon(b.x + ex * (b.w / 2 - 0.2), b.h + 0.2, b.z + ez * (b.d / 2 - 0.2))
}
export const BEACONS: [number, number, number][] = []
const beacon = (x: number, y: number, z: number) => { BEACONS.push([x, y, z]) }
function kiosk(k: Kit, b: Building) {
  const m = k('solid').frame(b.x, 0, b.z, b.yaw), r = mulberry32(b.seed), c = AWNING[Math.floor(r() * 5)], w = b.w / 2, d = b.d / 2
  m.tint(c[0], c[1], c[2], matte(0.45)); m.box(-w, 0, -d, w, 1.05, d); m.tint(0.62, 0.6, 0.55, matte(0.5)); m.box(-w - 0.05, 1.05, -d - 0.25, w + 0.05, 1.12, d + 0.05, '')
  const g = k('shop').frame(b.x, 0, b.z, b.yaw); g.tint(1, 1, 1, r()); for (const a of [0, 1, 2, 3]) { const hw = a % 2 ? d : w, off = a % 2 ? w : d; g.frame(b.x, 0, b.z, b.yaw + ROT[a]); const u = (Math.floor(r() * 4) + 0.16) / 4; wall(g, -hw, hw, 1.12, 2.55, off - 0.04, u, 0.24, u + 0.17, 0.5) }
  m.tint(0.09, 0.09, 0.095, metal(0.4)); for (const x of [-w, w]) for (const z of [-d, d]) m.box(x - 0.05, 0, z - 0.05, x + 0.05, 2.6, z + 0.05, 'b')
  m.tint(c[0], c[1], c[2], matte(0.5)); m.box(-w - 0.1, 2.55, -d - 0.1, w + 0.1, 2.95, d + 0.1, ''); m.tint(0.7, 0.68, 0.62, matte(0.6)); m.box(-w - 0.9, 2.95, -d - 1.2, w + 0.9, 3.07, d + 0.6, '')
  const l = k('sign').frame(b.x, 0, b.z, b.yaw); l.tint(1, 0.82, 0.55, 0.3); l.box(-w * 0.7, 2.64, -d - 0.13, w * 0.7, 2.86, -d - 0.1, ''); l.quad(-w - 0.6, 2.945, -d - 0.95, w + 0.6, 2.945, -d - 0.95, w + 0.6, 2.945, -d - 0.85, -w - 0.6, 2.945, -d - 0.85)
}
function hall(k: Kit, b: Building, S: Side[]) {
  facadeSides(k, b, S, 'glass', GROUND_FLOOR, b.floors, [1, 1, 1], b.seed); groundFloor(k, b, S, mulberry32(b.seed), [0.8, 0.8, 0.8])
  const m = k('solid'); m.tint(0.75, 0.74, 0.71, matte(0.5)); ring(m, S, b.h - PARAPET - 0.1, b.h - PARAPET + 0.35, 2.6); ring(m, S, GROUND_FLOOR - 0.05, GROUND_FLOOR + 0.2, 0.6); m.tint(0.6, 0.6, 0.6, metal(0.35)); for (const s of S) { s.frame(m); const n = Math.round((s.hw * 2) / 7); for (let i = 0; i <= n; i++) m.cyl(-s.hw - 1.8 + (i / n) * (s.hw * 2 + 3.6), s.off + 1.9, G, b.h - PARAPET - 0.1, 0.13, 0.13, 10, '') }
  flatRoof(k, b, S, [0.8, 0.8, 0.8], [0.7, 0.7, 0.68])
}

export function erect(k: Kit, b: Building, all: Building[]) {
  const S = sides(b)
  if (b.part === 'house') house(k, b, S)
  else if (b.part === 'slab') slab(k, b, S)
  else if (b.part === 'kiosk') kiosk(k, b)
  else if (b.part === 'hall') hall(k, b, S)
  else {
    const above = all.find((o) => o !== b && o.base > b.base && o.base < b.h && Math.abs(o.x - b.x) < b.w / 2 && Math.abs(o.z - b.z) < b.d / 2)
    if (b.part === 'podium') podium(k, b, S, above); else tower(k, b, S, !above)
  }
}
