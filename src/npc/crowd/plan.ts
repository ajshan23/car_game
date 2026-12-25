/** Who stands and sits where. Pure data: one row of 12 floats per spectator, grouped in small chunks for culling and LOD. */
import { clamp, mulberry32 } from '@/core/rng'
import type { GameMode } from '@/core/types'
import { CIRCUIT, GUARDRAILS, RACE_BARRIERS, STANDS, projectToCircuit, roadSDF, seatPosition, seatsPerRow, surfaceHeight, type Stand } from '@/world/layout'
import { OBSTACLES } from '@/world/placements'
import { COLORS } from '../people/palette'
import { SolidGrid } from '../solids'

export const FLAG_SEATED = 1, FLAG_FLAG = 2, FLAG_PHONE = 4, FLAG_UMBRELLA = 8, FLAG_PONCHO = 16, FLAG_HOOD = 32
/** under a roof: rain is somebody else's problem */
export const FLAG_DRY = 64
/** x y z yaw | scale seed flags variant | skin hair top bottom */
export const STRIDE = 12
export interface Chunk { start: number; count: number; x: number; y: number; z: number; r: number }
/** A place with an audible crowd. */
export interface Site { x: number; z: number; r: number; size: number }
/** One step of the portable terraces behind the race barriers, whose advertising boards are two metres tall. */
export interface Riser { x: number; y: number; z: number; yaw: number; length: number; height: number }
const DECK = 0.95, STEP = 0.3, ROW = 0.72
export interface CrowdPlan { risers: Riser[]; count: number; data: Float32Array; variant: Uint8Array; chunks: Chunk[]; sites: Site[] }

