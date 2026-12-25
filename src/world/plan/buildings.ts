/** Lots and building masses per block. Pure data. */
import { mulberry32 } from '@/core/rng'
import { BLOCKS, roadSDF, type Block } from '../layout'

export type BuildingStyle = 'glass' | 'office' | 'resi' | 'brick' | 'shop'
export interface Building {
  id: number; x: number; z: number; yaw: number; w: number; d: number; h: number; style: BuildingStyle; seed: number
  /** podium: shops and offices below a tower. tower: rises through its podium. slab: perimeter housing. house: old town. kiosk: one small shop. hall: long low glass building. */
  part: 'podium' | 'tower' | 'slab' | 'house' | 'kiosk' | 'hall'
  /** storeys above the ground floor */
  floors: number
  roof: 'flat' | 'gable'
  /** open sides that deserve doors and shop windows: bit 0 +Z, 1 +X, 2 -Z, 3 -X */
  open: number
  /** height from which this mass is visible; a tower starts at its podium's roof */
  base: number
}
/** Storey heights match the facade texture sets: 4 floors per 14 m tile (13 m for homes), shop fronts 4.5 m. */
export const GROUND_FLOOR = 4.5
export const PARAPET = 1.1
export const FLOOR_H: Record<BuildingStyle, number> = { glass: 3.5, office: 3.5, resi: 3.25, brick: 3.25, shop: 3.5 }

export interface Rect { x0: number; x1: number; z0: number; z1: number }
/** Open spaces inside blocks. Visuals pave or plant them, props furnish them. */
export interface Yard extends Rect { kind: 'plaza' | 'court' | 'garden' | 'square' }
export const YARDS: Yard[] = []
export const BUILDINGS: Building[] = []

const rnd = mulberry32(20261)
const range = (a: number, b: number) => a + (b - a) * rnd()
const chance = (p: number) => rnd() < p

/** Building line: the pavement stays 4.5 m wide even round a corner. */
const LINE = 4.62, SETBACK = 1.7
/** Pull a footprint back from curved streets by moving whichever side gives up the least; null when too little is left. */
function fit(r: Rect, min = 7): Rect | null {
  const q = { ...r }
  for (let i = 0; i < 80; i++) {
    let worst: [number, number, number] | null = null
    const w = q.x1 - q.x0, d = q.z1 - q.z0
    if (w < min || d < min) return null
    for (let k = 0; k <= 8; k++) for (const [x, z] of [[q.x0 + (w * k) / 8, q.z0], [q.x0 + (w * k) / 8, q.z1], [q.x0, q.z0 + (d * k) / 8], [q.x1, q.z0 + (d * k) / 8]]) {
      const e = roadSDF(x, z); if (e < LINE && (!worst || e < worst[2])) worst = [x, z, e]
    }
    if (!worst) return q
    const step = Math.max(0.15, (LINE - worst[2]) * 0.35), [x, z] = worst
    const costX = Math.min(x - q.x0, q.x1 - x) * d, costZ = Math.min(z - q.z0, q.z1 - z) * w
    if (costX + step * d < costZ + step * w) { if (x - q.x0 < q.x1 - x) q.x0 += step; else q.x1 -= step } else if (z - q.z0 < q.z1 - z) q.z0 += step; else q.z1 -= step
  }
  return null
}

type Extra = Partial<Pick<Building, 'part' | 'roof' | 'base' | 'yaw'>>
function put(lot: Rect, floors: number, style: BuildingStyle, e: Extra = {}): Building | null {
  const r = e.base ? lot : fit(lot, e.part === 'kiosk' ? 3 : 6.5)
  if (!r) return null
  const roof = e.roof ?? 'flat'
  const b: Building = {
    id: BUILDINGS.length, x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, yaw: e.yaw ?? 0, w: r.x1 - r.x0, d: r.z1 - r.z0,
    h: GROUND_FLOOR + floors * FLOOR_H[style] + (roof === 'flat' ? PARAPET : 0), style, seed: Math.floor(rnd() * 1e9),
    part: e.part ?? 'slab', floors, roof, open: 0, base: e.base ?? 0,
  }
  BUILDINGS.push(b)
  return b
}
const inset = (r: Rect, a: number, b = a, c = a, d = b): Rect => ({ x0: r.x0 + a, x1: r.x1 - c, z0: r.z0 + b, z1: r.z1 - d })
const size = (r: Rect) => [r.x1 - r.x0, r.z1 - r.z0] as const

