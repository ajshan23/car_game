/** Street furniture and the remaining solid things. Pure data. */
import { mulberry32 } from '@/core/rng'
import type { SignalAxis } from '@/core/signals'
import type { Obstacle, PropKind, PropPlacement } from '@/core/types'
import { CIRCUIT, CIRCUIT_STEP, GUARDRAILS, LAKE, RING_HW, ROADS, SEA_Z, STANDS, STAND_BASE, STAND_ROW_DEPTH, STAND_ROW_RISE, circuitAt, cityMask, roadAt, roadSDF, terrainHeight } from '../layout'
import { BUILDINGS, CLOCK_TOWER, YARDS, nearBuilding } from './buildings'
import { CROSSWALKS, PATHS, crosswalkDist, pathDist } from './streets'
import { TREES, TRUNK_R, nearStand } from './trees'

/**
 * Local +Z of a prop: lamp → towards the road it lights; trafficlight and sign → towards the drivers reading it
 * (a traffic light's mast reaches out to its local -X); bench → the way you face when sitting; mailbox → its door.
 */
export const PROPS: PropPlacement[] = []
/** Which signal each traffic light shows. */
export const SIGNAL_POSTS: { prop: number; node: number; axis: SignalAxis; x: number; z: number; yaw: number; /** mast length over the lanes */ reach: number }[] = []
const rnd = mulberry32(4711)
const range = (a: number, b: number) => a + (b - a) * rnd()
/** Clear distance each kind wants from other furniture. */
const ROOM: Record<PropKind, number> = { lamp: 1.4, trafficlight: 1.6, cone: 0.5, bin: 0.7, bench: 1.3, hydrant: 0.7, bollard: 0.45, sign: 0.9, barrel: 0.6, tyrestack: 0.5, cafe_table: 1.3, mailbox: 0.8 }
const put = (kind: PropKind, x: number, z: number, yaw: number) => { const p = { id: PROPS.length, kind, x, z, yaw }; PROPS.push(p); return p }
const free = (x: number, z: number, m: number) =>
  !PROPS.some((p) => Math.hypot(p.x - x, p.z - z) < m + ROOM[p.kind]) && !TREES.some((t) => Math.abs(t.x - x) < m + 0.5 && Math.abs(t.z - z) < m + 0.5) && !nearBuilding(x, z, m * 0.6) && !nearStand(x, z, 1)
const tryPut = (kind: PropKind, x: number, z: number, yaw: number) => (free(x, z, ROOM[kind]) ? put(kind, x, z, yaw) : null)

