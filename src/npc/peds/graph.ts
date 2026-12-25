/**
 * Where people may walk: pavements that follow the kerb, corners, zebra crossings, park paths and the promenade.
 * Built once from the layout; pure data.
 */
import { CIRCUIT, INTERSECTIONS, MAP_HALF, ROAD_EDGES, cityMask, projectToCircuit, roadSDF } from '@/world/layout'
import { CROSSWALKS, PATHS } from '@/world/placements'
import type { SignalAxis } from '@/core/signals'
import { Path } from '../path'
import { crossHalfWidth, edgeArm, type Arm } from '../traffic/lanes'

/** Middle of the clear strip: furniture stands within 1.8 m of the kerb, buildings start at 4.5 m. */
export const WALK_LINE = 3.15
const ZEBRA_AT = 5.8
export interface WalkNode { id: number; x: number; z: number; links: number[] }
export interface WalkLink {
  id: number; kind: 'side' | 'corner' | 'cross' | 'path'; a: number; b: number; path: Path; len: number
  /** usable half width around the centreline */
  half: number
  /** crossings only */
  node: number; axis: SignalAxis
  /** near the racing circuit: closed to pedestrians while a race is on */
  onTrack: boolean
  /** which side of the path the buildings are on, +1 right of a→b; 0 when open on both sides */
  wall: 1 | -1 | 0
}
export const WALK_NODES: WalkNode[] = []
export const WALK_LINKS: WalkLink[] = []

const addNode = (x: number, z: number, merge = 0): number => {
  if (merge > 0) for (const n of WALK_NODES) if (Math.hypot(n.x - x, n.z - z) < merge) return n.id
  WALK_NODES.push({ id: WALK_NODES.length, x, z, links: [] })
  return WALK_NODES.length - 1
}
const addLink = (kind: WalkLink['kind'], a: number, b: number, pts: { x: number; z: number }[], extra: Partial<WalkLink> = {}) => {
  const path = new Path(pts, 0.75)
  if (path.len < 1) return
  let onTrack = false
  for (let i = 0; i < path.n; i += 4) { const q = projectToCircuit(path.x[i], path.z[i]); if (Math.hypot(CIRCUIT[q.index].x - path.x[i], CIRCUIT[q.index].z - path.z[i]) < 15.5) onTrack = true }
  const link: WalkLink = { id: WALK_LINKS.length, kind, a, b, path, len: path.len, half: 1, node: -1, axis: 'ns', onTrack, wall: 0, ...extra }
  WALK_LINKS.push(link); WALK_NODES[a].links.push(link.id); if (a !== b) WALK_NODES[b].links.push(link.id)
}
/** Slide a point to a given distance from the kerb. */
const relax = (x: number, z: number, want: number) => {
  for (let i = 0; i < 14; i++) {
    const d = roadSDF(x, z), gx = (roadSDF(x + 0.1, z) - roadSDF(x - 0.1, z)) / 0.2, gz = (roadSDF(x, z + 0.1) - roadSDF(x, z - 0.1)) / 0.2, l = gx * gx + gz * gz
    if (l < 1e-4) break
    x -= ((d - want) * gx) / Math.max(l, 0.3); z -= ((d - want) * gz) / Math.max(l, 0.3)
  }
  return { x, z }
}

const DIR: Record<Arm, [number, number]> = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }
/** kerb node per junction, arm and side (side: +1 = right-hand side looking out along the arm) */
const kerb = new Map<string, number>()
const key = (n: number, a: Arm, s: number) => `${n}${a}${s}`

