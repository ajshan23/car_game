/**
 * The single source of truth for the 1 km × 1 km map. Pure data and maths: no three.js, no rendering,
 * so physics, visuals, AI, minimap and tests all agree on where the ground is.
 */
import { clamp, lerp, smoothstep } from '@/core/rng'
import type { SignalAxis } from '@/core/signals'
import type { SurfaceSample, SurfaceType } from '@/core/types'
import { highwayHeight, sampleHighway } from './highway/layout'

/**
 * Which map is being driven. While the highway is live, `terrainHeight`, `surfaceHeight` and `sampleSurface` describe the ring road
 * around the city instead of the city. Only the session director in race/session.ts changes it.
 */
export const arena = { highway: false }

export const MAP_HALF = 500
export const CITY_PLINTH = 0.15
export const KERB_RAMP = 0.12
export const SIDEWALK_W = 4.5
export const CORNER_R = 10
export const RING_HW = 8
export const GRID_HW = 7
export const SEA_Z = 446
export const SEA_LEVEL = -1.4
export const LAKE = { x: 40, z: -185, rx: 96, rz: 48, level: -0.55 }

/* ───────── path primitives: straight lines and fillet arcs ───────── */
export interface Prim { len: number; s0: number; kind: 0 | 1; ax: number; az: number; bx: number; bz: number; cx: number; cz: number; r: number; a0: number; da: number }
export interface PathPoint { x: number; z: number; tx: number; tz: number; k: number }

type V = [x: number, z: number, r?: number]
function buildPath(v: V[], closed: boolean): { prims: Prim[]; length: number } {
  const n = v.length
  const prims: Prim[] = []
  let s = 0
  const line = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az)
    if (len > 1e-6) { prims.push({ kind: 0, len, s0: s, ax, az, bx, bz, cx: 0, cz: 0, r: 0, a0: 0, da: 0 }); s += len }
  }
  const corner = (i: number) => {
    const p = v[(i - 1 + n) % n], c = v[i % n], q = v[(i + 1) % n]
    let ux = p[0] - c[0], uz = p[1] - c[1], wx = q[0] - c[0], wz = q[1] - c[1]
    const ul = Math.hypot(ux, uz), wl = Math.hypot(wx, wz)
    ux /= ul; uz /= ul; wx /= wl; wz /= wl
    const ang = Math.acos(clamp(ux * wx + uz * wz, -1, 1))
    const r = c[2] ?? 0
    const t = r / Math.tan(ang / 2)
    const inX = c[0] + ux * t, inZ = c[1] + uz * t, outX = c[0] + wx * t, outZ = c[1] + wz * t
    const bl = Math.hypot(ux + wx, uz + wz), h = r / Math.sin(ang / 2)
    const cx = c[0] + ((ux + wx) / bl) * h, cz = c[1] + ((uz + wz) / bl) * h
    const a0 = Math.atan2(inZ - cz, inX - cx)
    let da = Math.atan2(outZ - cz, outX - cx) - a0
    while (da > Math.PI) da -= 2 * Math.PI
    while (da < -Math.PI) da += 2 * Math.PI
    return { t, inX, inZ, outX, outZ, cx, cz, r, a0, da }
  }
  const arc = (c: ReturnType<typeof corner>) => {
    if (c.r <= 0) return
    const len = Math.abs(c.da) * c.r
    prims.push({ kind: 1, len, s0: s, ax: c.inX, az: c.inZ, bx: c.outX, bz: c.outZ, cx: c.cx, cz: c.cz, r: c.r, a0: c.a0, da: c.da })
    s += len
  }
  if (closed) {
    const cs = v.map((_, i) => corner(i))
    for (let i = 0; i < n; i++) { arc(cs[i]); const m = cs[(i + 1) % n]; line(cs[i].outX, cs[i].outZ, m.inX, m.inZ) }
  } else {
    let px = v[0][0], pz = v[0][1]
    for (let i = 1; i < n - 1; i++) { const c = corner(i); line(px, pz, c.inX, c.inZ); arc(c); px = c.outX; pz = c.outZ }
    line(px, pz, v[n - 1][0], v[n - 1][1])
  }
  return { prims, length: s }
}
function primAt(p: Prim, d: number): PathPoint {
  const t = clamp(d / p.len, 0, 1)
  if (p.kind === 0) return { x: lerp(p.ax, p.bx, t), z: lerp(p.az, p.bz, t), tx: (p.bx - p.ax) / p.len, tz: (p.bz - p.az) / p.len, k: 0 }
  const a = p.a0 + p.da * t, sg = Math.sign(p.da)
  // k > 0 turns towards +angle, i.e. clockwise seen from above (a right-hander)
  return { x: p.cx + Math.cos(a) * p.r, z: p.cz + Math.sin(a) * p.r, tx: -Math.sin(a) * sg, tz: Math.cos(a) * sg, k: sg / p.r }
}
function primDist(p: Prim, x: number, z: number): number {
  if (p.kind === 0) {
    const dx = p.bx - p.ax, dz = p.bz - p.az
    const t = clamp(((x - p.ax) * dx + (z - p.az) * dz) / (p.len * p.len), 0, 1)
    return Math.hypot(x - p.ax - dx * t, z - p.az - dz * t)
  }
  let a = Math.atan2(z - p.cz, x - p.cx) - p.a0
  const s = Math.sign(p.da)
  a = ((a * s) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
  if (a <= Math.abs(p.da)) return Math.abs(Math.hypot(x - p.cx, z - p.cz) - p.r)
  return Math.min(Math.hypot(x - p.ax, z - p.az), Math.hypot(x - p.bx, z - p.bz))
}

/* ───────── roads ───────── */
export interface Road {
  id: string; group: 'ring' | 'ew' | 'ns'; hw: number; length: number
  /** full centreline, reaching the middle of the junctions at both ends */
  prims: Prim[]
  /** centreline used for the paved area: stops at the near edge of a T so the far kerb stays straight */
  paved: Prim[]
}
const mk = (id: string, group: Road['group'], hw: number, v: V[], trim: [number, number] = [0, 0]): Road => {
  const n = v.length - 1
  const cut = (a: V, b: V, t: number): V => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [a[0] + ((b[0] - a[0]) * t) / l, a[1] + ((b[1] - a[1]) * t) / l] }
  const w = v.slice()
  if (trim[0]) w[0] = cut(v[0], v[1], trim[0])
  if (trim[1]) w[n] = cut(v[n], v[n - 1], trim[1])
  return { id, group, hw, ...buildPath(v, false), paved: buildPath(w, false).prims }
}
const T_RING = RING_HW + 0.6, T_GRID = GRID_HW + 0.6