/* traffic lights first: everything else gives way to them */
for (const c of CROSSWALKS) {
  // drivers approach along -d; their right-hand kerb is where the post stands, just past the zebra
  const rx = c.dz, rz = -c.dx, in_ = c.hd + 0.7
  let off = c.hw, x = 0, z = 0
  do { off += 0.05; x = c.x - c.dx * in_ + rx * off; z = c.z - c.dz * in_ + rz * off } while (roadSDF(x, z) < 0.8 && off < 16)
  const yaw = Math.atan2(c.dx, c.dz), p = put('trafficlight', x, z, yaw)
  SIGNAL_POSTS.push({ prop: p.id, node: c.node, axis: c.axis, x, z, yaw, reach: off - 1.75 })
}
/* lamps both sides, opposite each other, 26 m apart in town and 34 m along the parkway */
export const LAMP_LINE = 0.75
for (const r of ROADS) {
  for (let s = 16; s < r.length - 12; ) {
    const p = roadAt(r, s), park = cityMask(p.x, p.z) < 0.5
    for (const sg of [1, -1]) {
      const line = park ? 5.1 : LAMP_LINE, o = r.hw + line, x = p.x + p.tz * sg * o, z = p.z - p.tx * sg * o
      if (park && sg === -1) continue
      if (Math.abs(roadSDF(x, z) - line) > 0.06 || (!park && crosswalkDist(x, z) < 0.5) || nearStand(x, z, 1)) continue
      tryPut('lamp', x, z, Math.atan2(-p.tz * sg, p.tx * sg))
    }
    s += park ? 34 : 26
  }
}
/* smaller furniture along every city kerb */
{
  const kinds: PropKind[] = ['bin', 'bench', 'hydrant', 'bin', 'mailbox', 'bench']
  for (const r of ROADS) for (const sg of [1, -1]) {
    let k = Math.floor(rnd() * 6)
    for (let s = 22; s < r.length - 18; s += range(15, 23)) {
      const p = roadAt(r, s); if (cityMask(p.x, p.z) < 0.95) continue
      const line = kinds[k] === 'hydrant' ? 0.7 : 1.15, o = r.hw + line, x = p.x + p.tz * sg * o, z = p.z - p.tx * sg * o
      if (Math.abs(roadSDF(x, z) - line) > 0.05 || crosswalkDist(x, z) < 1) continue
      // benches back onto the traffic, mailboxes open towards the pavement
      if (tryPut(kinds[k], x, z, Math.atan2(p.tz * sg, -p.tx * sg))) k = (k + 1) % kinds.length
    }
  }
}
/* signs on the right-hand kerb before each junction and as speed limits mid-block */
for (const c of CROSSWALKS) for (const far of [16, 46]) {
  const o = c.hw + 0.6, x = c.x + c.dx * far + c.dz * o, z = c.z + c.dz * far - c.dx * o
  if (Math.abs(roadSDF(x, z) - 0.6) < 0.05) tryPut('sign', x, z, Math.atan2(c.dx, c.dz))
}
/* bollards guard the corners of each junction, clear of the zebras */
for (const c of CROSSWALKS) for (const sg of [1, -1]) for (let i = 0; i < 4; i++) {
  const o = c.hw + 0.45, a = c.dist + c.hd + 1.4 + i * 1.5
  const x = c.x + c.dx * (a - c.dist) + c.dz * sg * o, z = c.z + c.dz * (a - c.dist) - c.dx * sg * o
  if (Math.abs(roadSDF(x, z) - 0.45) < 0.05) tryPut('bollard', x, z, 0)
}
/* squares: benches facing in, cafe tables by the active edge */
for (const y of YARDS) {
  const cx = (y.x0 + y.x1) / 2, cz = (y.z0 + y.z1) / 2, w = y.x1 - y.x0, d = y.z1 - y.z0
  const R = Math.min(w, d) * (y.kind === 'garden' ? 0.24 : 0.27)
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.39, x = cx + Math.cos(a) * R, z = cz + Math.sin(a) * R; if (roadSDF(x, z) > 6) tryPut('bench', x, z, Math.atan2(cx - x, cz - z)) }
  tryPut('bin', cx + R + 1, cz + R * 0.6, 0); tryPut('bin', cx - R - 1, cz - R * 0.6, 0)
}
const cafe = (x: number, z: number, n: number, dx: number, dz: number) => { for (let i = 0; i < n; i++) { const px = x + dx * i * 2.3, pz = z + dz * i * 2.3; if (roadSDF(px, pz) > 4.7) tryPut('cafe_table', px, pz, range(0, 6.28)) } }
for (const b of BUILDINGS) {
  if (b.part === 'kiosk') { cafe(b.x - 5.6, b.z - 1.2, 1, 1, 0); cafe(b.x + 5.6, b.z - 1.2, 1, 1, 0); cafe(b.x - 2.4, b.z - 4.2, 3, 1, 0); tryPut('bin', b.x + 4.4, b.z + 1, 0) }
  else if (b.part === 'hall') { cafe(b.x - b.w / 2 + 3, b.z + b.d / 2 + 2.2, Math.floor(b.w / 2.4) - 2, 1, 0) }
}
{ const sq = YARDS.find((y) => y.kind === 'square')!; for (const z of [sq.z0 + 9, sq.z1 - 9]) for (const row of [0, 2.4]) cafe(sq.x0 + 12, z + row * (z < (sq.z0 + sq.z1) / 2 ? 1 : -1), 6, 1, 0) }
for (const y of YARDS) if (y.kind === 'plaza') cafe(y.x0 + 9, y.z0 > 300 ? y.z0 + 3 : y.z1 - 5, 7, 1, 0)
for (let z = -51.2; z < 76; z += 27) { tryPut('bench', -206.6, z, Math.PI / 2); tryPut('bench', -208.4, z, -Math.PI / 2); cafe(-212.6, z + 13, 1, 0, 1); cafe(-202.4, z + 9, 1, 0, 1) }
/* promenade */
for (let x = -436; x < 494; x += 24) { tryPut('lamp', x + 3, 443.4, Math.PI); tryPut('bench', x + 13, 442.6, 0); if (x % 48 === 4) tryPut('bin', x + 16, 442.6, 0) }
for (let x = -430; x < 486; x += 2.2) if (Math.abs(x) > 384 && Math.abs(roadSDF(x, 400.3)) < 30) { const d = roadSDF(x, 404.5); if (d > 5 && d < 9) tryPut('bollard', x, 404.5, 0) }
/* park paths: benches and lamps beside them */
for (const p of PATHS) for (let i = 6; i < p.pts.length - 3; i += 9) {
  const [ax, az] = p.pts[i], [bx, bz] = p.pts[i + 1], l = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / l, nz = (bx - ax) / l
  const lake = Math.hypot((ax - LAKE.x) / LAKE.rx, (az - LAKE.z) / LAKE.rz)
  const sg = lake < 1.6 ? ((LAKE.x - ax) * nx + (LAKE.z - az) * nz > 0 ? -1 : 1) : rnd() < 0.5 ? 1 : -1
  const o = p.hw + 0.7, x = ax + nx * sg * o, z = az + nz * sg * o
  if (roadSDF(x, z) < 9 || pathDist(x, z) < 0.4) continue
  tryPut((i / 9) % 2 < 1 ? 'bench' : 'lamp', x, z, Math.atan2(-nx * sg, -nz * sg))
  if ((i / 9) % 4 < 1) tryPut('bin', x + ((bx - ax) / l) * 1.9, z + ((bz - az) / l) * 1.9, 0)
}
/* tyre walls against the rail on the outside of every tight park corner */
for (let i = 0; i < CIRCUIT.length; i++) {
  const p = CIRCUIT[i]
  if (p.z > -100 || Math.abs(p.k) < 1 / 62) continue
  const sg = p.k > 0 ? 1 : -1, o = RING_HW + 3.72, n = Math.round(CIRCUIT_STEP * (1 + Math.abs(p.k) * o) / 0.74)
  for (let j = 0; j < n; j++) {
    const q = circuitAt(p.s + (j / n) * CIRCUIT_STEP), x = q.x + q.tz * sg * o, z = q.z - q.tx * sg * o
    if (GUARDRAILS.some((g) => Math.hypot(g.x - x, g.z - z) < 3)) put('tyrestack', x, z, range(0, 6.28))
  }
}
/* service clutter in the alleys, cones by the stands' marshal posts */
for (const b of BUILDINGS) if (b.part === 'podium' && rnd() < 0.5) {
  const side = rnd() < 0.5 ? 1 : -1, x = b.x + side * (b.w / 2 + 0.7), z = b.z + range(-0.3, 0.3) * b.d
  if (roadSDF(x, z) > 12) { tryPut('barrel', x, z, 0); tryPut('barrel', x, z + 1.3, 0) }
}
for (const s of STANDS) for (const e of [-1, 1]) for (let i = 0; i < 3; i++) {
  const lx = e * (s.length / 2 + 2.4), lz = 1 - i * 1.6, c = Math.cos(s.yaw), n = Math.sin(s.yaw), x = s.x + lx * c + lz * n, z = s.z - lx * n + lz * c
  if (roadSDF(x, z) > 5.2 && !nearBuilding(x, z, 0.5) && !PROPS.some((p) => Math.hypot(p.x - x, p.z - z) < 1)) put('cone', x, z, 0)
}

