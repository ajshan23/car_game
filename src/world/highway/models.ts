/** What stands along the highway, built like the street furniture in ../props/models.ts. Origin on the ground unless noted, metres. */
import { Mesher } from '../kit/mesher'
import { matte, metal } from '../kit/solid'
import { lathe, tube } from '../props/models'
import { GANTRIES, LAMP_ARM, LAMP_HEIGHT, LAMP_STEP, MEDIAN_HW, PIER_LAT, RAIL, highwayAt, highwayPos, highwayY, lampS, type Gantry } from './layout'
import { DECK_H, PYLON_ARM, PYLON_H, SIDE_VERGE, gantryS, lampDeck, type SideRoad, type SignSpot } from './plan'
import { NARROW, WIDE, boardRect, narrowRect, plate, wideRect } from './signs'

const zinc = (m: Mesher, k = 1, rough = 0.48) => m.tint(0.4 * k, 0.41 * k, 0.42 * k, metal(rough))
const xz = { x: 0, z: 0 }

/* ───────── cross-sections ───────── */
/** Jersey barrier from its left foot over the top to the right one. */
export const MEDIAN_H = 0.92
const HALF: [number, number][] = [[MEDIAN_HW, -0.03], [MEDIAN_HW, 0.08], [0.17, 0.33], [0.105, 0.89], [0.08, MEDIAN_H]]
export const MEDIAN: [number, number][] = [...HALF.map(([x, y]): [number, number] => [-x, y]), ...[...HALF].reverse()]
export const MEDIAN_RUN = MEDIAN.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - MEDIAN[i - 1][0], p[1] - MEDIAN[i - 1][1]) : 0), 0)
/** W-beam like the one along the parkway: height above the middle, depth towards the road. */
const WAVE: [number, number][] = [[-0.155, 0.01], [-0.115, 0.075], [-0.07, 0.08], [-0.02, 0.012], [0.02, 0.012], [0.07, 0.08], [0.115, 0.075], [0.155, 0.01]]
export const BEAM_Y = 0.62
/** The beam on one side: upwards on the right, downwards on the left, so that its face looks at the traffic. */
export function beam(side: 1 | -1, plain: boolean): [number, number][] {
  const w = (plain ? [WAVE[0], WAVE[2], WAVE[5], WAVE[7]] : WAVE).map(([y, d]): [number, number] => [side * (RAIL - d), BEAM_Y + y])
  return side > 0 ? w : w.reverse()
}

/* ───────── repeated things ───────── */
/** Post behind the beam. Local +Z faces the road, the beam runs through z = 0. */
export function railPost(lod: 0 | 1): Mesher {
  const m = new Mesher(); zinc(m, 0.85, 0.6)
  if (lod) { m.box(-0.05, -0.4, -0.2, 0.05, 0.78, -0.02, 'bk'); return m }
  m.box(-0.045, -0.5, -0.2, 0.045, 0.8, -0.075, 'b'); m.box(-0.07, 0.5, -0.08, 0.07, 0.74, 0.005, '')
  m.tint(0.9, 0.3, 0.02, matte(0.2)); m.box(-0.05, 0.595, 0.01, 0.05, 0.645, 0.035, 'k')
  return m
}
/** White marker post with a dark band and a reflector on both faces. Local +Z runs along the road. */
export function marker(): { body: Mesher; glow: Mesher } {
  const b = new Mesher(), g = new Mesher()
  b.tint(0.7, 0.7, 0.68, matte(0.5)); b.box(-0.06, -0.2, -0.03, 0.06, 1.02, 0.03); b.tint(0.02, 0.02, 0.022, matte(0.6)); b.box(-0.062, 0.7, -0.032, 0.062, 0.92, 0.032, '')
  g.tint(1, 0.93, 0.8, 0.045); g.quad(-0.025, 0.73, 0.035, 0.025, 0.73, 0.035, 0.025, 0.89, 0.035, -0.025, 0.89, 0.035); g.quad(0.025, 0.73, -0.035, -0.025, 0.73, -0.035, -0.025, 0.89, -0.035, 0.025, 0.89, -0.035)
  return { body: b, glow: g }
}
/** Lamp on the median with an arm over each carriageway, along local X. */
export function lampPost(lod: 0 | 1): { body: Mesher; glow: Mesher } {
  const b = new Mesher(), g = new Mesher(), H = LAMP_HEIGHT, x1 = LAMP_ARM + 0.32, x0 = LAMP_ARM - 0.38
  zinc(b); b.cyl(0, 0, MEDIAN_H - 0.02, H - 0.35, 0.105, 0.065, lod ? 5 : 12, '')
  if (!lod) { b.box(-0.17, MEDIAN_H - 0.05, -0.17, 0.17, MEDIAN_H + 0.03, 0.17); b.box(-0.05, MEDIAN_H + 0.35, 0.09, 0.05, MEDIAN_H + 0.75, 0.118) }
  for (const s of [1, -1]) {
    tube(b, lod ? [[0, H - 0.4, 0], [s * 0.9, H - 0.02, 0], [s * x0, H + 0.04, 0]] : [[0, H - 0.4, 0], [s * 0.22, H - 0.22, 0], [s * 0.62, H - 0.08, 0], [s * 1.2, H, 0], [s * x0, H + 0.04, 0]], 0.045, lod ? 4 : 8, 0.034)
    const a = Math.min(s * x0, s * x1), c = Math.max(s * x0, s * x1)
    b.tint(0.16, 0.165, 0.17, metal(0.5)); b.box(a, H, -0.15, c, H + 0.09, 0.15, ''); zinc(b)
    g.tint(1, 0.76, 0.48, 1); g.quad(a + 0.06, H - 0.005, -0.12, c - 0.06, H - 0.005, -0.12, c - 0.06, H - 0.005, 0.12, a + 0.06, H - 0.005, 0.12)
  }
  return { body: b, glow: g }
}

