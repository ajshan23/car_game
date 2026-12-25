/**
 * Offline racing line: the lateral offset e(i) that minimises the squared curvature of the path
 * inside the road, solved by projected over-relaxation from a coarse grid to the full one.
 */
import { BAKED_CM, BAKED_KEY } from './baked-line'
import { clamp } from '@/core/rng'
import { N, STEP, cx, cz, cnx, cnz, heightAt, laneLimits, wrapIndex } from './track'

/** Half the widest supercar plus room for tracking error; the kerb faces in the city are 15 cm high. */
export const LINE_MARGIN = 1.6

export interface RacingLine {
  /** lateral offset, metres left of the centreline */
  e: Float64Array
  x: Float64Array; z: Float64Array
  /** distance to the next point along this line */
  ds: Float64Array
  /** heading of the line */
  yaw: Float64Array
  /** left-positive curvature */
  k: Float64Array
  /** vertical curvature: positive in a dip (more load), negative over a crest */
  kv: Float64Array
  /** dy/ds */
  grade: Float64Array
  /** rise of the road per metre to the left; roads here follow the hillside, so some bends are off-camber */
  bank: Float64Array
  length: number
}

/** `shortness` trades curvature for length. Every car here laps fastest at 0, the pure minimum-curvature line. */
export function solveOffsets(margin = LINE_MARGIN, shortness = 0): Float64Array {
  const { lo, hi } = laneLimits(margin)
  const e = new Float64Array(N)
  for (const stride of [16, 8, 4, 2, 1]) {
    const m = Math.floor(N / stride)
    const id = (j: number) => Math.round((j * N) / m) % N
    const px = new Float64Array(m), pz = new Float64Array(m), o = new Float64Array(m)
    for (let j = 0; j < m; j++) { const i = id(j); o[j] = e[i]; px[j] = cx[i] + cnx[i] * o[j]; pz[j] = cz[i] + cnz[i] * o[j] }
    // the length term must keep its meaning as the spacing changes
    const w = shortness * (stride * STEP) ** 2, diag = 6 + 2 * w
    for (let sweep = 0; sweep < 420; sweep++) {
      const omega = 1.62
      for (let q = 0; q < m; q++) {
        const j = sweep & 1 ? m - 1 - q : q
        const a = (j - 2 + m) % m, b = (j - 1 + m) % m, c = (j + 1) % m, d = (j + 2) % m
        const gx = px[a] - 4 * px[b] + 6 * px[j] - 4 * px[c] + px[d] + w * (2 * px[j] - px[b] - px[c])
        const gz = pz[a] - 4 * pz[b] + 6 * pz[j] - 4 * pz[c] + pz[d] + w * (2 * pz[j] - pz[b] - pz[c])
        const i = id(j)
        const v = clamp(o[j] - (omega * (gx * cnx[i] + gz * cnz[i])) / diag, lo[i], hi[i])
        const dv = v - o[j]
        o[j] = v; px[j] += cnx[i] * dv; pz[j] += cnz[i] * dv
      }
    }
    for (let j = 0; j < m; j++) {
      const i0 = id(j), i1 = j + 1 < m ? id(j + 1) : N, o1 = o[(j + 1) % m]
      for (let i = i0; i < i1; i++) e[i] = clamp(o[j] + ((o1 - o[j]) * (i - i0)) / (i1 - i0), lo[i], hi[i])
    }
  }
  return e
}

const smooth = (a: Float64Array, passes: number): Float64Array<ArrayBuffer> => {
  let s = Float64Array.from(a), t = new Float64Array(N)
  for (let p = 0; p < passes; p++) { for (let i = 0; i < N; i++) t[i] = 0.25 * s[wrapIndex(i - 1)] + 0.5 * s[i] + 0.25 * s[wrapIndex(i + 1)]; [s, t] = [t, s] }
  return s
}

export function buildLine(e: Float64Array): RacingLine {
  const f = () => new Float64Array(N)
  const l: RacingLine = { e, x: f(), z: f(), ds: f(), yaw: f(), k: f(), kv: f(), grade: f(), bank: f(), length: 0 }
  const y = f()
  for (let i = 0; i < N; i++) { l.x[i] = cx[i] + cnx[i] * e[i]; l.z[i] = cz[i] + cnz[i] * e[i]; y[i] = heightAt(l.x[i], l.z[i]) }
  for (let i = 0; i < N; i++) { const j = (i + 1) % N; l.ds[i] = Math.hypot(l.x[j] - l.x[i], l.z[j] - l.z[i]); l.length += l.ds[i] }
  const ys = smooth(y, 6)
  for (let i = 0; i < N; i++) {
    const a = wrapIndex(i - 1), c = (i + 1) % N
    const ax = l.x[i] - l.x[a], az = l.z[i] - l.z[a], bx = l.x[c] - l.x[i], bz = l.z[c] - l.z[i]
    l.yaw[i] = Math.atan2(l.x[c] - l.x[a], l.z[c] - l.z[a])
    // turning towards +X from +Z is a left turn (yaw grows)
    l.k[i] = Math.atan2(bx * az - bz * ax, ax * bx + az * bz) / ((l.ds[a] + l.ds[i]) / 2)
    const g0 = (ys[i] - ys[a]) / l.ds[a], g1 = (ys[c] - ys[i]) / l.ds[i]
    l.grade[i] = (g0 + g1) / 2
    l.kv[i] = (g1 - g0) / ((l.ds[a] + l.ds[i]) / 2)
  }
  for (let i = 0; i < N; i++) l.bank[i] = (heightAt(l.x[i] + cnx[i] * 0.8, l.z[i] + cnz[i] * 0.8) - heightAt(l.x[i] - cnx[i] * 0.8, l.z[i] - cnz[i] * 0.8)) / 1.6
  l.k = smooth(l.k, 5); l.kv = smooth(l.kv, 8); l.bank = smooth(l.bank, 5)
  return l
}

/** Identifies the map a baked line belongs to. */
export const trackKey = () => { let h = 0; for (let i = 0; i < N; i += 3) h = (h * 31 + Math.round(cx[i] * 10) * 7 + Math.round(cz[i] * 10)) | 0; return `${N}:${h}` }

let cached: RacingLine | null = null
/** The line everyone drives: the minimum-time one from bake.ts, or a fresh minimum-curvature one if the map has changed. */
export const racingLine = () => (cached ??= buildLine(BAKED_KEY === trackKey() ? Float64Array.from(BAKED_CM, (v) => v / 100) : solveOffsets()))
