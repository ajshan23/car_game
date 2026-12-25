/**
 * One watertight ground mesh. A right-triangle hierarchy refines towards kerbs, bends and slopes, then every triangle is
 * cut exactly along the road edge, the back of the kerb and the building line. Road, kerb, pavement and grass therefore
 * share their borders: nothing overlaps, so nothing can flicker or poke through. Pure data, runs headless.
 */
import { smoothstep } from '@/core/rng'
import { CORNER_R, GRID_HW, INTERSECTIONS, KERB_TOP, LAKE, RING_HW, SEA_Z, SIDEWALK_W, cityMask, plinth, roadSDF, terrainHeight } from '../layout'
import { CROSSWALKS } from '../plan/streets'
import { fbm2, noise2 } from '../plan/trees'

export type Region = 'road' | 'kerb' | 'walk' | 'city' | 'park'
const HALF = 2048
/** where paving gives way to grass; matches surfaceType() */
export const CITY_Z = -86, CITY_X = -436
/** the eastern suburbs end here and the hills begin */
const CITY_EAST = 1520

/* ───────── heights ───────── */
/** Extra relief outside the playable square: foothills, then a mountain rim to the north and west. */
export function farHeight(x: number, z: number): number {
  const ox = Math.max(Math.abs(x) - 500, 0), n = Math.max(-500 - z, 0), out = Math.max(ox, n)
  if (out <= 0) return 0
  const coast = 1 - smoothstep(180, 420, z), east = x > 500 ? 1 - smoothstep(-420, -60, z) : 1
  // ridged noise on warped coordinates; each octave only roughens what the one above left high, so valleys stay smooth
  const qx = x + (noise2(x / 320 + 9, z / 320) - 0.5) * 260, qz = z + (noise2(x / 320, z / 320 + 23) - 0.5) * 260
  let ridge = 0, amp = 0.56, keep = 1, f = 1 / 760
  for (let k = 0; k < 5; k++) { const r = (1 - Math.abs(2 * noise2(qx * f + 3.7 * k, qz * f - 5.1 * k) - 1)) ** 2; ridge += r * amp * keep; keep = Math.min(1, r * 1.7); amp *= 0.5; f *= 2.17 }
  const roll = fbm2(x / 210, z / 210 + 40)
  const t = smoothstep(0, 1500, out)
  return (roll * 26 * smoothstep(0, 260, out) + t * (24 + 300 * ridge)) * coast * Math.max(0.12 + 0.88 * east, smoothstep(CITY_EAST - 60, 2040, x) * 0.72)
}
export const groundHeight = (x: number, z: number) => terrainHeight(x, z) + farHeight(x, z)

/* ───────── refinement ───────── */
const box = (x: number, z: number, cx: number, cz: number, hx: number, hz: number) => { const a = Math.max(Math.abs(x - cx) - hx, 0), b = Math.max(Math.abs(z - cz) - hz, 0); return Math.hypot(a, b) }
/** quarter-circle kerbs: arc centre and radius, and the box that contains the arc */
interface Bend { cx: number; cz: number; r: number; x: number; z: number; h: number }
const BENDS: Bend[] = []
for (const n of INTERSECTIONS) {
  const hx = Math.abs(n.x) === 400 ? RING_HW : GRID_HW, hz = n.z === 390 ? RING_HW : GRID_HW
  for (const sx of [1, -1]) for (const sz of [1, -1]) if (n.arms[sx > 0 ? 'e' : 'w'] && n.arms[sz > 0 ? 's' : 'n'])
    BENDS.push({ r: CORNER_R, h: CORNER_R / 2, x: n.x + sx * (hx + CORNER_R / 2), z: n.z + sz * (hz + CORNER_R / 2), cx: n.x + sx * (hx + CORNER_R), cz: n.z + sz * (hz + CORNER_R) })
    else if (!n.arms[sx > 0 ? 'e' : 'w'] && !n.arms[sz > 0 ? 's' : 'n']) BENDS.push({ r: hx, h: hx / 2, x: n.x + sx * hx / 2, z: n.z + sz * hx / 2, cx: n.x, cz: n.z })
}
const near = <T>(items: T[], pos: (t: T) => [number, number], reach: number) => {
  const C = 60, m = new Map<number, T[]>()
  for (const t of items) { const [x, z] = pos(t); for (let i = Math.floor((x - reach) / C); i <= Math.floor((x + reach) / C); i++) for (let j = Math.floor((z - reach) / C); j <= Math.floor((z + reach) / C); j++) { const k = i * 1000 + j; let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(t) } }
  const none: T[] = []
  return (x: number, z: number) => m.get(Math.floor(x / C) * 1000 + Math.floor(z / C)) ?? none
}
const bendsAt = near(BENDS, (b) => [b.x, b.z], 40), walksAt = near(CROSSWALKS, (c) => [c.x, c.z], 40)
/** Every test is 1-Lipschitz in position, so "distance < 1.21 × hypotenuse" makes a child's split imply its parent's: no T-junctions. */
const REACH = 1.21
function split(x: number, z: number, l: number): boolean {
  const r = l * REACH
  if (l < 0.72) return false
  const map = Math.max(Math.abs(x) - 500, Math.abs(z) - 500)
  if (l > 33) return true
  if (map > r) return false
  // slopes: park, lake shore
  if (l > 5.7 && (z + 60 < r || x + 405 < r)) return true
  // the western bank, where the hills are blended away within 28 m
  if (l > 2 && box(x, z, -427, -60, 19, 200) < r) return true
  if (l > 2.9 && Math.abs(Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) - 0.98) * LAKE.rz < r) return true
  const d = Math.abs(roadSDF(x, z))
  let bend = 1e9, arc = 1e9
  if (d < 48) for (const b of bendsAt(x, z)) { const q = box(x, z, b.x, b.z, b.h, b.h); if (q < bend) bend = q; const a = Math.max(q, Math.abs(Math.hypot(x - b.cx, z - b.cz) - b.r)); if (a < arc) arc = a }
  const edge = Math.min(d, bend)
  if (l > (z + 60 < r || x + 405 < r || Math.min(Math.abs(x), 1e9) + 60 > 400 - r && z > 280 - r ? 2.9 : 4.1) && edge < r) return true
  if (arc < r) return true
  if (l > 0.95) for (const c of walksAt(x, z)) for (const sg of [1, -1]) if (box(x, z, c.x + c.dz * sg * (c.hw + 1.4), c.z - c.dx * sg * (c.hw + 1.4), c.dx ? 2.7 : 1.7, c.dx ? 1.7 : 2.7) < r) return true
  return false
}