/* ───────── sign bridges and small signs ───────── */
const FOOT = RAIL + 1.05, LOW = 5.75, HIGH = 8.55
function gantry(m: Mesher, print: Mesher, g: Gantry, number: number) {
  const s = gantryS(g), p = highwayAt(s), yaw = Math.atan2(-g.dir * p.tx, -g.dir * p.tz), y = highwayY(s)
  // the frame faces the traffic it is meant for, and local +X runs from the median to the verge for both directions
  m.frame(p.x, y, p.z, yaw); zinc(m, 0.95)
  m.box(-0.13, MEDIAN_H - 0.05, -0.16, 0.13, HIGH - 0.3, 0.16); m.box(FOOT - 0.17, -0.5, -0.2, FOOT + 0.17, HIGH - 0.3, 0.2); m.box(FOOT - 0.3, -0.5, -0.35, FOOT + 0.3, 0.06, 0.35)
  // box girder: four chords with a zigzag on every face
  const y0 = 7.05, y1 = HIGH - 0.3, z0 = -0.42, z1 = 0.42, n = 12, at = (i: number) => (FOOT * i) / n
  for (const [cy, cz] of [[y0, z0], [y0, z1], [y1, z0], [y1, z1]]) m.bar(-0.1, cy, cz, FOOT + 0.1, cy, cz, 0.055, 6)
  for (let i = 0; i < n; i++) {
    const up = i % 2 === 0
    for (const z of [z0, z1]) m.bar(at(i), up ? y0 : y1, z, at(i + 1), up ? y1 : y0, z, 0.028, 4)
    for (const cy of [y0, y1]) m.bar(at(i), cy, up ? z0 : z1, at(i + 1), cy, up ? z1 : z0, 0.024, 3)
  }
  for (const [rect, x, w] of [[wideRect(number % WIDE), 5.2, 7.46], [narrowRect((number * 3 + 1) % NARROW), 10.95, 3.73]] as const) {
    const h = HIGH - LOW, mid = (HIGH + LOW) / 2
    m.tint(0.3, 0.305, 0.31, metal(0.55)); m.box(x - w / 2, LOW, 0.55, x + w / 2, HIGH, 0.6, 'f')
    for (const k of [-0.36, 0, 0.36]) m.box(x + w * k - 0.03, LOW + 0.1, 0.44, x + w * k + 0.03, HIGH - 0.1, 0.55, 'f')
    print.frame(p.x, y, p.z, yaw); plate(print, rect, x, mid, 0.6, w, h)
  }
}
function sign(m: Mesher, print: Mesher, o: SignSpot, ground: number) {
  const p = highwayAt(o.s), yaw = Math.atan2(-o.dir * p.tx, -o.dir * p.tz), { rect, w, h, y } = boardRect(o.board, o.n); highwayPos(o.s, o.lat, xz)
  m.frame(xz.x, ground, xz.z, yaw); zinc(m, 1.05)
  for (const x of w > 2 ? [-w * 0.3, w * 0.3] : [0]) m.cyl(x, -0.05, -0.4, y + h * 0.42, 0.035, 0.035, 7)
  // a triangle needs no square back
  if (o.board === 'deer' || o.board === 'bend') { const k = w * 0.45; m.tint(0.25, 0.25, 0.26, metal(0.6)); m.tri(k, y - h * 0.35, -0.01, -k, y - h * 0.35, -0.01, 0, y + h * 0.42, -0.01, [0, 0, 0, 0, 0, 0]) } else { m.tint(0.25, 0.25, 0.26, metal(0.6)); m.box(-w / 2, y - h / 2, -0.02, w / 2, y + h / 2, 0, 'f') }
  print.frame(xz.x, ground, xz.z, yaw); plate(print, rect, 0, y, 0.002, w, h)
}
/** All plates of the ring and all the steel that holds them. `ground` gives the height of the verge. */
export function signage(spots: readonly SignSpot[], ground: (s: number, lat: number) => number): { steel: Mesher; print: Mesher } {
  const steel = new Mesher(), print = new Mesher()
  GANTRIES.forEach((g, i) => gantry(steel, print, g, i))
  for (const o of spots) sign(steel, print, o, ground(o.s, o.lat))
  return { steel, print }
}