/* ───────── fixed structures shared with the visuals ───────── */
export interface BusStop { x: number; z: number; yaw: number }
/** Shelter centre in the furniture strip; local +Z faces the road. */
export const BUS_STOPS: BusStop[] = []
for (const [id, s, sg] of [['st-240', 88, 1], ['st-240', 262, -1], ['st-240', 412, 1], ['st-90', 262, 1], ['st-90', 420, -1], ['st-90', 572, 1], ['av--50', 95, 1], ['av-100', 246, -1], ['st--60', 78, -1]] as const) {
  const r = ROADS.find((q) => q.id === id)!, p = roadAt(r, s), o = r.hw + 1.1, x = p.x + p.tz * sg * o, z = p.z - p.tx * sg * o
  BUS_STOPS.push({ x, z, yaw: Math.atan2(-p.tz * sg, p.tx * sg) })
}
{ // clear whatever stood where the shelters go, keeping ids dense and equal to the index
  const hit = (x: number, z: number) => BUS_STOPS.some((b) => { const c = Math.cos(b.yaw), n = Math.sin(b.yaw), dx = x - b.x, dz = z - b.z; return Math.abs(dx * c - dz * n) < 3.4 && Math.abs(dx * n + dz * c) < 1.6 })
  const keep = PROPS.filter((p) => p.kind === 'trafficlight' || !hit(p.x, p.z)); PROPS.length = 0
  for (const p of keep) { p.id = PROPS.length; PROPS.push(p) } // traffic lights come first, so SIGNAL_POSTS stays valid
  for (let i = TREES.length - 1; i >= 0; i--) if (hit(TREES[i].x, TREES[i].z)) TREES.splice(i, 1)
}
/** Truss gantry over the start line; posts stand in the furniture strip. */
export const GANTRY = (() => { const p = circuitAt(0); return { x: p.x, z: p.z, yaw: Math.atan2(p.tx, p.tz), half: RING_HW + 1.25, height: 7.2 } })()
export interface Screen { x: number; y: number; z: number; yaw: number; w: number; h: number; mount: 'mast' | 'wall' }
/** Big screens: local +Z is the side you watch. */
export const SCREENS: Screen[] = [
  { x: -158, y: 7.5, z: 413, yaw: Math.PI * 0.82, w: 12, h: 6.75, mount: 'mast' },
  { x: 246, y: 7.5, z: 413, yaw: -Math.PI * 0.8, w: 12, h: 6.75, mount: 'mast' },
]
{ const b = BUILDINGS.filter((q) => q.part === 'podium' && Math.abs(q.z + q.d / 2 - 376.9) < 0.1 && q.x < 100 && q.x > -40)[0]; if (b) SCREENS.push({ x: b.x, y: b.h * 0.5 + 2.4, z: b.z + b.d / 2 + 0.35, yaw: 0, w: Math.min(16, b.w - 6), h: Math.min(9, b.h - 5.5), mount: 'wall' }) }
export const FOUNTAINS = YARDS.filter((y) => y.kind !== 'garden').map((y) => ({ x: (y.x0 + y.x1) / 2 + (y.kind === 'square' ? 13 : 0), z: (y.z0 + y.z1) / 2, r: Math.min(5.2, Math.min(y.x1 - y.x0, y.z1 - y.z0) * 0.11) }))
/** Clipped hedges: tall ones behind the housing, low ones framing the squares. Four openings per yard, on the axes. */
export const HEDGES: { x0: number; x1: number; z0: number; z1: number; h: number }[] = []
for (const y of YARDS) {
  if (y.kind === 'square') continue
  const garden = y.kind === 'garden', m = garden ? 1.1 : 1.6, w = 0.35, gap = 5, a = y.x0 + m, b = y.x1 - m, c = y.z0 + m, d = y.z1 - m, gx = (a + b) / 2, gz = (c + d) / 2
  for (const [x0, x1, z0, z1] of [[a, gx - gap, c, c], [gx + gap, b, c, c], [a, gx - gap, d, d], [gx + gap, b, d, d], [a, a, c, gz - gap], [a, a, gz + gap, d], [b, b, c, gz - gap], [b, b, gz + gap, d]]) {
    const r = { x0: x0 - w, x1: x1 + w, z0: z0 - w, z1: z1 + w, h: garden ? 1 : 0.62 }
    const hit = (x: number, z: number, e: number) => x > r.x0 - e && x < r.x1 + e && z > r.z0 - e && z < r.z1 + e
    if (x1 - x0 + z1 - z0 > 2 && roadSDF(x0, z0) > 5.2 && roadSDF(x1, z1) > 5.2 && !BUILDINGS.some((q) => q.base === 0 && r.x1 > q.x - q.w / 2 && r.x0 < q.x + q.w / 2 && r.z1 > q.z - q.d / 2 && r.z0 < q.z + q.d / 2) && !PROPS.some((p) => hit(p.x, p.z, 0.4)) && !TREES.some((t) => hit(t.x, t.z, 0.2))) HEDGES.push(r)
  }
}
/** Sea wall parapet, one straight run; the pier's gate continues it. */
export const SEA_PARAPET = { z: SEA_Z - 0.75, h: 0.95, t: 0.5 }

