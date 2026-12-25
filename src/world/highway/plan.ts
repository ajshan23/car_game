/**
 * What stands along the highway and where, derived from ./layout. Pure data and maths: no three.js, so tests run it headless and
 * the drawing in ./index.ts stays free of decisions.
 */
import { lerp, mulberry32, smoothstep } from '@/core/rng'
import {
  GANTRIES, HIGHWAY_LENGTH, LAMP_COUNT, LAMP_STEP, OVERPASSES, RAIL, countryHeight, deltaH, highwayAt, highwayHeight, highwayHere, highwayPos, highwayY,
  hillNoise, lampS, onHighway, wrapH, type Gantry, type Overpass,
} from './layout'

/** The ring is cut into this many equal pieces. A whole number of dashes fits each, so paint never breaks at a joint. */
export const CHUNKS = 40, CHUNK_L = HIGHWAY_LENGTH / CHUNKS
/** One dash and one gap of the lane lines, and the painted part. */
export const DASH = CHUNK_L / 13, DASH_ON = 6
/** Lane lines lie halfway between the lane centres. */
export const LINES = [5.2, 8.8] as const
/** Crash barrier posts, metres apart: a whole number to the piece, so that the beam is always lapped at one of them. */
export const POST_STEP = CHUNK_L / 58

export interface Land { /** height of the drawn ground, which is a little coarser than highwayHeight; |lat| ≤ LAND_LAT */ (s: number, lat: number): number }
/** Beyond this distance from the road the ground is meshed around the middle of the map instead of along the road. */
export const LAND_LAT = 400

/* ───────── overpasses ───────── */
/** Deck thickness, girders included. */
export const DECK_H = 1.25
/** Half length of a deck measured square to the highway: just beyond the ditch. */
export const DECK_LAT = 25
export const deckTop = (o: Overpass) => highwayY(o.s) + o.clear + DECK_H
/** Metres along the road from the middle of the deck, which a skewed bridge moves sideways with lat. */
export const deckAlong = (o: Overpass, s: number, lat: number) => deltaH(wrapH(o.s + lat * Math.tan(o.skew)), s)
/** Half of the deck's extent along the road, parapets included. */
export const deckHalf = (o: Overpass) => (o.hw + 0.5) / Math.cos(o.skew)
/** Share of the sky that is left: 1 in the open, less below a deck. */
export function skyAt(s: number, lat: number): number {
  let k = 1
  if (Math.abs(lat) < DECK_LAT + 3) for (const o of OVERPASSES) { const h = deckHalf(o), d = Math.abs(deckAlong(o, s, lat)); if (d < h + 9) k *= 1 - 0.78 * smoothstep(h + 9, h - 3, d) }
  return k
}
/** A lamp whose post would stand in a deck is hung underneath it instead. */
export const lampDeck = (i: number): Overpass | null => OVERPASSES.find((o) => Math.abs(deckAlong(o, lampS(i), 0)) < deckHalf(o) + 0.8) ?? null

/** Where a sign bridge is put up: its foot shares the median with the lamps, so it steps aside for them. */
export function gantryS(g: Gantry): number {
  for (let i = 0; i < LAMP_COUNT; i++) { const d = deltaH(lampS(i), g.s); if (Math.abs(d) < 1.6) return wrapH(lampS(i) + (d < 0 ? -1.6 : 1.6)) }
  return g.s
}

/* ───────── side roads ───────── */
export interface SideRow { /** metres from the middle of the deck, positive to the right of the highway */ q: number; x: number; z: number; y: number; /** foot of the bank on both sides: distance from the axis and height */ l: number; ly: number; r: number; ry: number }
export interface SideRoad { o: Overpass; x: number; z: number; /** unit vector along the road, to the right of the highway */ dx: number; dz: number; top: number; /** half length of the deck */ q0: number; rows: SideRow[] }
/** Grass shoulder beside the paving of a side road. */
export const SIDE_VERGE = 1.3
const RAMP = 0.06, here = highwayHere(), xz = { x: 0, z: 0 }
/**
 * The road over a bridge and what carries it: level on the deck, down a ramp until it meets the country, then a hand's breadth
 * above it. The ground is read from the drawn mesh, or the paving would dip in and out of its facets.
 */