/** Parkway corners, in racing direction, from the city's north edge round to the west straight. */
const PARK: V[] = [
  [250, -150, 70], [385, -215, 45], [440, -400, 34], [335, -440, 34], [300, -290, 40], [205, -270, 40], [130, -405, 60],
  [-55, -420, 80], [-125, -265, 55], [-290, -250, 60], [-400, -375, 40], [-425, -190, 160], [-385, -40, 160], [-400, 60, 300],
]
export const ROADS: Road[] = [
  mk('ring', 'ring', RING_HW, [[250, -60], ...PARK, [-400, 390, 46], [400, 390, 40], [400, -60]]),
  mk('st-240', 'ew', GRID_HW, [[-400, 240], [400, 240]], [T_RING, T_RING]),
  mk('st-90', 'ew', GRID_HW, [[-400, 90], [400, 90]], [T_RING, T_RING]),
  mk('st--60', 'ew', GRID_HW, [[-50, -60], [400, -60]]),
  mk('av--225', 'ns', GRID_HW, [[-225, 90], [-225, 390]], [T_GRID, T_RING]),
  mk('av--50', 'ns', GRID_HW, [[-50, -60], [-50, 390]], [0, T_RING]),
  mk('av-100', 'ns', GRID_HW, [[100, -60], [100, 390]], [T_GRID, T_RING]),
  mk('av-250', 'ns', GRID_HW, [[250, -60], [250, 390]], [0, T_RING]),
]
export function roadAt(road: Road, s: number): PathPoint {
  const d = clamp(s, 0, road.length)
  let lo = 0, hi = road.prims.length - 1
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (road.prims[m].s0 <= d) lo = m; else hi = m - 1 }
  return primAt(road.prims[lo], d - road.prims[lo].s0)
}