/* ───────── downtown ───────── */
/** Tallest around the crossing of 100 / 165, falling off towards the edges, for a readable skyline. */
const skyline = (x: number, z: number) => Math.exp(-(((x - 150) / 190) ** 2 + ((z - 150) / 170) ** 2))
function tower(plot: Rect, block: Block) {
  const lot = fit(plot, 16)
  if (!lot) return
  const [w, d] = size(lot)
  const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2
  const podStyle: BuildingStyle = chance(0.45) ? 'office' : chance(0.5) ? 'brick' : 'glass'
  const podFloors = 1 + Math.floor(range(0, 3.4))
  const pod = put(lot, podFloors, podStyle, { part: 'podium' })!
  const tall = skyline(cx, cz) * (block.z0 > 250 ? 0.8 : 1)
  const h = 34 + tall * range(70, 128) + range(-6, 12)
  const style: BuildingStyle = chance(0.62) ? 'glass' : 'office'
  const m = Math.min(w, d) * range(0.1, 0.17)
  const t = inset(lot, m * range(0.7, 1.3), m, m * range(0.7, 1.3), m * range(0.8, 1.4))
  const floorsFor = (hh: number) => Math.max(podFloors + 4, Math.round((hh - GROUND_FLOOR - PARAPET) / FLOOR_H[style]))
  if (tall > 0.45 && chance(0.7)) {
    const low = put(t, floorsFor(h * range(0.5, 0.68)), style, { part: 'tower', base: pod.h - PARAPET })!
    const [tw, td] = size(t)
    put(inset(t, tw * range(0.09, 0.16), td * range(0.09, 0.16)), floorsFor(h * 1.12), style, { part: 'tower', base: low.h - PARAPET })
  } else put(t, floorsFor(h), style, { part: 'tower', base: pod.h - PARAPET })
}
function downtown(b: Block) {
  const r = inset(b, SETBACK)
  const alley = 6, xm = (r.x0 + r.x1) / 2 + range(-7, 7)
  // two columns split by a service alley, each cut into two or three lots; one lot per block stays open
  const lots: Rect[] = []
  for (const [x0, x1] of [[r.x0, xm - alley / 2], [xm + alley / 2, r.x1]]) {
    const cuts = chance(0.5) ? [range(0.42, 0.58)] : [range(0.3, 0.36), range(0.64, 0.7)]
    let z = r.z0
    for (const c of [...cuts, 1]) { const z1 = r.z0 + (r.z1 - r.z0) * c; lots.push({ x0, x1, z0: z, z1: c === 1 ? z1 : z1 - (chance(0.5) ? alley : 0) }); z = z1 }
  }
  // the open lot sits at a corner so it reads as a square from two streets; harbour blocks open to the south
  const corner = lots.filter((l) => l.z0 === r.z0 || l.z1 === r.z1)
  // where the ring road's bend cuts the corner off, the square takes it
  const open = b.x1 > 380 && b.z0 > 250 ? lots[lots.length - 1] : b.z0 > 250 ? corner.filter((l) => l.z1 === r.z1)[Math.floor(rnd() * 2)] : corner[Math.floor(rnd() * corner.length)]
  for (const l of lots) {
    if (l !== open) { tower(l, b); continue }
    const [, d] = size(l)
    if (d > 46) { // keep half as a low pavilion so the square has an active edge
      const south = l.z1 === r.z1
      const m = l.z0 + d * 0.5
      put(south ? { ...l, z1: m - 3 } : { ...l, z0: m + 3 }, 1 + Math.floor(range(0, 2)), 'office', { part: 'podium' })
      YARDS.push({ ...(south ? { ...l, z0: m - 3 } : { ...l, z1: m + 3 }), kind: 'plaza' })
    } else YARDS.push({ ...l, kind: 'plaza' })
  }
}
/** Tall backdrop east of the ring: a front row on the street and a taller row behind. */
function backdrop(b: Block) {
  let z = b.z0 + 2
  while (z < b.z1 - 34) {
    const len = Math.min(range(38, 56), b.z1 - 2 - z)
    tower({ x0: b.x0 + SETBACK, x1: b.x0 + 38, z0: z, z1: z + len }, b)
    const f = 14 + Math.floor(range(0, 20))
    put({ x0: b.x0 + 46, x1: b.x1 - 3, z0: z + 2, z1: z + len - 4 }, f, chance(0.5) ? 'glass' : 'office', { part: 'slab' })
    z += len + (chance(0.4) ? 9 : 5)
  }
}

/* ───────── residential: perimeter housing round a green courtyard ───────── */
function residential(b: Block) {
  const D = 14, sb = 2.2, r = inset(b, sb), base = 4 + Math.floor(range(0, 3))
  const style = (): BuildingStyle => (chance(0.62) ? 'resi' : 'brick')
  const run = (a: number, z: number, along: 'x' | 'z', lo: number) => {
    // split [a, z] into houses of 20–32 m, leaving one passage to the courtyard near the middle
    const mid = (a + z) / 2, gap = 4.5
    for (const [p, q] of [[a, mid - gap], [mid + gap, z]]) {
      const n = Math.max(1, Math.round((q - p) / range(20, 30)))
      for (let i = 0; i < n; i++) {
        const s = p + ((q - p) * i) / n, e = p + ((q - p) * (i + 1)) / n
        const f = base + Math.floor(range(-1, 2.4))
        put(along === 'x' ? { x0: s, x1: e, z0: lo, z1: lo + D } : { x0: lo, x1: lo + D, z0: s, z1: e }, f, style())
      }
    }
  }
  run(r.x0, r.x1, 'x', r.z0); run(r.x0, r.x1, 'x', r.z1 - D)
  run(r.z0 + D, r.z1 - D, 'z', r.x0); run(r.z0 + D, r.z1 - D, 'z', r.x1 - D)
  YARDS.push({ ...inset(r, D + 2.5), kind: 'garden' })
}

