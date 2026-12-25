/**
 * Directed lanes and junction connectors derived from ROAD_EDGES + INTERSECTIONS. Pure data.
 * Right-hand driving, two lanes each way at 1.75 m (index 0, inner) and 5.25 m (index 1, outer) from the centreline.
 */
import { INTERSECTIONS, ROAD_EDGES } from '@/world/layout'
import type { SignalAxis } from '@/core/signals'
import { Path, newSample } from '../path'

export const LANE_OFFSET = [1.75, 5.25] as const
export type Arm = 'n' | 's' | 'e' | 'w'
/** Stop line, measured from the crossing road's edge: the same mark the world paints (STOP_AT in world/plan/streets.ts). */
export const STOP_LINE = 8.6

export interface Seg { kind: 'lane' | 'turn'; path: Path; /** m/s per path sample */ vmax: Float32Array; len: number }
export interface Lane extends Seg {
  kind: 'lane'; id: number; edge: number; dir: 1 | -1; idx: 0 | 1
  from: number; to: number; fromArm: Arm; toArm: Arm
  axis: SignalAxis
  sibling: Lane; next: Connector[]; road: string; parkway: boolean
}
export interface Conflict { with: Connector; /** my arc-length range where bodies would touch */ s0: number; s1: number; /** theirs */ o0: number; o1: number; shared: boolean }
export interface Connector extends Seg {
  kind: 'turn'; id: number; node: number; from: Lane; to: Lane; turn: 'L' | 'S' | 'R'
  conflicts: Conflict[]
  /** a left turner may enter on green and hold here for a gap in oncoming traffic; 0 = no such place */
  waitS: number
}

export const LANES: Lane[] = []
export const CONNECTORS: Connector[] = []
/** connectors by junction */
export const BY_NODE: Connector[][] = INTERSECTIONS.map(() => [])

const CITY_V = 13.4, PARK_V = 19.5
const armOf = (tx: number, tz: number): Arm => (Math.abs(tz) > Math.abs(tx) ? (tz < 0 ? 'n' : 's') : tx > 0 ? 'e' : 'w')
export const axisOf = (a: Arm): SignalAxis => (a === 'n' || a === 's' ? 'ns' : 'ew')

/** Outward arm letter of each edge end, and the half width of the road crossing there. */
export const edgeArm = ROAD_EDGES.map((e) => { const p = e.points[0], q = e.points[e.points.length - 1]; return [armOf(p.tx, p.tz), armOf(-q.tx, -q.tz)] as [Arm, Arm] })
export const crossHalfWidth = (node: number, arm: Arm): number => {
  let hw = 0
  ROAD_EDGES.forEach((e, i) => { for (const k of [0, 1] as const) if ((k ? e.b : e.a) === node && axisOf(edgeArm[i][k]) !== axisOf(arm)) hw = Math.max(hw, e.hw) })
  return hw || 7
}

/** Speed the driver would hold on a dry day, limited by comfortable cornering. */
function speedProfile(path: Path, limit: number, endLimit = limit): Float32Array {
  const v = new Float32Array(path.n)
  for (let i = 0; i < path.n; i++) {
    let k = 0
    for (let j = Math.max(0, i - 2); j <= Math.min(path.n - 1, i + 2); j++) k += Math.abs(path.k[j]) / 5
    const toEnd = (path.n - 1 - i) * path.step
    v[i] = Math.min(limit, Math.sqrt(2.5 / Math.max(k, 1e-4)), toEnd < 90 ? endLimit : limit)
  }
  // brake for the slow bits in advance
  for (let i = path.n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * 1.6 * path.step))
  return v
}

const tmp = newSample()
ROAD_EDGES.forEach((e, ei) => {
  const cutA = crossHalfWidth(e.a, edgeArm[ei][0]) + STOP_LINE, cutB = crossHalfWidth(e.b, edgeArm[ei][1]) + STOP_LINE
  const parkway = e.length > 600
  for (const dir of [1, -1] as const) {
    const pair: Lane[] = []
    for (const idx of [0, 1] as const) {
      const off = LANE_OFFSET[idx]
      const src = new Path(e.points, 1)
      const pts: { x: number; z: number }[] = []
      for (let s = cutA; s <= e.length - cutB + 1e-6; s += 1) { src.at(s, tmp); pts.push({ x: tmp.x - tmp.tz * dir * off, z: tmp.z + tmp.tx * dir * off }) }
      if (dir < 0) pts.reverse()
      const path = new Path(pts)
      const arms = edgeArm[ei], a = dir > 0
      const lane: Lane = {
        kind: 'lane', id: LANES.length, edge: ei, dir, idx, path, len: path.len, vmax: speedProfile(path, parkway ? PARK_V : CITY_V, CITY_V),
        from: a ? e.a : e.b, to: a ? e.b : e.a, fromArm: arms[a ? 0 : 1], toArm: arms[a ? 1 : 0], axis: axisOf(arms[a ? 1 : 0]),
        sibling: null!, next: [], road: e.road, parkway,
      }
      pair.push(lane); LANES.push(lane)
    }
    pair[0].sibling = pair[1]; pair[1].sibling = pair[0]
  }
})