/* ───────── overpasses ───────── */
/** A piece of wall between three points, turned to face (nx, nz). */
function gusset(m: Mesher, a: readonly number[], b: readonly number[], c: readonly number[], nx: number, nz: number) {
  const fx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), fz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const [q, r] = fx * nx + fz * nz > 0 ? [b, c] : [c, b], uv = (p: readonly number[]): [number, number] => [p[0] * nz - p[2] * nx, p[1]]
  m.tri(a[0], a[1], a[2], q[0], q[1], q[2], r[0], r[1], r[2], [...uv(a), ...uv(q), ...uv(r)])
}
/** Deck on girders, two piers, abutments with wing walls, and railings. Lamps that found the deck in their way hang below it. */
function bridge(road: SideRoad, concrete: Mesher, steel: Mesher, glow: Mesher) {
  const { o } = road, c = concrete, w = o.hw + 0.5, top = road.top, under = top - DECK_H, yaw = Math.atan2(road.dx, road.dz), L = road.q0
  c.frame(road.x, 0, road.z, yaw)
  c.tint(0.92, 0.92, 0.9, 0.55); c.box(-w, top - 0.34, -L - 0.2, w, top - 0.03, L + 0.2, 't')
  c.tint(0.7, 0.7, 0.69, 0.5); for (let i = 0; i < 4; i++) { const x = (w - 0.75) * (-1 + (2 * i) / 3); c.box(x - 0.24, under, -L - 0.1, x + 0.24, top - 0.34, L + 0.1, 't') }
  c.tint(0.96, 0.95, 0.93, 0.5)
  for (const s of [1, -1]) {
    const a = s > 0 ? o.hw + 0.04 : -w - 0.06, b = s > 0 ? w + 0.06 : -o.hw - 0.04
    c.box(a, top - 0.5, -L - 1.4, b, top + 0.5, L + 1.4, '')
    steel.frame(road.x, 0, road.z, yaw); zinc(steel); const x = (a + b) / 2
    for (const y of [0.8, 1.08]) steel.bar(x, top + y, -L - 1.3, x, top + y, L + 1.3, y > 1 ? 0.04 : 0.025, 6)
    for (let z = -L - 1.2; z < L + 1.3; z += 2.6) steel.box(x - 0.03, top + 0.5, z - 0.03, x + 0.03, top + 1.06, z + 0.03)
    // abutment: seat for the girders, wall behind them, wing walls down the bank
    const z = s * L, y = highwayY(o.s) - 2.2
    c.box(-w - 0.4, y, Math.min(z - s * 0.35, z + s * 1.1), w + 0.4, under, Math.max(z - s * 0.35, z + s * 1.1)); c.box(-w, under - 0.05, Math.min(z + s * 0.22, z + s * 1.1), w, top - 0.03, Math.max(z + s * 0.22, z + s * 1.1), 't')
  }
  c.frame()
  for (const q of road.rows) if (Math.abs(Math.abs(q.q) - L) < 1e-6) for (const [e, foot, fy] of [[-(o.hw + SIDE_VERGE), -q.l, q.ly], [o.hw + SIDE_VERGE, q.r, q.ry]]) {
    const at = (l: number, y: number) => [road.x + road.dx * q.q - road.dz * l, y, road.z + road.dz * q.q + road.dx * l] as const, in_ = Math.sign(e) * (w + 0.1), s = -Math.sign(q.q)
    for (const [a, b, d] of [[at(in_, fy), at(foot, fy), at(e, q.y + 0.12)], [at(in_, fy), at(e, q.y + 0.12), at(in_, q.y + 0.12)]]) gusset(c, a, b, d, s * road.dx, s * road.dz)
  }
  const p = highwayAt(o.s), along = Math.atan2(p.tx, p.tz)
  for (const lat of [PIER_LAT, -PIER_LAT]) {
    // below the middle of the deck, which a skewed bridge has further along here
    highwayPos(o.s + lat * Math.tan(o.skew), lat, xz); const y = highwayY(o.s) - 1.6, k = o.hw - 0.6
    c.frame(xz.x, 0, xz.z, along); c.tint(0.9, 0.89, 0.87, 0.4); c.box(-0.6, y, -k, 0.6, under - 0.6, k, 'bfk')
    for (const z of [-k, k]) c.cyl(0, z, y, under - 0.6, 0.6, 0.6, 14, '')
    c.box(-0.72, under - 0.6, -o.hw - 0.15, 0.72, under, o.hw + 0.15, '')
  }
  for (let k = Math.floor(o.s / LAMP_STEP), i = k - 1; i <= k + 1; i++) if (lampDeck(i) === o) {
    const s = lampS(i), q = highwayAt(s); for (const m of [steel, glow]) m.frame(q.x, 0, q.z, Math.atan2(q.tx, q.tz))
    for (const x of [LAMP_ARM, -LAMP_ARM]) { steel.tint(0.16, 0.165, 0.17, metal(0.5)); steel.box(x - 0.35, under - 0.09, -0.15, x + 0.35, under, 0.15, 't'); glow.tint(1, 0.76, 0.48, 0.8); glow.quad(x - 0.29, under - 0.095, -0.12, x + 0.29, under - 0.095, -0.12, x + 0.29, under - 0.095, 0.12, x - 0.29, under - 0.095, 0.12) }
  }
}
export const bridges = (roads: readonly SideRoad[]) => { const concrete = new Mesher(), steel = new Mesher(), glow = new Mesher(); for (const r of roads) bridge(r, concrete, steel, glow); return { concrete, steel, glow } }