/* ───────── road signed distance, accelerated by a coarse grid ───────── */
const CELL = 20, GN = (MAP_HALF * 2) / CELL, REACH = 48
interface CellPrims { ring: Prim[]; ew: Prim[]; ns: Prim[]; walks: Crosswalk[] }
const cells: CellPrims[] = []
for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) {
  const x = -MAP_HALF + (i + 0.5) * CELL, z = -MAP_HALF + (j + 0.5) * CELL
  const c: CellPrims = { ring: [], ew: [], ns: [], walks: [] }
  for (const r of ROADS) for (const p of r.paved) if (primDist(p, x, z) < REACH + CELL * 0.71) c[r.group].push(p)
  cells.push(c)
}
const cellAt = (x: number, z: number) => cells[clamp(Math.floor((z + MAP_HALF) / CELL), 0, GN - 1) * GN + clamp(Math.floor((x + MAP_HALF) / CELL), 0, GN - 1)]
const FAR = REACH
const minDist = (ps: Prim[], x: number, z: number, hw: number) => { let d = FAR; for (let i = 0; i < ps.length; i++) { const e = primDist(ps[i], x, z) - hw; if (e < d) d = e } return d }
/** union with a circular fillet of radius r in the concave corner */
const roundUnion = (a: number, b: number, r: number) => { const u = Math.max(r - a, 0), v = Math.max(r - b, 0); return Math.max(r, Math.min(a, b)) - Math.hypot(u, v) }

/** Signed distance to the nearest road edge, negative on the road. Saturates at 48 m. */
export function roadSDF(x: number, z: number): number {
  const c = cellAt(x, z)
  const e = minDist(c.ew, x, z, GRID_HW), n = minDist(c.ns, x, z, GRID_HW), g = minDist(c.ring, x, z, RING_HW)
  // Round only where the two edges really meet; deep inside a road a plain union is exact.
  const en = e > -0.01 && n > -0.01 ? roundUnion(e, n, CORNER_R) : Math.min(e, n)
  return en > -0.01 && g > -0.01 ? roundUnion(en, g, CORNER_R) : Math.min(en, g)
}

/* ───────── districts ───────── */
export type District = 'downtown' | 'residential' | 'waterfront' | 'park' | 'oldtown'
/** 1 in the built-up area, 0 in the park; the plinth and sidewalks fade out with it */
export const cityMask = (x: number, z: number) => smoothstep(-96, -76, z) * smoothstep(-446, -426, x)
export function districtAt(x: number, z: number): District {
  if (z > 398) return 'waterfront'
  if (z < -76) return 'park'
  if (x < -50) return z > 82 ? 'residential' : 'oldtown'
  return 'downtown'
}

/* ───────── terrain ───────── */
const HILLS: [number, number, number, number][] = [[385, -345, 15, 125], [40, -455, 10, 120], [-315, -330, 12, 115], [-480, -60, 6, 80], [190, -170, 2.5, 60]]
const wob = (x: number, z: number) => Math.sin(x * 0.031 + 1.7) * Math.cos(z * 0.027 - 0.6) + 0.5 * Math.sin(x * 0.073 - z * 0.061)

/** Height of the open ground, before kerbs. Smooth everywhere; roads follow it. */
export function terrainHeight(x: number, z: number): number {
  if (arena.highway) return highwayHeight(x, z)
  const park = 1 - smoothstep(-250, -85, z)
  let h = 0
  const west = 1 - smoothstep(-440, -412, x)
  const m = Math.max(park, west)
  if (m > 0) {
    for (const [hx, hz, a, sg] of HILLS) h += a * Math.exp(-((x - hx) ** 2 + (z - hz) ** 2) / (2 * sg * sg))
    h *= m
    // rougher away from the road, flat on it
    const d = roadSDF(x, z)
    if (d > 6) h += wob(x, z) * 0.9 * smoothstep(6, 34, d) * m
  }
  const e = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz)
  if (e < 1.25) h = lerp(-3.2, h, smoothstep(0.72, 1.25, e))
  if (z > SEA_Z - 0.5) h = lerp(h, -7, smoothstep(SEA_Z - 0.5, SEA_Z + 1.5, z))
  return h
}

/** Height of the drivable surface: terrain plus the raised kerb and sidewalk in the city. */
export function surfaceHeight(x: number, z: number): number {
  if (arena.highway) return highwayHeight(x, z)
  const h = terrainHeight(x, z)
  if (cityMask(x, z) <= 0) return h
  const d = roadSDF(x, z)
  return d <= 0 ? h : h + plinth(x, z, d) * smoothstep(0, KERB_RAMP, d)
}