/* ───────── cutting ───────── */
export interface Chunk { region: Region; key: string; pos: Float32Array; nrm: Float32Array; /** signed distance to the road edge */ dist: Float32Array; index: Uint32Array }
class Sink {
  pos: number[] = []; nrm: number[] = []; dist: number[] = []; idx: number[] = []; map = new Map<number, number>()
  constructor(public region: Region, public key: string) {}
}
export interface GroundData { chunks: Chunk[]; triangles: number; /** road edge as short segments, road on the left: x0,z0,x1,z1 */ edge: number[] }

export function buildGround(): GroundData {
  const X: number[] = [], Z: number[] = [], D: number[] = [], C: number[] = [], ids = new Map<number, number>()
  const cityLine = (x: number, z: number) => Math.min(z - CITY_Z, x - CITY_X, CITY_EAST - x)
  const vertex = (x: number, z: number, d?: number) => {
    const k = Math.round((x + HALF) * 256) * 2 ** 21 + Math.round((z + HALF) * 256)
    let i = ids.get(k)
    if (i === undefined) { i = X.length; ids.set(k, i); X.push(x); Z.push(z); D.push(d ?? roadSDF(x, z)); C.push(cityLine(x, z)) }
    return i
  }
  const tris: number[] = []
  const rec = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => {
    const l = Math.hypot(bx - ax, bz - az), mx = (ax + bx) / 2, mz = (az + bz) / 2
    if (Math.min(az, bz, cz) >= SEA_Z) return
    if (split(mx, mz, l)) { rec(cx, cz, ax, az, mx, mz); rec(bx, bz, cx, cz, mx, mz) } else tris.push(vertex(ax, az), vertex(bx, bz), vertex(cx, cz))
  }
  rec(-HALF, -HALF, HALF, HALF, -HALF, HALF); rec(HALF, HALF, -HALF, -HALF, HALF, -HALF)

  const cuts = new Map<string, number>()
  /** Point on edge a-b where field f crosses `iso`; cached per undirected edge so neighbours agree. */
  const cross = (a: number, b: number, f: (i: number) => number, at: (x: number, z: number) => number, iso: number, tag: string) => {
    if (a > b) { const t = a; a = b; b = t }
    const k = `${tag}${a}_${b}`; let i = cuts.get(k)
    if (i !== undefined) return i
    let t0 = 0, t1 = 1, f0 = f(a) - iso, f1 = f(b) - iso, t = 0.5
    for (let n = 0; n < 7; n++) {
      t = t0 + (t1 - t0) * Math.max(0.05, Math.min(0.95, f0 / (f0 - f1)))
      const v = at(X[a] + (X[b] - X[a]) * t, Z[a] + (Z[b] - Z[a]) * t) - iso
      if (Math.abs(v) < 1e-4) break
      if (v > 0 === f0 > 0) { t0 = t; f0 = v } else { t1 = t; f1 = v }
    }
    i = X.length; const x = X[a] + (X[b] - X[a]) * t, z = Z[a] + (Z[b] - Z[a]) * t
    X.push(x); Z.push(z); D.push(tag === 'c' || tag === 's' ? roadSDF(x, z) : iso); C.push(tag === 'c' ? 0 : cityLine(x, z)); cuts.set(k, i)
    return i
  }
  type Poly = number[]
  const cutPoly = (p: Poly, f: (i: number) => number, at: (x: number, z: number) => number, iso: number, tag: string): [Poly | null, Poly | null] => {
    let lo = false, hi = false
    for (const i of p) { const v = f(i) - iso; if (v < -1e-4) lo = true; else if (v > 1e-4) hi = true }
    if (!lo) return [null, p]
    if (!hi) return [p, null]
    const a: Poly = [], b: Poly = []
    for (let n = 0; n < p.length; n++) {
      const i = p[n], j = p[(n + 1) % p.length], vi = f(i) - iso, vj = f(j) - iso
      const on = Math.abs(vi) <= 1e-4
      if (on) { a.push(i); b.push(i) } else (vi < 0 ? a : b).push(i)
      if ((vi < -1e-4 && vj > 1e-4) || (vi > 1e-4 && vj < -1e-4)) { const m = cross(i, j, f, at, iso, tag); a.push(m); b.push(m) }
    }
    return [a.length > 2 ? a : null, b.length > 2 ? b : null]
  }
  const sinks = new Map<string, Sink>()
  const chunkKey = (x: number, z: number) => (Math.abs(x) > 500 || z < -500 ? `far${x > 500 ? 'e' : x < -500 ? 'w' : 'n'}` : `${Math.floor((x + 500) / 250)}${Math.floor((z + 500) / 250)}`)
  let triangles = 0
  const emit = (p: Poly, region: Region) => {
    let mx = 0, mz = 0; for (const i of p) { mx += X[i]; mz += Z[i] } mx /= p.length; mz /= p.length
    const key = chunkKey(mx, mz), sk = region + key
    let s = sinks.get(sk); if (!s) sinks.set(sk, (s = new Sink(region, key)))
    const v = p.map((i) => {
      let q = s!.map.get(i)
      if (q === undefined) {
        q = s!.dist.length; s!.map.set(i, q)
        const x = X[i], z = Z[i], d = D[i], e = key.startsWith('far') ? 12 : 0.6
        s!.pos.push(x, groundHeight(x, z) + (region === 'road' ? 0 : plinth(x, z, d)), z)
        let nx = 0, nz = 0
        if (z < -60 || x < -405 || x > 500) { nx = groundHeight(x - e, z) - groundHeight(x + e, z); nz = groundHeight(x, z - e) - groundHeight(x, z + e) }
        const l = Math.hypot(nx, 2 * e, nz); s!.nrm.push(nx / l, (2 * e) / l, nz / l); s!.dist.push(d)
      }
      return q
    })
    for (let i = 1; i + 1 < v.length; i++) { s.idx.push(v[0], v[i], v[i + 1]); triangles++ }
  }
  const edge: number[] = []
  const fd = (i: number) => D[i], fc = (i: number) => C[i], fs = (i: number) => SEA_Z - 0.5 - Z[i], seaAt = (_x: number, z: number) => SEA_Z - 0.5 - z
  for (let t = 0; t < tris.length; t += 3) {
    // (a, b, c) comes out clockwise seen from above for one half of the hierarchy; fix the winding here
    const a = tris[t], b = tris[t + 1], c = tris[t + 2]
    const up = (Z[b] - Z[a]) * (X[c] - X[a]) - (X[b] - X[a]) * (Z[c] - Z[a]) > 0
    const [, land] = cutPoly(up ? [a, b, c] : [a, c, b], fs, seaAt, 0, 's')
    if (!land) continue
    const [road, off] = cutPoly(land, fd, roadSDF, 0, 'd')
    if (road) emit(road, 'road')
    if (!off) continue
    // the kerb line is every border of the off-road part that lies on d = 0, cut or already on the grid
    for (let i = 0; i < off.length; i++) {
      const p = off[i], q = off[(i + 1) % off.length]
      if (Math.abs(D[p]) < 2e-4 && Math.abs(D[q]) < 2e-4) edge.push(X[q], Z[q], X[p], Z[p])
    }
    let kx = 0, kz = 0; for (const i of off) { kx += X[i]; kz += Z[i] }
    let rest: Poly | null = off
    if (cityMask(kx / off.length, kz / off.length) > 0.02) { const [k, r] = cutPoly(off, fd, roadSDF, KERB_TOP, 'k'); if (k) emit(k, 'kerb'); rest = r }
    if (!rest) continue
    const [park, city] = cutPoly(rest, fc, cityLine, 0, 'c')
    if (park) emit(park, 'park')
    if (city) { const [walk, yard] = cutPoly(city, fd, roadSDF, SIDEWALK_W, 'w'); if (walk) emit(walk, 'walk'); if (yard) emit(yard, 'city') }
  }
  const chunks = [...sinks.values()].map((s) => ({ region: s.region, key: s.key, pos: new Float32Array(s.pos), nrm: new Float32Array(s.nrm), dist: new Float32Array(s.dist), index: new Uint32Array(s.idx) }))
  return { chunks, triangles, edge }
}