/* ───────── old town: small gabled houses round narrow lanes ───────── */
const LANE = 5.2
function oldBlock(r: Rect, square: boolean) {
  const [w, d] = size(r)
  if (square) { YARDS.push({ ...r, kind: 'square' }); return }
  const D = Math.min(11, (Math.min(w, d) - 3) / 2)
  const row = (a: number, z: number, along: 'x' | 'z', lo: number) => {
    const n = Math.max(1, Math.round((z - a) / range(8.5, 12)))
    // unequal fronts: jitter the party walls, keep the ends
    const cut = Array.from({ length: n + 1 }, (_, i) => a + ((z - a) * i) / n + (i > 0 && i < n ? range(-1.4, 1.4) : 0))
    for (let i = 0; i < n; i++) {
      const rect = along === 'x' ? { x0: cut[i], x1: cut[i + 1], z0: lo, z1: lo + D } : { x0: lo, x1: lo + D, z0: cut[i], z1: cut[i + 1] }
      put(rect, 1 + Math.floor(range(0, 2.7)), chance(0.72) ? 'resi' : 'brick', { part: 'house', roof: 'gable' })
    }
  }
  row(r.x0, r.x1, 'x', r.z0); row(r.x0, r.x1, 'x', r.z1 - D)
  if (d - 2 * D > 7) { row(r.z0 + D, r.z1 - D, 'z', r.x0); if (w > 2 * D + 1) row(r.z0 + D, r.z1 - D, 'z', r.x1 - D) }
}
function oldTown(b: Block, withSquare: boolean) {
  const r = inset(b, SETBACK)
  const split = (a: number, z: number, n: number) => { const c = [a]; for (let i = 1; i < n; i++) c.push(a + ((z - a) * i) / n + range(-3.5, 3.5)); c.push(z); return c }
  const xs = split(r.x0, r.x1, 4), zs = split(r.z0, r.z1, 4)
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++)
    oldBlock({ x0: xs[i] + (i ? LANE / 2 : 0), x1: xs[i + 1] - (i < 3 ? LANE / 2 : 0), z0: zs[j] + (j ? LANE / 2 : 0), z1: zs[j + 1] - (j < 3 ? LANE / 2 : 0) }, withSquare && i >= 1 && i <= 2 && j === 1)
}

for (const b of BLOCKS) {
  if (b.id === 15) backdrop(b)
  else if (b.district === 'downtown') downtown(b)
  else if (b.district === 'residential') residential(b)
  else oldTown(b, b.id === 14)
}

/* ───────── waterfront ───────── */
export const PROMENADE = { z0: 403, z1: 444.6 }
export const PIER = { x: 318, w: 12, z0: 445, z1: 545, deck: 0.15 }
/** Clock tower on the old town square: the landmark you steer by in the west. */
export const CLOCK_TOWER = { x: -131, z: -13, w: 7.4, h: 34 }
for (const x of [-372, -330, -288, -246, -204, 262, 296, 344, 384, 426]) put({ x0: x - 3, x1: x + 3, z0: 437.6, z1: 441.6 }, 0, 'shop', { part: 'kiosk' })!.h = 3.5
put({ x0: -322, x1: -262, z0: 410, z1: 425 }, 1, 'glass', { part: 'hall' })
put({ x0: 402, x1: 468, z0: 411, z1: 426 }, 1, 'glass', { part: 'hall' })

/* ───────── which sides are open ───────── */
const inside = (b: Building, x: number, z: number, m = 0) => Math.abs(x - b.x) < b.w / 2 + m && Math.abs(z - b.z) < b.d / 2 + m
for (const b of BUILDINGS) {
  const probes: [number, number][] = [[b.x, b.z + b.d / 2 + 2], [b.x + b.w / 2 + 2, b.z], [b.x, b.z - b.d / 2 - 2], [b.x - b.w / 2 - 2, b.z]]
  probes.forEach(([x, z], i) => { if (!BUILDINGS.some((o) => o !== b && o.base === 0 && inside(o, x, z))) b.open |= 1 << i })
}
/** True when (x, z) is within `m` metres of any building footprint. */
export const nearBuilding = (() => {
  const C = 40, map = new Map<number, Building[]>()
  const key = (i: number, j: number) => i * 1000 + j
  for (const b of BUILDINGS) for (let i = Math.floor((b.x - b.w / 2 - 6) / C); i <= Math.floor((b.x + b.w / 2 + 6) / C); i++) for (let j = Math.floor((b.z - b.d / 2 - 6) / C); j <= Math.floor((b.z + b.d / 2 + 6) / C); j++) {
    const k = key(i, j); let l = map.get(k); if (!l) map.set(k, (l = [])); l.push(b)
  }
  return (x: number, z: number, m: number) => { const l = map.get(key(Math.floor(x / C), Math.floor(z / C))); return !!l && l.some((b) => inside(b, x, z, m)) }
})()