/** Rumble strips line park corners tighter than this radius. */
const KERB_MAX_R = 90
function ringCurvatureNear(x: number, z: number): number {
  let best = 1e9, k = 0
  for (const p of cellAt(x, z).ring) { const d = primDist(p, x, z); if (d < best) { best = d; k = p.kind ? 1 / p.r : 0 } }
  return k
}
const waterAt = (x: number, z: number, h: number) =>
  (z > SEA_Z && h < SEA_LEVEL) || (h < LAKE.level && Math.abs(x - LAKE.x) < LAKE.rx * 1.3 && Math.abs(z - LAKE.z) < LAKE.rz * 1.3)

export function surfaceType(x: number, z: number, d = roadSDF(x, z)): SurfaceType {
  if (d < 0) return 'asphalt'
  if (cityMask(x, z) > 0.5 && z < SEA_Z) return d < SIDEWALK_W ? 'sidewalk' : 'paved'
  if (waterAt(x, z, terrainHeight(x, z))) return 'water'
  if (d < 1.1 && ringCurvatureNear(x, z) > 1 / KERB_MAX_R) return 'kerb'
  if (d < 1.6) return 'gravel'
  return 'grass'
}

const E = 0.12
/** Everything a tyre needs to know about the ground. Pass `out` to avoid allocation. */
export function sampleSurface(x: number, z: number, out?: SurfaceSample): SurfaceSample {
  const o = out ?? { height: 0, nx: 0, ny: 1, nz: 0, type: 'asphalt', roadDist: 0 }
  if (arena.highway) return sampleHighway(x, z, o)
  const h = surfaceHeight(x, z)
  const dx = (surfaceHeight(x + E, z) - surfaceHeight(x - E, z)) / (2 * E)
  const dz = (surfaceHeight(x, z + E) - surfaceHeight(x, z - E)) / (2 * E)
  const l = 1 / Math.hypot(dx, 1, dz)
  o.height = h; o.nx = -dx * l; o.ny = l; o.nz = -dz * l
  o.roadDist = roadSDF(x, z)
  o.type = surfaceType(x, z, o.roadDist)
  return o
}

/* ───────── racing circuit: a closed loop over the ring and two city streets ───────── */
const START: [number, number] = [40, 390]
const circuit = buildPath([[400, 390, 40], [400, 240, 18], [250, 240, 15], ...PARK, [-400, 390, 46]], true)
const rawAt = (s: number) => {
  s = ((s % circuit.length) + circuit.length) % circuit.length
  let i = circuit.prims.length - 1
  while (circuit.prims[i].s0 > s) i--
  return primAt(circuit.prims[i], s - circuit.prims[i].s0)
}
export const CIRCUIT_LENGTH = circuit.length
const START_S = (() => { let b = 0, bd = 1e9; for (let s = 0; s < CIRCUIT_LENGTH; s += 0.25) { const p = rawAt(s); const d = Math.hypot(p.x - START[0], p.z - START[1]); if (d < bd) { bd = d; b = s } } return b })()

export interface CircuitPoint extends PathPoint { s: number; y: number; /** usable metres left / right of the centreline */ wl: number; wr: number; /** left-pointing unit normal */ nx: number; nz: number }
/** Centreline at arc length s, wrapped. s = 0 is the start line; heading there is +X. */
export function circuitAt(s: number): PathPoint { return rawAt(s + START_S) }

export const CIRCUIT_STEP = CIRCUIT_LENGTH / Math.round(CIRCUIT_LENGTH / 2)
export const CIRCUIT: CircuitPoint[] = Array.from({ length: Math.round(CIRCUIT_LENGTH / 2) }, (_, i) => {
  const s = i * CIRCUIT_STEP, p = circuitAt(s)
  const nx = p.tz, nz = -p.tx
  const reach = (sg: number) => { let w = 0; while (w < RING_HW && roadSDF(p.x + nx * sg * w, p.z + nz * sg * w) < -0.05) w += 0.25; return w }
  return { ...p, s, y: terrainHeight(p.x, p.z), nx, nz, wl: reach(1), wr: reach(-1) }
})
/** Nearest circuit position. Pass the previous s as a hint to search locally and stay on the right leg. */
export function projectToCircuit(x: number, z: number, hint?: number): { s: number; lateral: number; dist: number; index: number } {
  const n = CIRCUIT.length
  let bi = 0, bd = Infinity
  const test = (i: number) => { const p = CIRCUIT[i], d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; bi = i } }
  if (hint === undefined) for (let i = 0; i < n; i++) test(i)
  else { const h = Math.round(hint / CIRCUIT_STEP); for (let k = -30; k <= 30; k++) test((((h + k) % n) + n) % n) }
  const p = CIRCUIT[bi]
  const along = (x - p.x) * p.tx + (z - p.z) * p.tz
  const lateral = (x - p.x) * p.nx + (z - p.z) * p.nz
  return { s: (p.s + along + CIRCUIT_LENGTH) % CIRCUIT_LENGTH, lateral, dist: Math.sqrt(bd), index: bi }
}

