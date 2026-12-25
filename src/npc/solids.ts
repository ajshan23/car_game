import type { Obstacle } from '@/core/types'

const CELL = 16
/** Coarse grid over static obstacles: "may I stand here" and "push me out", for people on foot. */
export class SolidGrid {
  private readonly cells = new Map<number, Obstacle[]>()
  /** things that have been knocked over and no longer stand there */
  readonly gone = new Set<Obstacle>()
  constructor(list: readonly Obstacle[]) {
    for (const o of list) {
      if (o.y - o.hy > 2.2) continue // overhead only
      const r = o.shape === 'cylinder' ? o.hx : Math.hypot(o.hx, o.hz)
      for (let i = Math.floor((o.x - r - 2) / CELL); i <= Math.floor((o.x + r + 2) / CELL); i++)
        for (let j = Math.floor((o.z - r - 2) / CELL); j <= Math.floor((o.z + r + 2) / CELL); j++) {
          const k = i * 4096 + j, c = this.cells.get(k)
          if (c) c.push(o); else this.cells.set(k, [o])
        }
    }
  }
  near(x: number, z: number): readonly Obstacle[] { return this.cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) ?? NONE }
  free(x: number, z: number, r: number): boolean {
    for (const o of this.near(x, z)) if (penetration(o, x, z, r) && !this.gone.has(o)) return false
    return true
  }
  /** Moves `p` out of whatever it overlaps. Returns true when it touched something. */
  resolve(p: { x: number; z: number }, r: number): boolean {
    let touched = false
    for (const o of this.near(p.x, p.z)) if (penetration(o, p.x, p.z, r) && !this.gone.has(o)) { p.x += push.x; p.z += push.z; touched = true }
    return touched
  }
}
const NONE: Obstacle[] = []
const push = { x: 0, z: 0 }
function penetration(o: Obstacle, x: number, z: number, r: number): boolean {
  const dx = x - o.x, dz = z - o.z
  if (o.shape === 'cylinder') {
    const d = Math.hypot(dx, dz), over = o.hx + r - d
    if (over <= 0) return false
    const l = d || 1; push.x = (dx / l) * over; push.z = (dz / l) * over
    return true
  }
  const c = Math.cos(o.yaw), s = Math.sin(o.yaw)
  const lx = dx * c - dz * s, lz = dx * s + dz * c
  const ox = o.hx + r - Math.abs(lx), oz = o.hz + r - Math.abs(lz)
  if (ox <= 0 || oz <= 0) return false
  const px = ox < oz ? Math.sign(lx) * ox : 0, pz = ox < oz ? 0 : Math.sign(lz) * oz
  push.x = px * c + pz * s; push.z = -px * s + pz * c
  return true
}
