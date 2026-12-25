import { clamp } from '@/core/rng'

/**
 * Normalised magic formula: peak 1 at slip 1, so peak friction, peak slip and curve shape stay independent.
 * B is solved from C and E once.
 */
function solveB(C: number, E: number): number {
  const target = Math.tan(Math.PI / (2 * C))
  let b = target
  for (let i = 0; i < 40; i++) {
    const f = b - E * (b - Math.atan(b)) - target
    b -= f / (1 - E * (1 - 1 / (1 + b * b)))
  }
  return b
}
const LONG = { C: 1.5, E: 0.25, B: 0 }, LAT = { C: 1.36, E: 0.1, B: 0 }
LONG.B = solveB(LONG.C, LONG.E)
LAT.B = solveB(LAT.C, LAT.E)

export const magicLong = (s: number) => { const x = LONG.B * s; return Math.sin(LONG.C * Math.atan(x - LONG.E * (x - Math.atan(x)))) }
export const magicLat = (s: number) => { const x = LAT.B * s; return Math.sin(LAT.C * Math.atan(x - LAT.E * (x - Math.atan(x)))) }

/** Slip at peak friction on dry asphalt at nominal load. */
export const PEAK_KAPPA = 0.115, PEAK_TAN_ALPHA = 0.135
/** Relaxation lengths, m. */
export const RELAX_X = 0.24, RELAX_Y = 0.4
/** The carcass never remembers more slip than this many times the peak. */
const MAX_RHO = 4

/** Grip against carcass temperature: cold rubber is ~8 % down, overheated rubber goes greasy. */
export function tempGrip(t: number): number {
  if (t < 80) { const d = (80 - t) / 70; return 1 - 0.08 * Math.min(d * d, 1.3) }
  if (t < 105) return 1
  return Math.max(0.72, 1 - (t - 105) * 0.004)
}

/** One tyre's contact patch. Carcass deflections u, v are the state, which is what lets a parked car sit on a slope. */
export class Tyre {
  /** carcass deflection (m), forward and left */
  u = 0
  v = 0
  /** results of the last update, wheel frame */
  fx = 0
  fy = 0
  /** combined slip relative to the grip peak, practical slips */
  rho = 0
  kappa = 0
  tanAlpha = 0
  /** W dissipated by sliding */
  heat = 0

  reset() { this.u = this.v = this.fx = this.fy = this.rho = this.kappa = this.tanAlpha = this.heat = 0 }

  /**
   * @param vx patch speed forward, @param vsx slip speed (vx − ω·r), @param vy patch speed left
   * @param mux @param muy peak friction, @param slip peak-slip scale, @param lean top of the wheel leaning left, rad
   * @param mass inertia the low-speed damping has to settle (effective wheel mass)
   */
  update(dt: number, vx: number, vsx: number, vy: number, fz: number, mux: number, muy: number, slip: number, lean: number, mass: number) {
    if (fz <= 0) {
      // unloaded rubber springs straight within a few milliseconds
      const k = 1 / (1 + dt * 200)
      this.u *= k; this.v *= k; this.fx = this.fy = this.heat = 0
      this.rho = this.kappa = this.tanAlpha = 0
      return
    }
    const roll = Math.abs(vx)
    let u = (this.u - vsx * dt) / (1 + (roll * dt) / RELAX_X)
    let v = (this.v - vy * dt) / (1 + (roll * dt) / RELAX_Y)
    const kp = PEAK_KAPPA * slip, ap = PEAK_TAN_ALPHA * slip
    let sx = u / (RELAX_X * kp), sy = v / (RELAX_Y * ap)
    let rho = Math.hypot(sx, sy)
    if (rho > MAX_RHO) { const k = MAX_RHO / rho; u *= k; v *= k; sx *= k; sy *= k; rho = MAX_RHO }
    this.u = u; this.v = v
    this.kappa = u / RELAX_X; this.tanAlpha = v / RELAX_Y; this.rho = rho
    // camber thrust enters as a small extra slip angle
    sy += (0.07 * lean) / ap
    const r = Math.hypot(sx, sy)
    let fx = 0, fy = 0
    const vs = Math.hypot(vsx, vy)
    if (r > 1e-6) {
      let dx = sx / r, dy = sy / r
      if (r > 1 && vs > 0.3) {
        // Past the peak the whole patch slides and friction simply opposes the sliding velocity.
        const w = clamp((r - 1) * 0.6, 0, 1)
        dx += (-vsx / vs - dx) * w; dy += (-vy / vs - dy) * w
        const l = Math.hypot(dx, dy) || 1
        dx /= l; dy /= l
      }
      // rubber friction falls as sliding speed rises
      const fade = r > 1 ? 1 / (1 + 0.006 * vs * Math.min(1, r - 1)) : 1
      fx = mux * fz * magicLong(r) * dx * fade
      fy = muy * fz * magicLat(r) * dy * fade
    }
    if (roll < 4) {
      // A rolling tyre damps itself; a standing one needs hysteresis or the car would ring on its carcass springs.
      const c = (1 - roll / 4) * Math.min(3200, (0.3 * mass) / dt)
      fx -= c * vsx; fy -= c * vy
      const e = Math.hypot(fx / (mux * fz), fy / (muy * fz))
      if (e > 1) { fx /= e; fy /= e }
    }
    this.fx = fx; this.fy = fy
    this.heat = r > 0.6 ? Math.abs(fx * vsx + fy * vy) : 0
  }
}