export function sideRoad(o: Overpass, land: Land): SideRoad {
  const p = highwayAt(o.s), c = Math.cos(o.skew), n = Math.sin(o.skew), dx = -p.tz * c + p.tx * n, dz = p.tx * c + p.tz * n, top = deckTop(o), q0 = DECK_LAT / c
  const ground = (q: number, w: number) => { const x = p.x + dx * q - dz * w, z = p.z + dz * q + dx * w; onHighway(x, z, here); return land(here.s, Math.max(-LAND_LAT, Math.min(LAND_LAT, here.lat))) }
  const rows: SideRow[] = [], edge = o.hw + SIDE_VERGE
  const row = (q: number) => {
    const t = Math.max(0, Math.abs(q) - q0), ramp = top - RAMP * (t - 14 * (1 - Math.exp(-t / 14)))
    const g = Math.max(ground(q, 0), ground(q, edge), ground(q, -edge)) + 0.45
    const y = lerp(top, (ramp + g + Math.hypot(ramp - g, 1.2)) / 2, smoothstep(0, 12, t))
    const foot = (sg: number) => { let w = edge; for (let k = 0; k < 4; k++) w = edge + 0.7 + 1.7 * Math.max(0, y - ground(q, sg * w)); return w }
    const l = foot(-1), r = foot(1)
    rows.push({ q, x: p.x + dx * q, z: p.z + dz * q, y, l, ly: Math.min(y - 0.3, ground(q, -l) - 0.5), r, ry: Math.min(y - 0.3, ground(q, r) - 0.5) })
  }
  const far = (LAND_LAT - 12) * c, m = Math.ceil((far - q0) / 9)
  for (let i = m; i >= 0; i--) row(-(q0 + ((far - q0) * i) / m))
  row(0)
  for (let i = 0; i <= m; i++) row(q0 + ((far - q0) * i) / m)
  return { o, x: p.x, z: p.z, dx, dz, top, q0, rows }
}
/** Distance from the axis of the nearest side road; huge when there is none around. */
export function sideRoadDist(roads: readonly SideRoad[], x: number, z: number): number {
  let d = 1e9
  for (const r of roads) { const ex = x - r.x, ez = z - r.z, q = ex * r.dx + ez * r.dz; if (Math.abs(q) < LAND_LAT + 25) d = Math.min(d, Math.abs(-ex * r.dz + ez * r.dx)) }
  return d
}

/* ───────── signs ───────── */
export type Board = 'speed' | 'chevron' | 'deer' | 'bend' | 'rest' | 'km' | 'place'
/** `dir` 1 faces the player's direction of travel, -1 oncoming traffic. `lat` is signed. `n` picks the label. */
export interface SignSpot { s: number; lat: number; dir: 1 | -1; board: Board; n: number }
/** Every half kilometre has its own label. */
export const KM_LABELS = Math.floor(HIGHWAY_LENGTH / 500)
/** Chevrons stand where the road bends tighter than this, 1/m. */
const TIGHT = 1 / 850
export function signSpots(): SignSpot[] {
  const out: SignSpot[] = [], add = (s: number, lat: number, dir: 1 | -1, board: Board, n = 0) => {
    const at = wrapH(s)
    // nothing small in front of a sign bridge's foot or a pier
    if (GANTRIES.some((g) => g.dir === dir && Math.abs(deltaH(g.s, at)) < 8) || OVERPASSES.some((o) => Math.abs(deckAlong(o, at, lat)) < o.hw + 5)) return
    out.push({ s: at, lat, dir, board, n })
  }
  for (let k = 1; k <= KM_LABELS; k++) { add(k * 500, RAIL + 1.1, 1, 'km', k); add(k * 500 + 0.4, -RAIL - 1.1, -1, 'km', k) }
  for (const [s, dir] of [[260, 1], [3350, 1], [6620, 1], [1900, -1], [5100, -1], [8500, -1]] as const) add(s, dir * (RAIL + 1.5), dir, 'speed')
  for (const [s, dir] of [[1420, 1], [4980, 1], [7700, -1]] as const) add(s, dir * (RAIL + 1.5), dir, 'deer')
  for (const [s, dir, n] of [[690, 1, 0], [2720, 1, 1], [5750, 1, 2], [8420, 1, 3], [3050, -1, 1], [6900, -1, 0]] as const) add(s, dir * (RAIL + 3.1), dir, 'place', n)
  add(3560, RAIL + 1.5, 1, 'rest'); add(7420, RAIL + 1.5, 1, 'rest')
  let inside = false
  for (let s = 0; s < HIGHWAY_LENGTH; s += 45) {
    const k = highwayAt(s).k
    if (Math.abs(k) < TIGHT) { inside = false; continue }
    // on the outside of the bend, pointing the way it goes
    const lat = k > 0 ? -RAIL - 1.3 : RAIL + 1.3
    if (!inside) add(s - 190, RAIL + 1.5, 1, 'bend')
    inside = true
    add(s, lat, 1, 'chevron', k > 0 ? 1 : 0)
  }
  return out
}