/* ───────── static colliders ───────── */
/** Everything solid except the ground, guard rails, race barriers and PROPS. Includes buildings and tree trunks. */
export const OBSTACLES: Obstacle[] = []
const box = (x: number, z: number, hx: number, h: number, hz: number, yaw: number, material: Obstacle['material'], y0 = -1) => OBSTACLES.push({ shape: 'box', x, y: (h + y0) / 2, z, yaw, hx, hy: (h - y0) / 2, hz, material })
const post = (x: number, z: number, r: number, h: number, material: Obstacle['material']) => { const g = terrainHeight(x, z); OBSTACLES.push({ shape: 'cylinder', x, y: g + h / 2 - 0.25, z, yaw: 0, hx: r, hy: h / 2 + 0.25, hz: r, material }) }
for (const b of BUILDINGS) if (b.base === 0) box(b.x, b.z, b.w / 2, b.h, b.d / 2, b.yaw, b.style === 'glass' ? 'glass' : b.style === 'brick' ? 'stone' : 'concrete')
for (const t of TREES) post(t.x, t.z, TRUNK_R[t.kind] * t.scale, 5, 'wood')
box(CLOCK_TOWER.x, CLOCK_TOWER.z, CLOCK_TOWER.w / 2, CLOCK_TOWER.h, CLOCK_TOWER.w / 2, 0, 'stone')
for (const q of HEDGES) box((q.x0 + q.x1) / 2, (q.z0 + q.z1) / 2, (q.x1 - q.x0) / 2, 0.15 + q.h, (q.z1 - q.z0) / 2, 0, 'wood')
for (const f of FOUNTAINS) post(f.x, f.z, f.r + 0.3, 0.75, 'stone')
for (let x = -470; x < 500; x += 60) box(x, SEA_PARAPET.z, 30, SEA_PARAPET.h, SEA_PARAPET.t / 2, 0, 'stone')
for (const s of STANDS) {
  const g = terrainHeight(s.x, s.z), dep = s.rows * STAND_ROW_DEPTH, c = Math.cos(s.yaw), n = Math.sin(s.yaw)
  // three steps follow the rake closely enough for a car or a ray
  for (let k = 0; k < 3; k++) {
    const z0 = 0.8 - (dep * k) / 3, z1 = -dep - 1.4, lz = (z0 + z1) / 2
    box(s.x + lz * n, s.z + lz * c, s.length / 2 + 0.3, g + STAND_BASE + (s.rows * STAND_ROW_RISE * k) / 3 + 0.6, (z0 - z1) / 2, s.yaw, 'metal', g - 1)
  }
}
for (const sg of [1, -1]) box(GANTRY.x + Math.cos(GANTRY.yaw) * sg * GANTRY.half, GANTRY.z - Math.sin(GANTRY.yaw) * sg * GANTRY.half, 0.35, GANTRY.height, 0.35, GANTRY.yaw, 'metal')
for (const s of SCREENS) if (s.mount === 'mast') for (const e of [-1, 1]) post(s.x + Math.cos(s.yaw) * e * s.w * 0.36, s.z - Math.sin(s.yaw) * e * s.w * 0.36, 0.28, 11, 'metal')
for (const b of BUS_STOPS) box(b.x, b.z, 2.3, 2.7, 0.6, b.yaw, 'glass')
// fence round the map; the sea wall closes the south
for (let t = -470; t < 500; t += 60) { box(-497, t, 0.15, terrainHeight(-497, t) + 6, 30, 0, 'metal', -8); if (t < 470) box(497.5, t, 0.15, terrainHeight(497, t) + 8, 30, 0, 'metal', -8); box(t, -497, 30, terrainHeight(t, -497) + 9, 0.15, 0, 'metal', -8) }