for (const it of INTERSECTIONS) {
  const around: { arm: Arm; side: 1 | -1; ang: number; id: number }[] = []
  ROAD_EDGES.forEach((e, i) => { for (const end of [0, 1] as const) {
    if ((end ? e.b : e.a) !== it.id) continue
    const arm = edgeArm[i][end], [dx, dz] = DIR[arm], d = crossHalfWidth(it.id, arm) + ZEBRA_AT
    for (const side of [1, -1] as const) {
      const o = (e.hw + WALK_LINE) * side, p = relax(it.x + dx * d - dz * o, it.z + dz * d + dx * o, WALK_LINE)
      const id = addNode(p.x, p.z)
      kerb.set(key(it.id, arm, side), id); around.push({ arm, side, id, ang: Math.atan2(p.z - it.z, p.x - it.x) })
    }
  } })
  around.sort((p, q) => p.ang - q.ang)
  around.forEach((p, i) => {
    const q = around[(i + 1) % around.length], a = WALK_NODES[p.id], b = WALK_NODES[q.id]
    if (p.arm === q.arm) {
      const c = CROSSWALKS.find((w) => w.node === it.id && w.arm === p.arm)
      if (c) addLink('cross', p.id, q.id, [a, b], { node: it.id, axis: c.axis, half: 1.1 })
      return
    }
    let sweep = q.ang - p.ang; if (sweep < 0) sweep += Math.PI * 2
    const ra = Math.hypot(a.x - it.x, a.z - it.z), rb = Math.hypot(b.x - it.x, b.z - it.z)
    const pts = Array.from({ length: 13 }, (_, k) => { const t = k / 12, g = p.ang + sweep * t, r = ra + (rb - ra) * t; return k === 0 ? a : k === 12 ? b : relax(it.x + Math.cos(g) * r, it.z + Math.sin(g) * r, WALK_LINE) })
    addLink('corner', p.id, q.id, pts, { wall: -1 })
  })
}
ROAD_EDGES.forEach((e, i) => {
  const [armA, armB] = edgeArm[i], cutA = crossHalfWidth(e.a, armA) + ZEBRA_AT, cutB = crossHalfWidth(e.b, armB) + ZEBRA_AT
  for (const side of [1, -1] as const) {
    let run: { x: number; z: number }[] = [], open = true
    const flush = (end: number | null) => {
      if (run.length > 6) {
        const a = open ? kerb.get(key(e.a, armA, side))! : addNode(run[0].x, run[0].z), last = run[run.length - 1], b = end ?? addNode(last.x, last.z)
        addLink('side', a, b, [WALK_NODES[a], ...run, WALK_NODES[b]], { wall: side })
      }
      run = []; open = false
    }
    for (const [k, p] of e.points.entries()) {
      const s = (k / (e.points.length - 1)) * e.length
      if (s < cutA + 1.5 || s > e.length - cutB - 1.5) continue
      const o = (e.hw + WALK_LINE) * side, x = p.x - p.tz * o, z = p.z + p.tx * o
      if (cityMask(x, z) < 0.97 || Math.abs(roadSDF(x, z) - WALK_LINE) > 1.6) { flush(null); continue }
      run.push(relax(x, z, WALK_LINE))
    }
    // the far end's sides are named looking back along the arm, so they swap
    flush(kerb.get(key(e.b, armB, -side as 1 | -1))!)
  }
})
/* park paths and promenade: split where they pass each other so walkers can wander off */
for (const p of PATHS) {
  const pts = p.pts.filter(([x, z]) => roadSDF(x, z) > 6).map(([x, z]) => ({ x, z }))
  if (pts.length < 4) continue
  const CHOP = 16
  for (let i = 0; i + 1 < pts.length; i += CHOP) {
    const part = pts.slice(i, Math.min(pts.length, i + CHOP + 1))
    if (part.length < 2) continue
    addLink('path', addNode(part[0].x, part[0].z, 5), addNode(part[part.length - 1].x, part[part.length - 1].z, 5), part, { half: Math.max(0.5, p.hw - 0.5) })
  }
  if (p.closed) { const a = pts[0], b = pts[pts.length - 1]; const na = addNode(a.x, a.z, 5), nb = addNode(b.x, b.z, 5); if (na !== nb) addLink('path', nb, na, [b, a], { half: Math.max(0.5, p.hw - 0.5) }) }
}
for (let x = -430; x < MAP_HALF - 14; x += 40) addLink('path', addNode(x, 436.2, 2), addNode(Math.min(x + 40, MAP_HALF - 14), 436.2, 2), [{ x, z: 436.2 }, { x: Math.min(x + 40, MAP_HALF - 14), z: 436.2 }], { half: 0.9 })
