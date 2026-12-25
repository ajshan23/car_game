/**
 * Everything that follows the road, as plain arrays: ribbons swept along it, and one watertight sheet of country made of closed
 * loops around the ring. Neighbouring loops share their points, also where the count halves, so there is nothing to see through.
 *
 * Each vertex carries `road`: metres along its own piece, metres beside the road, running lamp number, share of open sky. The
 * first and third start again near zero in every piece, because nine kilometres in a 32-bit float are too coarse for 15 cm of paint.
 */
import { lerp } from '@/core/rng'
import { HIGHWAY_LENGTH, PAVED, highwayAt, highwayGrade, highwayHeight, highwayPoint, highwayY, wrapH } from './layout'
import { CHUNKS, LAND_LAT, SIDE_VERGE, lampPhase, skyAt, woods, type SideRoad } from './plan'

export interface Piece { pos: Float32Array; nrm: Float32Array; road: Float32Array; index: Uint16Array | Uint32Array; uv?: Float32Array; /** one extra figure per vertex */ extra?: Float32Array }

/* ───────── cross-sections of the road, shared by all that is built on it ───────── */
export interface Rows { n: number; ds: number; x: Float64Array; z: Float64Array; tx: Float64Array; tz: Float64Array; y: Float64Array; g: Float64Array }
export function makeRows(perChunk: number): Rows {
  const n = CHUNKS * perChunk, ds = HIGHWAY_LENGTH / n, f = () => new Float64Array(n), r: Rows = { n, ds, x: f(), z: f(), tx: f(), tz: f(), y: f(), g: f() }, p = highwayPoint()
  for (let i = 0; i < n; i++) { highwayAt(i * ds, p); r.x[i] = p.x; r.z[i] = p.z; r.tx[i] = p.tx; r.tz[i] = p.tz; r.y[i] = highwayY(i * ds); r.g[i] = highwayGrade(i * ds) }
  return r
}

/* ───────── ribbons ───────── */
/** Points across the road from left to right: lat, height above it, normal (right, up), distance round the profile. */
export interface Profile { p: [lat: number, h: number, nl: number, nh: number, run: number][]; /** point i is joined to i + 1 */ joined: boolean[] }
/** Sharp edges between the given points. The outside is on the left of the direction of travel along them. */
export function folded(pts: [number, number][]): Profile {
  const p: Profile['p'] = [], joined: boolean[] = []; let run = 0
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i], pts[i + 1]], dl = b[0] - a[0], dh = b[1] - a[1], l = Math.hypot(dl, dh)
    p.push([a[0], a[1], -dh / l, dl / l, run], [b[0], b[1], -dh / l, dl / l, run + l]); joined.push(true, false); run += l
  }
  return { p, joined }
}
/** One rounded surface through the points. */
export function rounded(pts: [number, number][]): Profile {
  let run = 0
  const p = pts.map((c, i): Profile['p'][number] => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], dl = b[0] - a[0], dh = b[1] - a[1], l = Math.hypot(dl, dh); if (i) run += Math.hypot(c[0] - a[0], c[1] - a[1]); return [c[0], c[1], -dh / l, dl / l, run] })
  return { p, joined: p.map((_, i) => i + 1 < p.length) }
}
/** Rows i0..i1 of a profile pulled along the road; the row numbers may run past the end of the ring. */
export function sweep(r: Rows, i0: number, i1: number, f: Profile): Piece {
  const m = f.p.length, k = i1 - i0 + 1, pos = new Float32Array(m * k * 3), nrm = new Float32Array(m * k * 3), road = new Float32Array(m * k * 4), uv = new Float32Array(m * k * 2), idx: number[] = []
  const base = Math.floor(lampPhase(i0 * r.ds))
  for (let i = i0, v = 0; i <= i1; i++) {
    const q = i % r.n, tx = r.tx[q], tz = r.tz[q], s = (i - i0) * r.ds, lamp = lampPhase(i * r.ds) - base
    for (let j = 0; j < m; j++, v++) {
      const [lat, h, nl, nh, run] = f.p[j], g = nh * r.g[q], l = 1 / Math.hypot(nl, nh, g)
      pos[v * 3] = r.x[q] - tz * lat; pos[v * 3 + 1] = r.y[q] + h; pos[v * 3 + 2] = r.z[q] + tx * lat
      nrm[v * 3] = (-tz * nl - tx * g) * l; nrm[v * 3 + 1] = nh * l; nrm[v * 3 + 2] = (tx * nl - tz * g) * l
      road[v * 4] = s; road[v * 4 + 1] = lat; road[v * 4 + 2] = lamp; road[v * 4 + 3] = skyAt(wrapH(i * r.ds), lat)
      uv[v * 2] = s; uv[v * 2 + 1] = run
      if (i < i1 && f.joined[j]) idx.push(v, v + 1, v + m + 1, v, v + m + 1, v + m)
    }
  }
  return { pos, nrm, road, uv, index: pack(idx, m * k) }
}
const pack = (idx: number[], verts: number) => (verts < 65536 ? new Uint16Array(idx) : new Uint32Array(idx))
/** The paved ribbon. `extra` counts pieces along the whole ring, for things that must differ from place to place. */
export function roadPiece(r: Rows, i0: number, i1: number): Piece {
  const p = sweep(r, i0, i1, { p: [[-PAVED, 0, 0, 1, 0], [0, 0, 0, 1, 0], [PAVED, 0, 0, 1, 0]], joined: [true, true, false] }), extra = new Float32Array(p.pos.length / 3)
  for (let v = 0; v < extra.length; v++) extra[v] = ((i0 + Math.floor(v / 3)) * CHUNKS) / r.n
  delete p.uv
  return { ...p, extra }
}