/* ───────── fields and woods ───────── */
/** Fields are laid out like bricks on a turned grid. The shader paints them from the same numbers, see FIELD_GLSL. */
export const FIELD = { c: 0.94, n: 0.342, w: 230, d: 150, shift: 70 }
/** Metres to the nearest field boundary. */
export function fieldEdge(x: number, z: number): number {
  const u = FIELD.c * x - FIELD.n * z, col = Math.floor(u / FIELD.w), v = FIELD.n * x + FIELD.c * z + FIELD.shift * (((col % 2) + 2) % 2)
  const a = u / FIELD.w - col, b = v / FIELD.d - Math.floor(v / FIELD.d)
  return Math.min(Math.min(a, 1 - a) * FIELD.w, Math.min(b, 1 - b) * FIELD.d)
}
/** 0..1: how wooded a place is. The middle of the ring and the feet of the mountains are mostly forest. */
export function woods(x: number, z: number): number {
  const r = Math.hypot(x, z), g = hillNoise(x / 310 + 21, z / 310 - 8) * 0.72 + hillNoise(x / 95 - 3, z / 95 + 14) * 0.28
  return smoothstep(0.52, 0.62, g + 0.2 * (1 - smoothstep(300, 950, r)) + 0.24 * smoothstep(1950, 2500, r))
}

export type WoodKind = 'plane' | 'birch' | 'pine'
export interface Planting { x: number; y: number; z: number; kind: WoodKind; scale: number; yaw: number; variant: number }
/** Trees stay this far from the crash barrier. */
export const TREE_CLEAR = 7
/**
 * `count` trees: a belt that comes and goes along the road, hedgerows on the field boundaries, and the edges of the woods.
 * Those near the road matter most, so a small budget thins the distance first.
 */
export function plantings(count: number, land: Land, roads: readonly SideRoad[], busy: readonly { x: number; z: number; r: number }[]): Planting[] {
  const out: Planting[] = [], r = mulberry32(4711), CELL = 8, cells = new Map<number, Planting[]>()
  const crowded = (x: number, z: number, m: number) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const t of cells.get((i + a) * 10000 + j + b) ?? []) if (Math.hypot(t.x - x, t.z - z) < m) return true; return false }
  for (let tries = 0; tries < count * 16 && out.length < count; tries++) {
    const near = out.length < count * 0.66, s = r() * HIGHWAY_LENGTH, side = r() < 0.56 ? 1 : -1
    const d = near ? RAIL + TREE_CLEAR + 118 * r() ** 2.4 : 120 + 620 * r() ** 1.5
    highwayPos(s, side * d, xz); const { x, z } = xz
    const w = woods(x, z), hedge = smoothstep(7, 2.5, fieldEdge(x, z)) * (hillNoise(x / 130 + 50, z / 130) > 0.42 ? 1 : 0)
    const belt = near ? smoothstep(0.5, 0.68, hillNoise(s / 85, side * 7 + 3)) * smoothstep(80, 38, d) : 0
    if (r() > Math.max(w * 0.9, hedge * 0.85, belt * 0.75, 0.012)) continue
    const conifer = smoothstep(0.42, 0.66, hillNoise(x / 170 - 9, z / 170 + 4)), kind: WoodKind = r() < conifer * 0.9 ? 'pine' : r() < 0.38 ? 'birch' : 'plane'
    // shrubs are small trees set so deep that only the crown shows
    const shrub = near && d < 64 && r() < 0.32 && kind !== 'pine', scale = (0.72 + r() * 0.62) * (shrub ? 0.34 : 1)
    if (crowded(x, z, shrub ? 2.6 : 4.4) || sideRoadDist(roads, x, z) < 25 || busy.some((b) => Math.hypot(b.x - x, b.z - z) < b.r)) continue
    const y = d <= LAND_LAT ? land(s, side * d) - 0.15 - (shrub ? 1.7 * scale * 2.4 : 0) : highwayHeight(x, z) - 1.2
    const t: Planting = { x, y, z, kind, scale, yaw: r() * 6.283, variant: r() < 0.5 ? 0 : 1 }
    out.push(t)
    const k = Math.floor(x / CELL) * 10000 + Math.floor(z / CELL); let l = cells.get(k); if (!l) cells.set(k, (l = [])); l.push(t)
  }
  return out
}

