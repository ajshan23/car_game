/**
 * The highway: a closed ring road of about nine and a half kilometres, two carriageways of three lanes. It lies around the
 * city in the same coordinates but is a map of its own: while `arena.highway` in ../layout is on, the ground functions there
 * answer with the ones below and the city is neither drawn nor simulated.
 *
 * Pure data and maths like ../layout. `s` runs along the centreline in the direction of the player's carriageway, `lat` is metres
 * to the RIGHT of it: the player's lanes are positive, oncoming traffic is negative.
 */
import { lerp, smoothstep } from '@/core/rng'
import type { SurfaceSample } from '@/core/types'

/** Half width of the concrete median, and of everything paved. */
export const MEDIAN_HW = 0.3, PAVED = 15.4
/** Where the crash barriers stand. */
export const RAIL = 15.9
export const LANE_W = 3.6
/** Lane centres of the player's carriageway: fast, middle, slow. The oncoming ones are the same, negative. */
export const LANES = [3.4, 7, 10.6] as const
/** Painted edge lines; beyond the outer one is the hard shoulder. */
export const EDGE_IN = 1.45, EDGE_OUT = 12.55

/* ───────── route ───────── */
export interface HighwayPoint { x: number; z: number; /** unit tangent */ tx: number; tz: number; /** 1/m, positive bends to the right */ k: number }
const R0 = 1450
/** Wide sweepers: no bend is tighter than 500 m, so all of it can be driven at 300 km/h by somebody who picks a lane. */
const WAVES: [number, number, number][] = [[2, 0.115, 0.4], [3, 0.055, 1.9], [5, 0.027, 4.1], [7, 0.0055, 0.8]]
const radius = (a: number) => { let r = 1; for (const [n, amp, ph] of WAVES) r += amp * Math.cos(n * a + ph); return r * R0 }
const STEP_WANTED = 4
const built = (() => {
  const M = 16384, xs = new Float64Array(M + 1), zs = new Float64Array(M + 1), ss = new Float64Array(M + 1)
  for (let i = 0; i <= M; i++) { const a = (i / M) * Math.PI * 2, r = radius(a); xs[i] = r * Math.sin(a); zs[i] = r * Math.cos(a); if (i) ss[i] = ss[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]) }
  const length = ss[M], n = Math.round(length / STEP_WANTED), step = length / n, x = new Float64Array(n), z = new Float64Array(n), tx = new Float64Array(n), tz = new Float64Array(n), k = new Float64Array(n)
  for (let i = 0, j = 0; i < n; i++) { const s = i * step; while (ss[j + 1] < s) j++; const t = (s - ss[j]) / (ss[j + 1] - ss[j]); x[i] = lerp(xs[j], xs[j + 1], t); z[i] = lerp(zs[j], zs[j + 1], t) }
  for (let i = 0; i < n; i++) { const a = (i + n - 1) % n, b = (i + 1) % n, dx = x[b] - x[a], dz = z[b] - z[a], l = Math.hypot(dx, dz); tx[i] = dx / l; tz[i] = dz / l }
  for (let i = 0; i < n; i++) { const a = (i + n - 1) % n, b = (i + 1) % n; k[i] = (tx[a] * tz[b] - tz[a] * tx[b]) / (2 * step) }
  return { length, n, step, x, z, tx, tz, k }
})()
export const HIGHWAY_LENGTH = built.length, HIGHWAY_N = built.n, HIGHWAY_STEP = built.step
export const wrapH = (s: number) => ((s % HIGHWAY_LENGTH) + HIGHWAY_LENGTH) % HIGHWAY_LENGTH
/** Signed shortest way from a to b along the ring. */
export const deltaH = (a: number, b: number) => { let d = (b - a) % HIGHWAY_LENGTH; if (d > HIGHWAY_LENGTH / 2) d -= HIGHWAY_LENGTH; else if (d <= -HIGHWAY_LENGTH / 2) d += HIGHWAY_LENGTH; return d }