/** Starting boxes behind the line, pole first. */
export const GRID_SLOTS = Array.from({ length: 8 }, (_, i) => {
  const s = CIRCUIT_LENGTH - 8 - i * 8, p = circuitAt(s), lat = i % 2 ? -3.2 : 3.2
  return { x: p.x + p.tz * lat, z: p.z - p.tx * lat, yaw: Math.atan2(p.tx, p.tz) }
})

/* ───────── road graph for traffic ───────── */
export interface Intersection { id: number; x: number; z: number; /** which arms exist: north is -Z */ arms: { n: boolean; s: boolean; e: boolean; w: boolean }; signal: boolean }
const NODES: [number, number, string][] = [
  [-400, 390, ''], [-225, 390, 'new'], [-50, 390, 'new'], [100, 390, 'new'], [250, 390, 'new'], [400, 390, ''],
  [-400, 240, 'nse'], [-225, 240, 'nsew'], [-50, 240, 'nsew'], [100, 240, 'nsew'], [250, 240, 'nsew'], [400, 240, 'nsw'],
  [-400, 90, 'nse'], [-225, 90, 'sew'], [-50, 90, 'nsew'], [100, 90, 'nsew'], [250, 90, 'nsew'], [400, 90, 'nsw'],
  [-50, -60, 'se'], [100, -60, 'sew'], [250, -60, 'nsew'], [400, -60, 'sw'],
]
export const INTERSECTIONS: Intersection[] = NODES.filter((n) => n[2]).map(([x, z, a], id) => ({
  id, x, z, arms: { n: a.includes('n'), s: a.includes('s'), e: a.includes('e'), w: a.includes('w') }, signal: a.length >= 3,
}))
/* ───────── crossings ───────── */
export type Arm = 'n' | 's' | 'e' | 'w'
export const ARM_DIR: Record<Arm, [number, number]> = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }
export interface Crosswalk {
  node: number; arm: Arm; axis: SignalAxis
  /** centre of the zebra on the arm's centreline */
  x: number; z: number
  /** unit vector out of the junction along the arm */
  dx: number; dz: number
  /** half width of the road being crossed and half depth of the zebra along the arm */
  hw: number; hd: number
  /** distance from the junction centre to the zebra centre, and to the stop line */
  dist: number; stop: number
}
export const CROSSWALKS: Crosswalk[] = []
/** From the crossing road's edge: zebra centre, half its depth, stop line. Traffic in src/npc stops at the same marks. */
export const ZEBRA_AT = 5.8, ZEBRA_HALF = 1.6, STOP_AT = 8.6
/** Ring arms run along the ring itself: z = 390, x = ±400, and where it leaves for the park. */
const armHw = (x: number, z: number, arm: Arm) => (arm === 'n' && z === -60) || ((arm === 'e' || arm === 'w') && z === 390) || ((arm === 'n' || arm === 's') && Math.abs(x) === 400) ? RING_HW : GRID_HW
for (const n of INTERSECTIONS) {
  if (!n.signal) continue
  for (const arm of ['n', 's', 'e', 'w'] as const) {
    if (!n.arms[arm]) continue
    const [dx, dz] = ARM_DIR[arm]
    const crossHw = Math.max(...(['n', 's', 'e', 'w'] as const).filter((a) => n.arms[a] && (ARM_DIR[a][0] !== 0) !== (dx !== 0)).map((a) => armHw(n.x, n.z, a)))
    const dist = crossHw + ZEBRA_AT
    CROSSWALKS.push({ node: n.id, arm, axis: dx !== 0 ? 'ew' : 'ns', x: n.x + dx * dist, z: n.z + dz * dist, dx, dz, hw: armHw(n.x, n.z, arm), hd: ZEBRA_HALF, dist, stop: crossHw + STOP_AT })
  }
}
/** Flat top of the kerb stone, metres behind the road edge. */
export const KERB_TOP = 0.32
for (const c of CROSSWALKS) {
  const r = Math.max(c.hw, c.hd) + 5
  for (let j = Math.floor((c.z - r + MAP_HALF) / CELL); j <= Math.floor((c.z + r + MAP_HALF) / CELL); j++)
    for (let i = Math.floor((c.x - r + MAP_HALF) / CELL); i <= Math.floor((c.x + r + MAP_HALF) / CELL); i++) if (i >= 0 && j >= 0 && i < GN && j < GN) cells[j * GN + i].walks.push(c)
}
/** 0..1: kerbs sink to the road at crossings, over the first metre and a half behind the edge. d = roadSDF. */
export function kerbDrop(x: number, z: number, d: number): number {
  if (d > 1.7) return 0
  const near = cellAt(x, z).walks
  for (let i = 0; i < near.length; i++) {
    const c = near[i], rx = x - c.x, rz = z - c.z, along = Math.abs(rx * c.dx + rz * c.dz)
    if (along > c.hd + 1) continue
    const across = Math.abs(-rx * c.dz + rz * c.dx)
    if (across > c.hw + 3.2 || across < c.hw - 0.5) continue
    return (1 - smoothstep(c.hd + 0.1, c.hd + 1, along)) * (1 - smoothstep(KERB_TOP, 1.6, Math.max(d, KERB_TOP)))
  }
  return 0
}
/** Height of the pavement above the road, dropped kerbs included. */
export const plinth = (x: number, z: number, d: number) => { const m = cityMask(x, z); return m <= 0 ? 0 : CITY_PLINTH * m - (CITY_PLINTH * m - 0.018 * m) * kerbDrop(x, z, d) }

