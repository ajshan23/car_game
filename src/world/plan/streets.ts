/** Park paths, and distances to crossings. Pure data shared by road paint, kerbs, props and pedestrians. */
import { CROSSWALKS, LAKE, roadSDF } from '../layout'

export { ARM_DIR, CROSSWALKS, STOP_AT, ZEBRA_AT, ZEBRA_HALF, type Arm, type Crosswalk } from '../layout'
/** Distance from (x, z) to the nearest zebra, measured as a box; used for dropped kerbs and to keep furniture clear. */
export function crosswalkDist(x: number, z: number): number {
  let best = 1e9
  for (const c of CROSSWALKS) {
    const rx = x - c.x, rz = z - c.z
    const along = Math.abs(rx * c.dx + rz * c.dz) - c.hd, across = Math.abs(-rx * c.dz + rz * c.dx) - c.hw - 5
    const d = Math.max(along, across)
    if (d < best) best = d
  }
  return best
}

/* ───────── park paths ───────── */
export interface Path { pts: [number, number][]; hw: number; closed: boolean }
export const PATHS: Path[] = []
const catmull = (c: [number, number][], closed: boolean, step = 3): [number, number][] => {
  const n = c.length, out: [number, number][] = []
  const at = (i: number) => (closed ? c[(i + n) % n] : c[Math.max(0, Math.min(n - 1, i))])
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, d, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)], m = Math.max(2, Math.round(Math.hypot(d[0] - b[0], d[1] - b[1]) / step))
    for (let k = 0; k < m; k++) {
      const t = k / m, f = (p: number, q: number, r: number, s: number) => 0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t * t + (3 * q - p - 3 * r + s) * t * t * t)
      out.push([f(a[0], b[0], d[0], e[0]), f(a[1], b[1], d[1], e[1])])
    }
  }
  if (!closed) out.push(c[n - 1])
  return out
}
const path = (c: [number, number][], hw = 1.6, closed = false) => PATHS.push({ pts: catmull(c, closed), hw, closed })
// round the lake
path(Array.from({ length: 28 }, (_, i) => { const a = (i / 28) * Math.PI * 2, k = 1.3 + 0.05 * Math.sin(a * 3 + 1); return [LAKE.x + Math.cos(a) * LAKE.rx * k, LAKE.z + Math.sin(a) * LAKE.rz * k] }), 1.9, true)
// from the city's north edge down to the lake, and links through the woods
path([[20, -76], [16, -92], [28, -108], [34, -122]], 2.2)
path([[-60, -72], [-78, -100], [-92, -130], [-86, -160], [-88, -186]])
path([[-86, -200], [-130, -205], [-180, -180], [-236, -176], [-290, -200], [-340, -196]])
path([[-236, -176], [-250, -130], [-232, -84]])
path([[160, -150], [186, -120], [196, -90], [190, -76]])
path([[140, -228], [160, -250], [166, -300], [178, -345]])
path([[-92, -130], [-160, -128], [-250, -130], [-330, -110], [-362, -80]])
path([[330, -150], [336, -190], [372, -244]])
path([[330, -150], [360, -110], [380, -76]])
path([[-20, -246], [-30, -290], [-10, -340], [40, -362], [84, -350]])

const PC = 24
const pathGrid = new Map<number, [number, number, number, number, number][]>()
for (const p of PATHS) for (let i = 0; i + 1 < p.pts.length + (p.closed ? 1 : 0); i++) {
  const a = p.pts[i], b = p.pts[(i + 1) % p.pts.length]
  for (let gx = Math.floor((Math.min(a[0], b[0]) - 14) / PC); gx <= Math.floor((Math.max(a[0], b[0]) + 14) / PC); gx++)
    for (let gz = Math.floor((Math.min(a[1], b[1]) - 14) / PC); gz <= Math.floor((Math.max(a[1], b[1]) + 14) / PC); gz++) {
      const k = gx * 1000 + gz; let l = pathGrid.get(k); if (!l) pathGrid.set(k, (l = [])); l.push([a[0], a[1], b[0], b[1], p.hw])
    }
}
/** Distance to the edge of the nearest path, negative on it; saturates at 14 m. Zero cost far from paths. */
export function pathDist(x: number, z: number): number {
  const l = pathGrid.get(Math.floor(x / PC) * 1000 + Math.floor(z / PC))
  let d = 14
  if (l) for (const [ax, az, bx, bz, hw] of l) {
    const vx = bx - ax, vz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz + 1e-9)))
    d = Math.min(d, Math.hypot(x - ax - vx * t, z - az - vz * t) - hw)
  }
  return d
}
/** Paths stop short of the parkway's guard rails. */
export const onPath = (x: number, z: number) => pathDist(x, z) < 0 && roadSDF(x, z) > 5
