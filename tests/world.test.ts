import { describe, expect, it } from 'vitest'
import { SIDEWALK_W, STANDS, STAND_ROW_DEPTH, cityMask, roadSDF, surfaceHeight } from '@/world/layout'
import { BUILDINGS, OBSTACLES, PROPS, SIGNAL_POSTS, TREES } from '@/world/placements'
import { buildGround } from '@/world/ground/mesh'

const inStand = (x: number, z: number) => STANDS.some((s) => { const c = Math.cos(s.yaw), n = Math.sin(s.yaw), dx = x - s.x, dz = z - s.z, lx = dx * c - dz * n, lz = dx * n + dz * c; return Math.abs(lx) < s.length / 2 && lz < 1 && lz > -s.rows * STAND_ROW_DEPTH - 1.4 })
/** smallest road distance along an obstacle's outline */
const clearance = (o: (typeof OBSTACLES)[number]) => {
  const c = Math.cos(o.yaw), s = Math.sin(o.yaw), n = Math.max(2, Math.ceil(Math.max(o.hx, o.hz))); let w = 99
  for (let i = -n; i <= n; i++) for (const [lx, lz] of [[(i / n) * o.hx, o.hz], [(i / n) * o.hx, -o.hz], [o.hx, (i / n) * o.hz], [-o.hx, (i / n) * o.hz]]) w = Math.min(w, roadSDF(o.x + lx * c + lz * s, o.z - lx * s + lz * c))
  return w
}
describe('placements', () => {
  it('keeps every solid thing off the road and out of the run-off', () => {
    for (const o of OBSTACLES) expect(clearance(o), `${o.material} at ${o.x.toFixed(1)}, ${o.z.toFixed(1)}`).toBeGreaterThan(cityMask(o.x, o.z) < 0.5 ? 4.6 : 0.3)
  })
  it('leaves the walking strip between furniture and building line clear', () => {
    for (const p of PROPS) { const d = roadSDF(p.x, p.z); expect(d).toBeGreaterThan(0.35); if (cityMask(p.x, p.z) > 0.5) expect(d < 1.6 || d > SIDEWALK_W - 0.01, `${p.kind} ${d.toFixed(2)}`).toBe(true) }
    for (const b of BUILDINGS) if (b.base === 0) for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) expect(roadSDF(b.x + (sx * b.w) / 2, b.z + (sz * b.d) / 2)).toBeGreaterThan(SIDEWALK_W)
  })
  it('puts nothing inside stands or buildings', () => {
    for (const p of [...PROPS, ...TREES]) { expect(inStand(p.x, p.z)).toBe(false); expect(BUILDINGS.some((b) => Math.abs(p.x - b.x) < b.w / 2 && Math.abs(p.z - b.z) < b.d / 2)).toBe(false) }
  })
  it('numbers props by index and ties each signal to its post', () => {
    PROPS.forEach((p, i) => expect(p.id).toBe(i))
    for (const s of SIGNAL_POSTS) expect(PROPS[s.prop]).toMatchObject({ kind: 'trafficlight', x: s.x, z: s.z })
  })
})
describe('ground mesh', () => {
  const g = buildGround()
  it('faces up and follows the drivable surface', () => {
    let worst = 0
    for (const c of g.chunks) if (!c.key.startsWith('far')) for (let i = 0; i < c.index.length; i += 3) {
      const [a, b, d] = [c.index[i] * 3, c.index[i + 1] * 3, c.index[i + 2] * 3], P = c.pos
      expect((P[b + 2] - P[a + 2]) * (P[d] - P[a]) - (P[b] - P[a]) * (P[d + 2] - P[a + 2])).toBeGreaterThan(-1e-6)
      const x = (P[a] + P[b] + P[d]) / 3, z = (P[a + 2] + P[b + 2] + P[d + 2]) / 3, r = roadSDF(x, z)
      // kerbs are drawn vertical and dropped at crossings, so compare beyond their reach
      if (r < -0.05 || r > 1.8) worst = Math.max(worst, Math.abs(surfaceHeight(x, z) - (P[a + 1] + P[b + 1] + P[d + 1]) / 3))
    }
    expect(worst).toBeLessThan(0.11)
  })
})