/* ───────── landmarks ───────── */
export const HUB: [y: number, z: number] = [88, 7.4]
export function turbineTower(): Mesher {
  const m = new Mesher(); m.tint(0.72, 0.73, 0.74, matte(0.4)); lathe(m, [[2.3, -4], [2.15, 0], [1.75, 40], [1.2, HUB[0] - 1.8]], 14)
  m.box(-1.8, HUB[0] - 1.8, -5.5, 1.8, HUB[0] + 1.9, 5, ''); m.bar(0, HUB[0], 5, 0, HUB[0], HUB[1] + 1.4, 1.3, 10, 0.75)
  return m
}
/** Three blades round the hub at the origin, axis along Z. */
export function rotor(): Mesher {
  const m = new Mesher(), R: [number, number, number, number][] = [[0.5, 0.75, 0.75, 0], [6, 1.9, 0.55, 0.25], [14, 1.6, 0.4, 0.16], [30, 1.0, 0.22, 0.06], [43, 0.35, 0.08, 0]]
  for (let b = 0; b < 3; b++) {
    const a = (b * Math.PI * 2) / 3, c = Math.cos(a), s = Math.sin(a), put = (x: number, y: number, z: number, nx: number, nz: number) => m.vert(x * c - y * s, x * s + y * c, z, nx * c, nx * s, nz, 0, y)
    let prev = -1
    for (const [y, chord, thick, twist] of R) {
      const base = m.verts, tz = twist * chord
      put(-chord * 0.35, y, tz, -1, 0); put(0, y, thick / 2, 0, 1); put(chord, y, -tz, 1, 0); put(0, y, -thick / 2, 0, -1)
      if (prev >= 0) for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; m.face(prev + i, prev + j, base + j); m.face(prev + i, base + j, base + i) }
      prev = base
    }
  }
  return m
}
/** Lattice mast. Local X is across the line. */
export function pylon(plain: boolean): Mesher {
  const m = new Mesher(); m.tint(0.3, 0.31, 0.32, metal(0.65))
  const L: [number, number][] = [[-1, 3.1], [9, 2.3], [18, 1.6], [26, 1.05], [PYLON_H, 0.75], [PYLON_H + 8, 0.45]], corner = [[1, 1], [-1, 1], [-1, -1], [1, -1]]
  for (let i = 0; i + 1 < L.length; i++) {
    const [y0, a] = L[i], [y1, b] = L[i + 1]
    corner.forEach(([x, z], k) => { const [X, Z] = corner[(k + 1) % 4]; m.bar(x * a, y0, z * a, x * b, y1, z * b, 0.13, 3); m.bar(x * a, y0, z * a, X * b, y1, Z * b, 0.07, 3); if (!plain) { m.bar(X * a, y0, Z * a, x * b, y1, z * b, 0.07, 3); m.bar(x * b, y1, z * b, X * b, y1, Z * b, 0.06, 3) } })
  }
  for (const [y, r] of [[PYLON_H, PYLON_ARM], [PYLON_H + 6, PYLON_ARM - 2]]) for (const s of [1, -1]) {
    for (const z of [0.6, -0.6]) m.bar(0, y, z, s * r, y + 0.9, 0, 0.08, 3); m.bar(0, y + 2.2, 0, s * r, y + 0.9, 0, 0.07, 3)
    m.bar(s * r, y + 0.9, 0, s * r, y - 0.7, 0, 0.09, 4)
  }
  return m
}
/** Where the wires hang on a mast: distance across the line and height. */
export const WIRES: [number, number][] = [[PYLON_ARM, PYLON_H - 0.7], [-PYLON_ARM, PYLON_H - 0.7], [PYLON_ARM - 2, PYLON_H + 5.3], [2 - PYLON_ARM, PYLON_H + 5.3], [0, PYLON_H + 8]]