const bezier = (l: Lane, m: Lane): Path => {
  const p = l.path.at(l.len, newSample()), q = m.path.at(0, newSample())
  const cross = p.tx * q.tz - p.tz * q.tx
  let c1x: number, c1z: number, c2x: number, c2z: number
  if (Math.abs(cross) > 0.2) {
    const u = ((q.x - p.x) * q.tz - (q.z - p.z) * q.tx) / cross, w = ((q.x - p.x) * p.tz - (q.z - p.z) * p.tx) / cross
    c1x = p.x + p.tx * u * 0.56; c1z = p.z + p.tz * u * 0.56; c2x = q.x + q.tx * w * 0.56; c2z = q.z + q.tz * w * 0.56
  } else {
    const d = Math.hypot(q.x - p.x, q.z - p.z) * 0.4
    c1x = p.x + p.tx * d; c1z = p.z + p.tz * d; c2x = q.x - q.tx * d; c2z = q.z - q.tz * d
  }
  return new Path(Array.from({ length: 49 }, (_, i) => {
    const t = i / 48, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
    return { x: a * p.x + b * c1x + c * c2x + d * q.x, z: a * p.z + b * c1z + c * c2z + d * q.z }
  }), 0.5)
}

const TURN: Record<Arm, Record<Arm, 'L' | 'S' | 'R' | null>> = {
  // [arrival arm][exit arm]; arriving on the south arm means driving north
  s: { n: 'S', e: 'R', w: 'L', s: null }, n: { s: 'S', w: 'R', e: 'L', n: null },
  e: { w: 'S', n: 'R', s: 'L', e: null }, w: { e: 'S', s: 'R', n: 'L', w: null },
}
for (const node of INTERSECTIONS) {
  const into = LANES.filter((l) => l.to === node.id), out = LANES.filter((l) => l.from === node.id)
  const armCount = new Set(out.map((l) => l.fromArm)).size
  for (const l of into) for (const m of out) {
    const turn = TURN[l.toArm][m.fromArm]
    if (!turn) continue
    // Two arms: just a bend, keep your lane. Otherwise left from the inner lane, right from the outer one.
    if (armCount > 2 ? (turn === 'L' ? l.idx !== 0 || m.idx !== 0 : turn === 'R' ? l.idx !== 1 || m.idx !== 1 : l.idx !== m.idx) : l.idx !== m.idx) continue
    const path = bezier(l, m)
    const c: Connector = { kind: 'turn', id: CONNECTORS.length, node: node.id, from: l, to: m, turn: armCount > 2 ? turn : 'S', path, len: path.len, vmax: speedProfile(path, CITY_V), conflicts: [], waitS: 0 }
    CONNECTORS.push(c); BY_NODE[node.id].push(c); l.next.push(c)
  }
}

const TOUCH = 2.7
for (const list of BY_NODE) for (const a of list) {
  for (const b of list) {
    if (a === b) continue
    let s0 = Infinity, s1 = -1, o0 = Infinity, o1 = -1
    for (let i = 0; i < a.path.n; i++) for (let j = 0; j < b.path.n; j++) {
      if ((a.path.x[i] - b.path.x[j]) ** 2 + (a.path.z[i] - b.path.z[j]) ** 2 > TOUCH * TOUCH) continue
      const s = i * a.path.step, o = j * b.path.step
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); o0 = Math.min(o0, o); o1 = Math.max(o1, o)
    }
    if (s1 >= 0) a.conflicts.push({ with: b, s0, s1, o0, o1, shared: a.from === b.from })
  }
  if (a.turn === 'L') {
    const opposing = a.conflicts.filter((c) => !c.shared && c.with.from.axis === a.from.axis)
    if (opposing.length) a.waitS = Math.max(0, Math.min(...opposing.map((c) => c.s0)) - 1.5)
  }
}