export const highwayPoint = (): HighwayPoint => ({ x: 0, z: 0, tx: 0, tz: 1, k: 0 })
/** Centreline at s. Pass `out` to avoid allocation. */
export function highwayAt(s: number, out: HighwayPoint = highwayPoint()): HighwayPoint {
  const f = wrapH(s) / HIGHWAY_STEP, i = Math.min(HIGHWAY_N - 1, Math.floor(f)), t = f - i, j = (i + 1) % HIGHWAY_N, b = built
  const tx = lerp(b.tx[i], b.tx[j], t), tz = lerp(b.tz[i], b.tz[j], t), l = Math.hypot(tx, tz)
  out.x = lerp(b.x[i], b.x[j], t); out.z = lerp(b.z[i], b.z[j], t); out.tx = tx / l; out.tz = tz / l; out.k = lerp(b.k[i], b.k[j], t)
  return out
}
const tmp = highwayPoint()
/** World position of (s, lat). */
export function highwayPos(s: number, lat: number, out: { x: number; z: number }) { const p = highwayAt(s, tmp); out.x = p.x - p.tz * lat; out.z = p.z + p.tx * lat; return out }
/** Yaw of a car driving with (1) or against (-1) the direction of s. */
export const highwayYaw = (s: number, dir: 1 | -1 = 1) => { const p = highwayAt(s, tmp); return Math.atan2(p.tx * dir, p.tz * dir) }

/* ───────── from world to road ───────── */
const CELL = 48, GRID_HALF = 2208, GN = (GRID_HALF * 2) / CELL
let grid: Uint16Array | null = null
/** Nearest sample for the middle of every grid cell, so a lookup starts a few steps from its answer. */
function makeGrid(): Uint16Array {
  const g = new Uint16Array(GN * GN), { x, z, n } = built
  for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) {
    const px = (i + 0.5) * CELL - GRID_HALF, pz = (j + 0.5) * CELL - GRID_HALF; let best = Infinity, bi = 0
    for (let q = 0; q < n; q += 8) { const d = (x[q] - px) ** 2 + (z[q] - pz) ** 2; if (d < best) { best = d; bi = q } }
    g[j * GN + i] = bi
  }
  return g
}
export interface HighwayPos { s: number; lat: number }
export const highwayHere = (): HighwayPos => ({ s: 0, lat: 0 })
/** Where on the ring a world position is. Exact and continuous within a few hundred metres of the road. */
export function onHighway(px: number, pz: number, out: HighwayPos): HighwayPos {
  grid ??= makeGrid()
  const { x, z, tx, tz, n } = built, gi = Math.max(0, Math.min(GN - 1, Math.floor((px + GRID_HALF) / CELL))), gj = Math.max(0, Math.min(GN - 1, Math.floor((pz + GRID_HALF) / CELL)))
  const dist = (q: number) => (x[q] - px) ** 2 + (z[q] - pz) ** 2
  let i = grid[gj * GN + gi], d = dist(i)
  for (const dir of [1, n - 1]) for (;;) { const q = (i + dir) % n, e = dist(q); if (e >= d) break; i = q; d = e }
  let f0 = (px - x[i]) * tx[i] + (pz - z[i]) * tz[i]
  if (f0 < 0) { i = (i + n - 1) % n; f0 = (px - x[i]) * tx[i] + (pz - z[i]) * tz[i] }
  // the foot of the perpendicular lies where the offset changes sign between two samples
  const j = (i + 1) % n, f1 = (px - x[j]) * tx[j] + (pz - z[j]) * tz[j], t = f0 - f1 > 1e-9 ? Math.max(0, Math.min(1, f0 / (f0 - f1))) : 0
  const cx = lerp(x[i], x[j], t), cz = lerp(z[i], z[j], t), ux = lerp(tx[i], tx[j], t), uz = lerp(tz[i], tz[j], t), l = Math.hypot(ux, uz)
  out.s = wrapH((i + t) * HIGHWAY_STEP); out.lat = (-(px - cx) * uz + (pz - cz) * ux) / l
  return out
}

/* ───────── heights ───────── */
const W = (Math.PI * 2) / HIGHWAY_LENGTH
const ROLL: [number, number, number][] = [[2, 15, 0.6], [5, 4.2, 2.1], [11, 1.1, 5]]
/** Height of the road, and its slope along s. */
export const highwayY = (s: number) => { let y = 24; for (const [n, a, p] of ROLL) y += a * Math.sin(n * W * s + p); return y }
export const highwayGrade = (s: number) => { let g = 0; for (const [n, a, p] of ROLL) g += a * n * W * Math.cos(n * W * s + p); return g }

