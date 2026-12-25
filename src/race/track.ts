/**
 * The circuit as flat arrays plus an allocation-free projector. `lateral` is metres left of the centreline everywhere in
 * src/race, and curvature is LEFT-positive (the vehicle's convention), the opposite sign of `PathPoint.k`.
 */
import { CIRCUIT, CIRCUIT_LENGTH, CIRCUIT_STEP, roadSDF, terrainHeight } from '@/world/layout'

export const N = CIRCUIT.length
export const LENGTH = CIRCUIT_LENGTH
export const STEP = CIRCUIT_STEP

const arr = (f: (i: number) => number) => Float64Array.from({ length: N }, (_, i) => f(i))
export const cx = arr((i) => CIRCUIT[i].x), cz = arr((i) => CIRCUIT[i].z)
export const ctx = arr((i) => CIRCUIT[i].tx), ctz = arr((i) => CIRCUIT[i].tz)
export const cnx = arr((i) => CIRCUIT[i].nx), cnz = arr((i) => CIRCUIT[i].nz)
export const ck = arr((i) => -CIRCUIT[i].k)

/**
 * Usable road left and right of the centreline. Junction mouths widen the measured road for a few metres;
 * taking the minimum over ±12 m stops anyone from planning a line through those pockets.
 */
const windowMin = (f: (i: number) => number) => arr((i) => { let m = Infinity; for (let k = -6; k <= 6; k++) m = Math.min(m, f((i + k + N) % N)); return m })
export const roadL = windowMin((i) => CIRCUIT[i].wl), roadR = windowMin((i) => CIRCUIT[i].wr)

/**
 * Lateral range in which a car's centre keeps `margin` to the road edge in every direction, not just sideways:
 * at a street corner the kerb is closer diagonally than across.
 */
export function laneLimits(margin: number): { lo: Float64Array; hi: Float64Array } {
  const known = limits.get(margin)
  if (known) return known
  const reach = (i: number, sg: 1 | -1, most: number) => {
    const inside = (w: number) => roadSDF(cx[i] + cnx[i] * sg * w, cz[i] + cnz[i] * sg * w) <= -margin
    if (most <= 0 || !inside(0)) return 0
    if (inside(most)) return most
    let a = 0, b = most
    for (let k = 0; k < 7; k++) { const m = (a + b) / 2; if (inside(m)) a = m; else b = m }
    return a
  }
  const made = { lo: arr((i) => -reach(i, -1, roadR[i] - margin)), hi: arr((i) => reach(i, 1, roadL[i] - margin)) }
  limits.set(margin, made)
  return made
}
const limits = new Map<number, { lo: Float64Array; hi: Float64Array }>()

export const wrapIndex = (i: number) => ((i % N) + N) % N
export const wrapS = (s: number) => ((s % LENGTH) + LENGTH) % LENGTH
/** Signed shortest distance from a to b along the lap, in (-L/2, L/2]. */
export const deltaS = (a: number, b: number) => { let d = (b - a) % LENGTH; if (d > LENGTH / 2) d -= LENGTH; else if (d <= -LENGTH / 2) d += LENGTH; return d }

export interface TrackPos { s: number; lateral: number; dist: number; index: number }
export const trackPos = (): TrackPos => ({ s: 0, lateral: 0, dist: 0, index: 0 })

/** Like layout's projectToCircuit, but writes into `out` and stays accurate inside tight bends. `hint` < 0 searches the whole lap. */
export function project(x: number, z: number, hint: number, out: TrackPos, reach = 14): TrackPos {
  let bi = 0, bd = Infinity
  if (hint < 0) {
    for (let i = 0; i < N; i++) { const d = (cx[i] - x) ** 2 + (cz[i] - z) ** 2; if (d < bd) { bd = d; bi = i } }
  } else {
    const h = Math.round(hint / STEP)
    for (let k = -reach; k <= reach; k++) { const i = wrapIndex(h + k), d = (cx[i] - x) ** 2 + (cz[i] - z) ** 2; if (d < bd) { bd = d; bi = i } }
  }
  const dx = x - cx[bi], dz = z - cz[bi]
  const lat = dx * cnx[bi] + dz * cnz[bi]
  // off-centre on an arc, a metre of travel covers more or less than a metre of centreline
  const along = (dx * ctx[bi] + dz * ctz[bi]) / Math.max(0.35, 1 - ck[bi] * lat)
  out.s = wrapS(bi * STEP + along)
  out.lateral = lat
  out.dist = Math.sqrt(bd)
  out.index = bi
  return out
}

/** Linear interpolation of any per-point array at arc length s. */
export function at(a: ArrayLike<number>, s: number): number {
  const f = wrapS(s) / STEP, i = Math.floor(f), t = f - i
  const i0 = i % N, i1 = (i + 1) % N
  return a[i0] + (a[i1] - a[i0]) * t
}
/** World position of (s, lateral). The centreline is a polyline with 2 m chords: off by under 4 cm at the tightest bend. */
export function worldAt(s: number, lateral: number, out: { x: number; z: number }) {
  out.x = at(cx, s) + at(cnx, s) * lateral
  out.z = at(cz, s) + at(cnz, s) * lateral
  return out
}
export const heightAt = terrainHeight
/** Direction of travel at s as a yaw angle. */
export const headingAt = (s: number) => Math.atan2(at(ctx, s), at(ctz, s))
