/** Propagation maths, free of Web Audio and three.js so it can be tested headless. */
import { clamp, lerp, smoothstep } from '@/core/rng'

export const SOUND_SPEED = 343

/**
 * Frequency ratio heard for a moving source and listener. Web Audio dropped its Doppler support, so the synths are retuned instead.
 * (dx,dy,dz) points from the source to the listener; v is the source's velocity, u the listener's.
 */
export function dopplerRatio(dx: number, dy: number, dz: number, vx: number, vy: number, vz: number, ux: number, uy: number, uz: number): number {
  const d = Math.hypot(dx, dy, dz)
  if (d < 0.5) return 1
  const vs = (vx * dx + vy * dy + vz * dz) / d, vl = (ux * dx + uy * dy + uz * dz) / d
  return clamp((SOUND_SPEED - vl) / Math.max(60, SOUND_SPEED - vs), 0.6, 1.7)
}

/** Point source: full level inside `ref` metres, then falling with distance; reaches exactly zero at `max` so voices can be dropped there. */
export function distanceGain(d: number, ref: number, max: number, rolloff = 1): number {
  if (d <= ref) return 1
  return (ref / (ref + rolloff * (d - ref))) * (1 - smoothstep(max * 0.7, max, d))
}

/** Air swallows treble with distance; a building in the way swallows far more. */
export function airCutoff(d: number, occluded = 0): number {
  return lerp(19000 / Math.pow(1 + d / 70, 1.15), 900 / (1 + d / 250), occluded)
}

/** Energy in joules to a 0..1 loudness: 50 J is a tap, 0.5 MJ a write-off. Hearing is logarithmic, so this is too. */
export const crashLevel = (energy: number) => clamp((Math.log10(energy + 1) - 1.7) / 4, 0, 1)

export interface Wall { x: number; z: number; yaw: number; w: number; d: number; h: number }

/** Distance along a horizontal ray to a wall's footprint, or Infinity. (dx,dz) must be a unit vector. */
export function rayWall(b: Wall, ox: number, oz: number, dx: number, dz: number): number {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw), rx = ox - b.x, rz = oz - b.z
  // into the building's frame: local +Z = (sin yaw, cos yaw)
  const px = rx * c - rz * s, pz = rx * s + rz * c, qx = dx * c - dz * s, qz = dx * s + dz * c
  const hx = b.w / 2, hz = b.d / 2
  let t0 = 0, t1 = Infinity
  if (Math.abs(qx) < 1e-9) { if (Math.abs(px) > hx) return Infinity } else { const a = (-hx - px) / qx, e = (hx - px) / qx; t0 = Math.max(t0, Math.min(a, e)); t1 = Math.min(t1, Math.max(a, e)) }
  if (Math.abs(qz) < 1e-9) { if (Math.abs(pz) > hz) return Infinity } else { const a = (-hz - pz) / qz, e = (hz - pz) / qz; t0 = Math.max(t0, Math.min(a, e)); t1 = Math.min(t1, Math.max(a, e)) }
  return t0 <= t1 ? t0 : Infinity
}

const NEAR = 75, RAYS = 12
/**
 * What the listener is standing in. `refresh` a few times a second, `sides` every frame.
 * Openness 1 = nothing within earshot of an echo, 0 = walls all round.
 */
export class Surroundings {
  openness = 1
  left = Infinity
  right = Infinity
  private near: Wall[] = []
  private walls: readonly Wall[]
  constructor(walls: readonly Wall[]) { this.walls = walls }

  refresh(x: number, y: number, z: number) {
    const near = this.near
    near.length = 0
    for (const b of this.walls) { const r = NEAR + (b.w + b.d) / 2; if (b.h > y + 1 && Math.abs(b.x - x) < r && Math.abs(b.z - z) < r) near.push(b) }
    let sum = 0
    for (let i = 0; i < RAYS; i++) { const a = (i / RAYS) * Math.PI * 2; sum += Math.min(NEAR, this.cast(x, z, Math.sin(a), Math.cos(a))) / NEAR }
    this.openness = sum / RAYS
  }
  /** distance to the nearest wall either side of heading (fx, fz) */
  sides(x: number, z: number, fx: number, fz: number) {
    this.left = this.cast(x, z, fz, -fx); this.right = this.cast(x, z, -fz, fx)
  }
  private cast(x: number, z: number, dx: number, dz: number) {
    let d = Infinity
    for (let i = 0; i < this.near.length; i++) { const t = rayWall(this.near[i], x, z, dx, dz); if (t > 0 && t < d) d = t }
    return d
  }
  /** true if a building stands between two points near the ground */
  blocked(ax: number, az: number, bx: number, bz: number, y: number): boolean {
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz)
    if (l < 1) return false
    const ux = dx / l, uz = dz / l, mx = (ax + bx) / 2, mz = (az + bz) / 2
    for (let i = 0; i < this.walls.length; i++) {
      const b = this.walls[i]
      if (b.h < y + 2 || Math.hypot(b.x - mx, b.z - mz) > l / 2 + (b.w + b.d) / 2) continue
      if (rayWall(b, ax, az, ux, uz) < l) return true
    }
    return false
  }
}

/**
 * Impulse response, written into two channels. Echoes off parallel facades arrive as an even flutter over a dense
 * tail in a street; in the open only a few late, dull returns from trees and hills are left.
 */
export function impulseResponse(l: Float32Array, r: Float32Array, rate: number, kind: 'street' | 'open', rand: () => number) {
  const street = kind === 'street', decay = street ? 0.42 : 0.5, pre = street ? 0.012 : 0.045
  const ch = [l, r]
  for (let c = 0; c < 2; c++) {
    const o = ch[c]
    let lp = 0, lp2 = 0
    for (let i = 0; i < o.length; i++) {
      const t = i / rate - pre
      if (t < 0) { o[i] = 0; continue }
      // the tail loses treble as it is reflected again and again
      const fc = (street ? 6500 : 2600) * Math.exp(-t * (street ? 2.2 : 2.6)) + 350, k = 1 - Math.exp((-2 * Math.PI * fc) / rate)
      // density grows with time: sparse at first, noise later
      const dense = rand() < (street ? 0.02 + t * 6 : 0.004 + t * 1.2) ? (rand() * 2 - 1) * 1.6 : 0
      lp += k * (dense - lp); lp2 += k * (lp - lp2)
      o[i] = lp2 * Math.exp(-t / decay) * (street ? 1 : 0.8)
    }
    const echo = (at: number, g: number, width: number) => { const n = Math.round(at * rate), w = Math.round(width * rate); for (let i = 0; i < w && n + i < o.length; i++) o[n + i] += g * (rand() * 2 - 1) * Math.exp((-3 * i) / w) }
    if (street) for (let n = 1; n < 9; n++) echo(0.058 * n + (c ? 0.009 : 0) + rand() * 0.004, 0.55 * Math.pow(0.68, n), 0.004 + 0.002 * n)
    else for (let n = 0; n < 5; n++) echo(0.12 + 0.17 * n * (0.8 + 0.4 * rand()), 0.16 * Math.pow(0.7, n), 0.03)
    let e = 0
    for (const v of o) e += v * v
    const g = 1 / Math.sqrt(e || 1)
    const fade = Math.round(0.05 * rate)
    for (let i = 0; i < o.length; i++) o[i] *= g * Math.min(1, (o.length - i) / fade)
  }
}