/** `share` thins the audience out evenly, for machines that cannot draw all of it. */
export function planCrowd(mode: GameMode, seed = 5, share = 1): CrowdPlan {
  const rnd = mulberry32(seed), thin = mulberry32(seed + 77)
  const pick = <T,>(a: readonly T[]) => a[(rnd() * a.length) | 0]
  const rows: number[] = [], variant: number[] = [], chunks: Chunk[] = [], sites: Site[] = [], risers: Riser[] = []
  let count = 0
  const person = (x: number, y: number, z: number, yaw: number, seated: boolean, team: number, cover: 'open' | 'edge' | 'roof' = 'open') => {
    if (share < 1 && thin() > share) return
    const v = (rnd() * 6) | 0, fan = rnd() < 0.27, r = rnd(), wet = rnd()
    let flags = seated ? FLAG_SEATED : 0
    if (r < 0.045) flags |= FLAG_FLAG; else if (r < 0.2) flags |= FLAG_PHONE
    flags |= cover === 'roof' ? FLAG_DRY : wet < 0.2 && cover === 'open' ? FLAG_UMBRELLA : wet < 0.66 ? FLAG_PONCHO : FLAG_HOOD
    rows.push(x, y, z, yaw, 0.94 + rnd() * 0.1, rnd(), flags, v, pick(COLORS.skin), pick(COLORS.hair), fan ? COLORS.team[team] : pick(COLORS.top), pick(COLORS.bottom))
    variant.push(v); count++
  }
  const chunk = (fill: () => void) => {
    const start = count
    fill()
    if (count === start) return
    let x = 0, y = 0, z = 0, r = 0
    for (let i = start; i < count; i++) { x += rows[i * STRIDE]; y += rows[i * STRIDE + 1]; z += rows[i * STRIDE + 2] }
    const n = count - start; x /= n; y /= n; z /= n
    for (let i = start; i < count; i++) r = Math.max(r, Math.hypot(rows[i * STRIDE] - x, rows[i * STRIDE + 1] - y, rows[i * STRIDE + 2] - z))
    chunks.push({ start, count: n, x, y: y + 0.9, z, r: r + 1.4 })
  }

  const fillStand = (st: Stand) => {
    const cols = seatsPerRow(st), full = mode === 'race' ? 0.83 : 0.05, before = count
    const CW = 8, CH = 4
    for (let r0 = 0; r0 < st.rows; r0 += CH) for (let c0 = 0; c0 < cols; c0 += CW) chunk(() => {
      // friends sit together: density and club colours vary by patch, and in free roam only a few patches are used
      const patch = mode === 'race' ? clamp(full + (rnd() - 0.5) * 0.3, 0, 0.97) : rnd() < 0.12 ? 0.35 : 0.006
      const team = rnd() < 0.6 ? st.id % 6 : (rnd() * 6) | 0
      for (let r = r0; r < Math.min(st.rows, r0 + CH); r++) for (let c = c0; c < Math.min(cols, c0 + CW); c++) {
        if (rnd() > patch) continue
        const [x, y, z] = seatPosition(st, r, c)
        person(x + (rnd() - 0.5) * 0.08, y, z, st.yaw + (rnd() - 0.5) * 0.16, true, team, st.rows < 12 ? 'open' : r < 3 ? 'edge' : 'roof')
      }
    })
    const lz = -st.rows * 0.42
    sites.push({ x: st.x + Math.sin(st.yaw) * lz, z: st.z + Math.cos(st.yaw) * lz, r: st.length / 2, size: (count - before) / 1500 })
  }
  STANDS.forEach(fillStand)

  const solids = new SolidGrid(OBSTACLES)
  const standing = (x: number, z: number, yaw: number, team: number, up = 0) => {
    if (!solids.free(x, z, 0.45)) return
    person(x, surfaceHeight(x, z) + up, z, yaw + (rnd() - 0.5) * 0.35, false, team)
  }
  /** Rows of people leaning on a barrier that runs along (tx, tz), on the side away from the track. */
  const behind = (x: number, z: number, tx: number, tz: number, nx: number, nz: number, length: number, gap: number, depth: number, density: number, team: number, raised = false) => {
    const yaw = Math.atan2(-nx, -nz)
    if (raised) for (let r = 0; r < depth; r++) { const o = gap + (r + 0.12) * ROW, px = x + nx * o, pz = z + nz * o; risers.push({ x: px, y: surfaceHeight(px, pz), z: pz, yaw, length, height: DECK + r * STEP }) }
    for (let r = 0; r < depth; r++) for (let a = -length / 2 + 0.3; a < length / 2; a += 0.62) {
      if (rnd() > density * (1 - r * 0.22)) continue
      const o = gap + r * ROW + rnd() * (raised ? 0.12 : 0.25), t = a + (rnd() - 0.5) * 0.3
      standing(x + tx * t + nx * o, z + tz * t + nz * o, yaw, team, raised ? DECK + r * STEP : 0)
    }
  }
  const away = (x: number, z: number) => { const q = projectToCircuit(x, z), p = CIRCUIT[q.index], s = Math.sign(q.lateral) || 1; return { nx: p.nx * s, nz: p.nz * s, k: p.k, s: q.s } }
  if (mode === 'race') {
    const groups = new Map<string, typeof RACE_BARRIERS>()
    for (const b of RACE_BARRIERS) { const k = `${Math.floor(b.x / 10)},${Math.floor(b.z / 10)}`, g = groups.get(k); if (g) g.push(b); else groups.set(k, [b]) }
    let i = 0
    for (const g of groups.values()) {
      const team = (rnd() * 6) | 0
      chunk(() => { for (const b of g) { const n = away(b.x, b.z); behind(b.x, b.z, Math.sin(b.yaw), Math.cos(b.yaw), n.nx, n.nz, b.length, 0.8, 4, 0.85, team, true) } })
      if (i++ % 3 === 0) sites.push({ x: g[0].x, z: g[0].z, r: 12, size: 0.12 })
    }
  }
  // Clusters along the parkway rails, thick at the corners where the action is.
  const used = new Set<number>()
  for (let i = 0; i < GUARDRAILS.length; i++) {
    if (used.has(i)) continue
    const g = GUARDRAILS[i], n = away(g.x, g.z)
    const want = (Math.abs(n.k) > 1 / 90 ? 0.17 : 0.05) * (mode === 'race' ? 1 : 0.12)
    if (rnd() > want) continue
    const density = mode === 'race' ? 0.25 + rnd() * 0.4 : 0.12
    chunk(() => {
      const team = (rnd() * 6) | 0
      for (let j = i; j < Math.min(i + 7, GUARDRAILS.length); j++) {
        const b = GUARDRAILS[j]
        // rails alternate between the two sides of the road
        if (used.has(j) || Math.hypot(b.x - g.x, b.z - g.z) > 13 || STANDS.some((s) => Math.hypot(s.x - b.x, s.z - b.z) < s.length / 2 + 12)) continue
        used.add(j)
        const m = away(b.x, b.z)
        if (roadSDF(b.x + m.nx * 3, b.z + m.nz * 3) < 5) continue
        behind(b.x, b.z, Math.sin(b.yaw), Math.cos(b.yaw), m.nx, m.nz, b.length, 0.8, 3, density, team)
      }
    })
    if (rnd() < 0.35) sites.push({ x: g.x, z: g.z, r: 10, size: 0.1 })
  }
  return { risers, count, data: new Float32Array(rows), variant: new Uint8Array(variant), chunks, sites }
}