/* ───────── landmarks ───────── */
export interface Spot { x: number; y: number; z: number; yaw: number; scale: number }
/** Two wind farms on the highest ground near the ring, all turbines facing the same wind. */
export function turbines(): Spot[] {
  const out: Spot[] = [], r = mulberry32(88)
  for (const [s, side, n] of [[2350, 1, 5], [6950, 1, 4]] as const) {
    highwayPos(s, side * 640, xz); const cx = xz.x, cz = xz.z, all: Spot[] = []
    for (let i = 0; i < 260; i++) {
      const a = r() * 6.283, q = Math.sqrt(r()) * 620, x = cx + Math.cos(a) * q, z = cz + Math.sin(a) * q
      if (Math.abs(onHighway(x, z, here).lat) < 270) continue
      all.push({ x, y: countryHeight(x, z), z, yaw: 0.62 + (r() - 0.5) * 0.12, scale: 0.92 + r() * 0.16 })
    }
    all.sort((a, b) => b.y - a.y)
    const mine: Spot[] = []
    for (const t of all) if (mine.length < n && mine.every((o) => Math.hypot(o.x - t.x, o.z - t.z) > 230)) mine.push(t)
    out.push(...mine)
  }
  return out
}
/** Height at which a pylon carries its lower wires, and half the span of its arms. */
export const PYLON_H = 38, PYLON_ARM = 8.4
/** A power line straight across the country and twice over the road. */
export function pylons(): Spot[] {
  const out: Spot[] = [], ax = -2350, az = 620, bx = 2350, bz = -840, len = Math.hypot(bx - ax, bz - az), yaw = Math.atan2(bx - ax, bz - az)
  for (let d = 0; d <= len;) {
    const x = ax + ((bx - ax) * d) / len, z = az + ((bz - az) * d) / len
    // a mast never stands on the road or its slopes
    if (Math.abs(onHighway(x, z, here).lat) < 62) { d += 12; continue }
    out.push({ x, y: highwayHeight(x, z), z, yaw, scale: 1 })
    d += 265
  }
  return out
}
/** Farms at the side roads, so that those lead somewhere, and a few on their own. */
export function farms(roads: readonly SideRoad[], land: Land): Spot[] {
  const out: Spot[] = [], place = (x: number, z: number, yaw: number) => { const p = onHighway(x, z, here); if (Math.abs(p.lat) < LAND_LAT) out.push({ x, z, y: land(p.s, p.lat), yaw, scale: 1 }) }
  roads.forEach((r, i) => { const q = (i % 2 ? -1 : 1) * (185 + i * 22), w = (i % 3 ? 1 : -1) * 46; place(r.x + r.dx * q - r.dz * w, r.z + r.dz * q + r.dx * w, Math.atan2(r.dx, r.dz) + (i % 2 ? 0 : Math.PI / 2)) })
  for (const [s, lat, a] of [[1650, 165, 0.4], [3300, -190, 1.9], [5250, 150, 2.6], [7350, 210, 0.9]] as const) { highwayPos(s, lat, xz); place(xz.x, xz.z, a) }
  return out
}
/** Lamp number along the ring as a running figure: whole at every lamp. */
export const lampPhase = (s: number) => s / LAMP_STEP - 0.5