export interface RoadEdge { id: number; road: string; a: number; b: number; hw: number; length: number; /** sampled centreline from a to b every ~2 m */ points: PathPoint[] }
export const ROAD_EDGES: RoadEdge[] = []
for (const r of ROADS) {
  const on: { node: number; s: number }[] = []
  for (const n of INTERSECTIONS) {
    let bs = -1, bd = 1.5
    for (let s = 0; s <= r.length; s += 1) { const p = roadAt(r, s), d = Math.hypot(p.x - n.x, p.z - n.z); if (d < bd) { bd = d; bs = s } }
    if (bs >= 0) on.push({ node: n.id, s: bs })
  }
  on.sort((p, q) => p.s - q.s)
  for (let i = 0; i + 1 < on.length; i++) {
    const s0 = on[i].s, s1 = on[i + 1].s, len = s1 - s0, m = Math.max(2, Math.round(len / 2))
    ROAD_EDGES.push({ id: ROAD_EDGES.length, road: r.id, a: on[i].node, b: on[i + 1].node, hw: r.hw, length: len, points: Array.from({ length: m + 1 }, (_, k) => roadAt(r, s0 + (len * k) / m)) })
  }
}

/* ───────── buildable blocks ───────── */
export interface Block { id: number; x0: number; x1: number; z0: number; z1: number; district: District }
const inset = (hw: number) => hw + SIDEWALK_W
export const BLOCKS: Block[] = []
{
  const add = (xs: number[], zs: number[]) => {
    for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) {
      const side = (v: number) => inset(Math.abs(v) === 400 || v === 390 ? RING_HW : GRID_HW)
      const x0 = xs[i] + side(xs[i]), x1 = xs[i + 1] - side(xs[i + 1]), z0 = zs[j] + side(zs[j]), z1 = zs[j + 1] - side(zs[j + 1])
      BLOCKS.push({ id: BLOCKS.length, x0, x1, z0, z1, district: districtAt((x0 + x1) / 2, (z0 + z1) / 2) })
    }
  }
  add([-400, -225, -50], [90, 240, 390])
  add([-50, 100, 250, 400], [-60, 90, 240, 390])
  // old town, north of the residential blocks; its west and north sides face the ring and the park
  BLOCKS.push({ id: BLOCKS.length, x0: -372, x1: -215, z0: -66, z1: 78.5, district: 'oldtown' })
  BLOCKS.push({ id: BLOCKS.length, x0: -200, x1: -61.5, z0: -66, z1: 78.5, district: 'oldtown' })
  // backdrop strip east of the ring
  BLOCKS.push({ id: BLOCKS.length, x0: 412.5, x1: 494, z0: -60, z1: 380, district: 'downtown' })
}