const hash = (i: number, j: number) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
/** Smooth value noise, 0..1, one lattice cell per unit. */
export function hillNoise(x: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v)
  return (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) + (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b
}
/** The country the road was cut through: rolling fields, woods in the middle, mountains on the horizon. */
export function countryHeight(x: number, z: number): number {
  const r = Math.hypot(x, z)
  let h = 4 + 38 * hillNoise(x / 430 + 3.1, z / 430 - 1.7) + 9 * hillNoise(x / 140, z / 140 + 5)
  h += 34 * (1 - smoothstep(250, 900, r)) * hillNoise(x / 260 + 9, z / 260)
  const far = smoothstep(2050, 3600, r)
  if (far > 0) { const ridge = 1 - Math.abs(2 * hillNoise(x / 820 - 4, z / 820 + 2) - 1); h += far * (60 + 240 * ridge * ridge + 50 * hillNoise(x / 230, z / 230)) }
  return h
}
const here = highwayHere()
/** Verge, ditch, and the cutting or embankment that joins them to the country. */
const beside = (s: number, d: number, x: number, z: number) => { const y = highwayY(s) - 0.9 * smoothstep(17.6, 22, d); return d <= 24 ? y : lerp(y, countryHeight(x, z), smoothstep(24, 230, d)) }
export function highwayHeight(x: number, z: number): number { onHighway(x, z, here); const d = Math.abs(here.lat); return d <= 17.6 ? highwayY(here.s) : beside(here.s, d, x, z) }

const E = 0.15
/** Everything a tyre needs to know, same contract as `sampleSurface`. */
export function sampleHighway(x: number, z: number, o: SurfaceSample): SurfaceSample {
  onHighway(x, z, here)
  const { s, lat } = here, d = Math.abs(lat)
  let dx: number, dz: number
  if (d <= 17.4) { const p = highwayAt(s, tmp), g = highwayGrade(s) / (1 - p.k * lat); o.height = highwayY(s); dx = g * p.tx; dz = g * p.tz } else {
    o.height = highwayHeight(x, z)
    dx = (highwayHeight(x + E, z) - highwayHeight(x - E, z)) / (2 * E); dz = (highwayHeight(x, z + E) - highwayHeight(x, z - E)) / (2 * E)
  }
  const l = 1 / Math.hypot(dx, 1, dz)
  o.nx = -dx * l; o.ny = l; o.nz = -dz * l
  o.roadDist = d - PAVED; o.type = d < PAVED ? 'asphalt' : d < 18 ? 'gravel' : 'grass'
  return o
}

/* ───────── what stands on it ───────── */
/** Overpasses: a side road crossing on piers beside the rails, `skew` radians off square, deck underside `clear` metres above the road. */
export interface Overpass { s: number; skew: number; hw: number; clear: number }
export const OVERPASSES: Overpass[] = [[0.085, 0.12, 4.6], [0.27, -0.3, 5.6], [0.455, 0, 4.6], [0.64, 0.38, 5.6], [0.86, -0.1, 4.6]].map(([f, skew, hw]) => ({ s: f * HIGHWAY_LENGTH, skew, hw, clear: 5.6 }))
export const PIER_LAT = 18.2
/** Overhead signs above the player's carriageway. */
export interface Gantry { s: number; dir: 1 | -1 }
export const GANTRIES: Gantry[] = Array.from({ length: 11 }, (_, i) => ({ s: ((i + 0.4) / 11) * HIGHWAY_LENGTH, dir: (i % 3 === 1 ? -1 : 1) as 1 | -1 }))
  .filter((g) => OVERPASSES.every((o) => Math.abs(deltaH(g.s, o.s)) > 120))
/** Twin-armed lamps on the median; `LAMP_ARM` is how far out over each carriageway the light hangs. */
export const LAMP_STEP = HIGHWAY_LENGTH / Math.round(HIGHWAY_LENGTH / 48), LAMP_COUNT = Math.round(HIGHWAY_LENGTH / LAMP_STEP), LAMP_HEIGHT = 10.5, LAMP_ARM = 2.6
export const lampS = (i: number) => (i + 0.5) * LAMP_STEP
/** Rolling start: slow lane, at the speed of the traffic. */
export const HIGHWAY_START = { s: 40, lane: 2, speed: 27 }
