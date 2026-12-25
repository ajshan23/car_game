import { clamp } from '@/core/rng'

export interface PathSample { x: number; z: number; tx: number; tz: number; k: number }
export const newSample = (): PathSample => ({ x: 0, z: 0, tx: 0, tz: 1, k: 0 })

/**
 * A polyline resampled at an even step so position, projection and curvature are O(1) or a short local search.
 * Lateral convention throughout src/npc: positive is to the RIGHT of travel, (-tz, tx).
 */
export class Path {
  readonly n: number
  readonly len: number
  readonly step: number
  readonly x: Float32Array
  readonly z: Float32Array
  readonly k: Float32Array

  constructor(pts: readonly { x: number; z: number }[], step = 1) {
    const cum = [0]
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z))
    this.len = cum[cum.length - 1]
    this.n = Math.max(2, Math.round(this.len / step) + 1)
    this.step = this.len / (this.n - 1)
    this.x = new Float32Array(this.n); this.z = new Float32Array(this.n); this.k = new Float32Array(this.n)
    for (let i = 0, j = 0; i < this.n; i++) {
      const s = Math.min(i * this.step, this.len)
      while (j < pts.length - 2 && cum[j + 1] < s) j++
      const t = clamp((s - cum[j]) / Math.max(cum[j + 1] - cum[j], 1e-6), 0, 1)
      this.x[i] = pts[j].x + (pts[j + 1].x - pts[j].x) * t
      this.z[i] = pts[j].z + (pts[j + 1].z - pts[j].z) * t
    }
    for (let i = 1; i < this.n - 1; i++) {
      const ax = this.x[i] - this.x[i - 1], az = this.z[i] - this.z[i - 1], bx = this.x[i + 1] - this.x[i], bz = this.z[i + 1] - this.z[i]
      this.k[i] = Math.atan2(ax * bz - az * bx, ax * bx + az * bz) / this.step
    }
    this.k[0] = this.k[1] ?? 0; this.k[this.n - 1] = this.k[this.n - 2] ?? 0
  }

  /** Beyond either end the path continues straight, so look-ahead points stay well defined. */
  at(s: number, o: PathSample): PathSample {
    const f = clamp(s / this.step, 0, this.n - 1), i = Math.min(f | 0, this.n - 2), t = f - i
    const dx = this.x[i + 1] - this.x[i], dz = this.z[i + 1] - this.z[i]
    o.tx = dx / this.step; o.tz = dz / this.step
    const over = s < 0 ? s : s > this.len ? s - this.len : 0
    o.x = this.x[i] + dx * t + o.tx * over; o.z = this.z[i] + dz * t + o.tz * over
    o.k = this.k[i] + (this.k[i + 1] - this.k[i]) * t
    return o
  }

  /** Arc length of the closest point with s in [a, b]; the signed lateral offset is left in `lastLat`. */
  project(x: number, z: number, a = 0, b = this.len): number {
    const i0 = clamp(Math.floor(a / this.step), 0, this.n - 1), i1 = clamp(Math.ceil(b / this.step), 0, this.n - 1)
    const stride = i1 - i0 > 24 ? 4 : 1
    let bi = i0, bd = Infinity
    for (let i = i0; i <= i1; i += stride) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i } }
    if (stride > 1) for (let i = Math.max(i0, bi - 3), e = Math.min(i1, bi + 3); i <= e; i++) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i } }
    const j = Math.min(bi, this.n - 2)
    const tx = (this.x[j + 1] - this.x[j]) / this.step, tz = (this.z[j + 1] - this.z[j]) / this.step
    const dx = x - this.x[j], dz = z - this.z[j]
    lastLat = dx * -tz + dz * tx
    return j * this.step + dx * tx + dz * tz
  }
}
let lastLat = 0
export const projectedLat = () => lastLat