/* ───────── barriers ───────── */
export interface Barrier { x: number; z: number; yaw: number; length: number }
/** Portable blocks closing side streets while a race is on. yaw aligns local +Z with the barrier's long axis. */
export const RACE_BARRIERS: Barrier[] = []
/** Permanent steel guard rail beside the parkway. */
export const GUARDRAILS: Barrier[] = []
const onCircuit = (x: number, z: number, m: number) => { const q = projectToCircuit(x, z); const p = CIRCUIT[q.index]; return Math.abs(q.lateral) < (q.lateral > 0 ? p.wl : p.wr) + m && q.dist < 14 }
for (let i = 0; i < CIRCUIT.length; i++) {
  const p = CIRCUIT[i]
  for (const sg of [1, -1]) {
    const o = RING_HW + 0.9, x = p.x + p.nx * sg * o, z = p.z + p.nz * sg * o
    if (roadSDF(x + p.nx * sg * 2, z + p.nz * sg * 2) < -0.4 && !onCircuit(x, z, 0.2)) RACE_BARRIERS.push({ x, z, yaw: Math.atan2(p.tx, p.tz), length: CIRCUIT_STEP + 0.05 })
  }
}
{
  const ring = ROADS[0], step = 4
  for (let s = 60; s < ring.length; s += step) {
    const p = roadAt(ring, s)
    if (p.z > -90) { if (s > 400) break; continue }
    for (const sg of [1, -1]) {
      const o = RING_HW + 4.2, x = p.x + p.tz * sg * o, z = p.z - p.tx * sg * o
      if (roadSDF(x, z) > 3.4) GUARDRAILS.push({ x, z, yaw: Math.atan2(p.tx, p.tz), length: step * (1 + Math.max(0, (p.k * -sg) * o)) + 0.1 })
    }
  }
}

/* ───────── grandstands ───────── */
export interface Stand { id: number; x: number; z: number; /** local +Z faces the track */ yaw: number; length: number; rows: number }
export const STAND_ROW_DEPTH = 0.85, STAND_ROW_RISE = 0.46, STAND_SEAT_W = 0.55, STAND_BASE = 1.1
const standAt = (s: number, side: 1 | -1, off: number, length: number, rows: number, id: number): Stand => {
  const p = circuitAt(s), nx = p.tz * side, nz = -p.tx * side
  return { id, x: p.x + nx * off, z: p.z + nz * off, yaw: Math.atan2(-nx, -nz), length, rows }
}
export const STANDS: Stand[] = [
  standAt(CIRCUIT_LENGTH - 150, -1, 17, 64, 16, 0), standAt(CIRCUIT_LENGTH - 72, -1, 17, 64, 16, 1), standAt(6, -1, 17, 64, 16, 2), standAt(84, -1, 17, 64, 16, 3), standAt(162, -1, 17, 64, 12, 4),
]
/** Extra stands at park corners, on the outside of the bend. */
for (const [x, z, len] of [[440, -400, 44], [130, -405, 40], [-400, -375, 44], [-125, -265, 36]] as const) {
  const q = projectToCircuit(x, z), p = CIRCUIT[q.index]
  STANDS.push(standAt(p.s, p.k > 0 ? 1 : -1, 21, len, 10, STANDS.length))
}
export const seatsPerRow = (st: Stand) => Math.floor((st.length - 2) / STAND_SEAT_W)
/** World position of a seat (feet level). Row 0 is nearest the track. */
export function seatPosition(st: Stand, row: number, col: number): [number, number, number] {
  const lx = (col + 0.5) * STAND_SEAT_W - (seatsPerRow(st) * STAND_SEAT_W) / 2, lz = -row * STAND_ROW_DEPTH
  const c = Math.cos(st.yaw), s = Math.sin(st.yaw)
  return [st.x + lx * c + lz * s, terrainHeight(st.x, st.z) + STAND_BASE + row * STAND_ROW_RISE, st.z - lx * s + lz * c]
}