/* ───────── country ───────── */
/** Distances from the centreline, metres. The count along the road halves at 31 and again at 88. */
const FINE = [[PAVED, 17.6, 18.7, 19.8, 20.9, 22, 24], [31, 40, 52, 68], [88, 112, 140, 172, 208, 248, 292, 344, LAND_LAT]]
const PLAIN = [[PAVED, 17.6, 19.2, 20.6, 22, 24], [36, 58], [86, 122, 168, 224, 304, LAND_LAT]]
/** The sheet ends this far from the middle, on mountains high enough to hide its edge from everywhere on the road. */
export const LAND_R = 3800
interface Loop { n: number; lat: number; x: Float64Array; y: Float64Array; z: Float64Array; nrm: Float32Array; wood: Float32Array }
/** One side of the ring: 1 outside, to the right of the player, -1 inside. */
export interface Country { side: 1 | -1; loops: Loop[]; /** loops up to and including this one run beside the road */ beside: number; rows: Rows; height(s: number, lat: number): number }

const makeLoop = (n: number, lat: number): Loop => ({ n, lat, x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n), nrm: new Float32Array(n * 3), wood: new Float32Array(n) })
export function makeCountry(rows: Rows, side: 1 | -1, plain: boolean): Country {
  const loops: Loop[] = []
  ;(plain ? PLAIN : FINE).forEach((lats, level) => {
    for (const d of lats) {
      const n = rows.n >> level, l = makeLoop(n, side * d)
      for (let i = 0; i < n; i++) {
        const q = i << level, lat = side * d
        l.x[i] = rows.x[q] - rows.tz[q] * lat; l.z[i] = rows.z[q] + rows.tx[q] * lat
        // the verge is level with the road, and must meet its edge exactly
        l.y[i] = d <= 17.6 ? rows.y[q] : highwayHeight(l.x[i], l.z[i])
      }
      loops.push(l)
    }
  })
  const beside = loops.length - 1, edge = loops[beside], steps = side > 0 ? (plain ? 11 : 20) : plain ? 7 : 12
  for (let j = 1; j <= steps; j++) {
    const l = makeLoop(edge.n, side * LAND_LAT), t = (j / steps) ** 1.12
    for (let i = 0; i < l.n; i++) {
      const k = side > 0 ? 1 + (LAND_R / Math.hypot(edge.x[i], edge.z[i]) - 1) * t : 1 - t
      l.x[i] = edge.x[i] * k; l.z[i] = edge.z[i] * k; l.y[i] = highwayHeight(l.x[i], l.z[i])
    }
    loops.push(l)
  }
  for (const l of loops) if (Math.abs(l.lat) > 24) for (let i = 0; i < l.n; i++) l.wood[i] = woods(l.x[i], l.z[i])
  shade(loops, side, rows)
  return {
    side, loops, beside, rows,
    height(s, lat) {
      const d = Math.min(Math.abs(lat), LAND_LAT); let j = 0
      while (j < beside - 1 && Math.abs(loops[j + 1].lat) < d) j++
      const at = (l: Loop) => { const f = (wrapH(s) / HIGHWAY_LENGTH) * l.n, i = Math.min(l.n - 1, Math.floor(f)); return lerp(l.y[i], l.y[(i + 1) % l.n], f - i) }
      const a = loops[j], b = loops[j + 1], u = Math.max(0, (d - Math.abs(a.lat)) / (Math.abs(b.lat) - Math.abs(a.lat)))
      return lerp(at(a), at(b), u)
    },
  }
}
/** Calls `tri` for every triangle between loop a and the next one out, b, for the points k0..k1 of b. Corners are (loop 0|1, number). */
function between(a: Loop, b: Loop, side: 1 | -1, k0: number, k1: number, tri: (la: 0 | 1, ia: number, lb: 0 | 1, ib: number, lc: 0 | 1, ic: number) => void) {
  const face = side > 0 ? tri : (la: 0 | 1, ia: number, lb: 0 | 1, ib: number, lc: 0 | 1, ic: number) => tri(la, ia, lc, ic, lb, ib)
  for (let k = k0; k < k1; k++) {
    if (a.n === b.n) { face(0, k, 1, k, 1, k + 1); face(0, k, 1, k + 1, 0, k + 1) }
    else { face(0, 2 * k, 1, k, 0, 2 * k + 1); face(0, 2 * k + 1, 1, k, 1, k + 1); face(0, 2 * k + 1, 1, k + 1, 0, 2 * k + 2) }
  }
}
/** Smooth normals over the whole sheet, before it is cut up, so no seam shows between pieces. */
function shade(loops: Loop[], side: 1 | -1, rows: Rows) {
  for (let j = 0; j + 1 < loops.length; j++) {
    const pair = [loops[j], loops[j + 1]]
    between(pair[0], pair[1], side, 0, pair[1].n, (la, ia, lb, ib, lc, ic) => {
      const A = pair[la], B = pair[lb], C = pair[lc], a = ia % A.n, b = ib % B.n, c = ic % C.n
      const ux = B.x[b] - A.x[a], uy = B.y[b] - A.y[a], uz = B.z[b] - A.z[a], vx = C.x[c] - A.x[a], vy = C.y[c] - A.y[a], vz = C.z[c] - A.z[a]
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      for (const [L, i] of [[A, a], [B, b], [C, c]] as const) { L.nrm[i * 3] += nx; L.nrm[i * 3 + 1] += ny; L.nrm[i * 3 + 2] += nz }
    })
  }
  for (const l of loops) for (let i = 0; i < l.n; i++) {
    const o = i * 3, q = (i * rows.n) / l.n
    // the flat strip beside the paving is lit exactly like it
    if (Math.abs(l.lat) <= 17.6) { l.nrm[o] = -rows.tx[q] * rows.g[q]; l.nrm[o + 1] = 1; l.nrm[o + 2] = -rows.tz[q] * rows.g[q] }
    const m = Math.hypot(l.nrm[o], l.nrm[o + 1], l.nrm[o + 2]) || 1
    l.nrm[o] /= m; l.nrm[o + 1] = (l.nrm[o + 1] || 1) / m; l.nrm[o + 2] /= m
  }
}
/** Loops a..b between two of `sectors` equal cuts round the ring. `extra` is how wooded the ground is. */
export function countryPiece(c: Country, a: number, b: number, sector: number, sectors: number): Piece {
  const first: number[] = [], span = (l: Loop) => l.n / sectors; let count = 0
  for (let j = a; j <= b; j++) { first.push(count); count += span(c.loops[j]) + 1 }
  const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), road = new Float32Array(count * 4), extra = new Float32Array(count), idx: number[] = []
  const s0 = (sector * HIGHWAY_LENGTH) / sectors, base = Math.floor(lampPhase(s0))
  for (let j = a, v = 0; j <= b; j++) {
    const l = c.loops[j], m = span(l), far = j > c.beside
    for (let k = 0; k <= m; k++, v++) {
      const i = (sector * m + k) % l.n, s = (k * HIGHWAY_LENGTH) / l.n
      pos[v * 3] = l.x[i]; pos[v * 3 + 1] = l.y[i]; pos[v * 3 + 2] = l.z[i]
      nrm[v * 3] = l.nrm[i * 3]; nrm[v * 3 + 1] = l.nrm[i * 3 + 1]; nrm[v * 3 + 2] = l.nrm[i * 3 + 2]
      road[v * 4] = s; road[v * 4 + 1] = l.lat; road[v * 4 + 2] = lampPhase(s0 + s) - base; road[v * 4 + 3] = far ? 1 : skyAt(wrapH(s0 + s), l.lat)
      extra[v] = l.wood[i]
    }
    if (j < b) between(l, c.loops[j + 1], c.side, 0, span(c.loops[j + 1]), (la, ia, lb, ib, lc, ic) => idx.push(first[j - a + la] + ia, first[j - a + lb] + ib, first[j - a + lc] + ic))
  }
  return { pos, nrm, road, extra, index: pack(idx, count) }
}