function house(m: Mesher, w: number, h: number, l: number, rise: number, wall: readonly [number, number, number], roof: readonly [number, number, number]) {
  m.tint(...wall, matte(0.85)); m.box(-w, -1.6, -l, w, h, l, 'tb'); m.tri(-w, h, l, w, h, l, 0, h + rise, l, [0, 0, 1, 0, 0, 1]); m.tri(w, h, -l, -w, h, -l, 0, h + rise, -l, [0, 0, 1, 0, 0, 1])
  const e = 0.5, k = (rise * e) / w; m.tint(...roof, matte(0.75))
  m.quad(w + e, h - k, l + e, w + e, h - k, -l - e, 0, h + rise, -l - e, 0, h + rise, l + e); m.quad(-w - e, h - k, -l - e, -w - e, h - k, l + e, 0, h + rise, l + e, 0, h + rise, -l - e)
  // soffits, seen from the road below
  m.quad(0, h + rise - 0.1, l + e, 0, h + rise - 0.1, -l - e, w + e, h - k - 0.1, -l - e, w + e, h - k - 0.1, l + e); m.quad(0, h + rise - 0.1, -l - e, 0, h + rise - 0.1, l + e, -w - e, h - k - 0.1, l + e, -w - e, h - k - 0.1, -l - e)
}
/** Barn, farmhouse and silo round a yard. */
export function farm(m: Mesher, glow: Mesher, x: number, y: number, z: number, yaw: number, n: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw), at = (lx: number, lz: number, turn = 0) => m.frame(x + lx * c + lz * s, y, z - lx * s + lz * c, yaw + turn)
  at(0, 0); house(m, 6.2, 5, 13, 3.6, n % 2 ? [0.24, 0.05, 0.035] : [0.4, 0.36, 0.28], [0.13, 0.13, 0.135]); m.tint(0.09, 0.07, 0.05, matte(0.9)); m.box(-1.9, -0.5, 12.9, 1.9, 3.7, 13.06, 'k')
  at(19, 9, Math.PI / 2); house(m, 4.3, 5.4, 6.4, 3.3, [0.62, 0.59, 0.52], [0.24, 0.075, 0.045]); m.box(2.2, 6, -4.6, 3, 9.8, -3.8)
  glow.frame(x + 19 * c + 9 * s, y, z - 19 * s + 9 * c, yaw + Math.PI / 2)
  for (const sg of [1, -1]) for (const [wz, wy] of [[-3.6, 1.2], [0, 1.2], [3.6, 1.2], [-2, 3.7], [2, 3.7]]) {
    m.tint(0.03, 0.035, 0.045, matte(0.1)); m.box(Math.min(sg * 4.28, sg * 4.34), wy, wz - 0.5, Math.max(sg * 4.28, sg * 4.34), wy + 1.2, wz + 0.5, '')
    if ((wz * 7 + wy * 3 + n * 5 + sg) % 3 < 1.4) { glow.tint(1, 0.72, 0.4, 0.05); const a = sg * 4.36, p = wz + sg * 0.44, q = wz - sg * 0.44; glow.quad(a, wy + 0.06, p, a, wy + 0.06, q, a, wy + 1.14, q, a, wy + 1.14, p) }
  }
  at(-11, -7); m.tint(0.5, 0.52, 0.53, metal(0.5)); lathe(m, [[2.2, -1], [2.2, 10], [1.5, 11.3], [0.3, 11.9], [0, 11.9]], 16); at(-11, -2.2); lathe(m, [[2.2, -1], [2.2, 8.4], [1.5, 9.7], [0, 10.3]], 16)
}