/* ───────── side roads ───────── */
/** Tells the shaders that a surface belongs to a side road: its own offset from the axis is added to this. */
export const SIDE_LAT = 100
/** Paving over the whole length of a side road, deck included. */
export function sidePaving(r: SideRoad, number: number): Piece {
  const n = r.rows.length, w = r.o.hw, pos = new Float32Array(n * 6), nrm = new Float32Array(n * 6), road = new Float32Array(n * 8), extra = new Float32Array(n * 2), idx: number[] = []
  r.rows.forEach((q, i) => {
    const a = r.rows[Math.max(0, i - 1)], b = r.rows[Math.min(n - 1, i + 1)], g = (b.y - a.y) / (b.q - a.q), l = 1 / Math.hypot(1, g)
    for (const [k, e] of [[0, -w], [1, w]] as const) {
      const v = i * 2 + k
      pos.set([q.x - r.dz * e, q.y, q.z + r.dx * e], v * 3); nrm.set([-r.dx * g * l, l, -r.dz * g * l], v * 3); road.set([q.q - r.rows[0].q, SIDE_LAT + e, 0, 1], v * 4); extra[v] = CHUNKS + 10 * number + q.q / 60
    }
    if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2 + 1, i * 2 - 2, i * 2 + 1, i * 2)
  })
  return { pos, nrm, road, extra, index: pack(idx, n * 2) }
}
/** Shoulders and slopes of the banks at both ends of a bridge. */
export function sideBanks(r: SideRoad): Piece {
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [], w = r.o.hw, e = w + SIDE_VERGE, on = r.rows.filter((q) => Math.abs(q.q) >= r.q0 - 1e-6)
  let prev = -1
  on.forEach((q, i) => {
    const b = pos.length / 3
    // foot, edge (once for the slope and once for the shoulder), paving; then the same mirrored
    for (const [f, y, nl, nh] of [[-q.l, q.ly, -0.51, 0.86], [-e, q.y - 0.07, -0.51, 0.86], [-e, q.y - 0.07, 0, 1], [-w, q.y - 0.01, 0, 1], [w, q.y - 0.01, 0, 1], [e, q.y - 0.07, 0, 1], [e, q.y - 0.07, 0.51, 0.86], [q.r, q.ry, 0.51, 0.86]]) {
      pos.push(q.x - r.dz * f, y, q.z + r.dx * f); nrm.push(-r.dz * nl, nh, r.dx * nl)
    }
    if (prev >= 0 && on[i - 1].q * q.q > 0) for (const k of [0, 2, 4, 6]) idx.push(prev + k, prev + k + 1, b + k + 1, prev + k, b + k + 1, b + k)
    prev = b
  })
  const n = pos.length / 3, road = new Float32Array(n * 4)
  // neither ditch nor field to the shader, and halfway between two lamps
  for (let v = 0; v < n; v++) road.set([0, 30, 0.5, 1], v * 4)
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), road, extra: new Float32Array(n), index: pack(idx, n) }
}
/** Several pieces with the same attributes as one, for a single draw call. */
export function join(all: Piece[]): Piece {
  const verts = all.reduce((a, p) => a + p.pos.length / 3, 0), cat = (f: (p: Piece) => Float32Array) => { const o = new Float32Array(all.reduce((a, p) => a + f(p).length, 0)); let i = 0; for (const p of all) { o.set(f(p), i); i += f(p).length } return o }
  const idx: number[] = []; let base = 0
  for (const p of all) { for (const i of p.index) idx.push(base + i); base += p.pos.length / 3 }
  return { pos: cat((p) => p.pos), nrm: cat((p) => p.nrm), road: cat((p) => p.road), index: pack(idx, verts), ...(all[0].extra && { extra: cat((p) => p.extra!) }), ...(all[0].uv && { uv: cat((p) => p.uv!) }) }
}
