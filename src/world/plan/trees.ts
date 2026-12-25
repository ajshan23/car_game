/** Street trees, promenade palms, gardens and the forest. Pure data. */
import { mulberry32, smoothstep } from '@/core/rng'
import { LAKE, ROADS, SEA_Z, STANDS, cityMask, districtAt, roadAt, roadSDF, terrainHeight } from '../layout'
import { CLOCK_TOWER, YARDS, nearBuilding } from './buildings'
import { crosswalkDist, pathDist } from './streets'

export type TreeKind = 'plane' | 'pine' | 'palm' | 'birch'
export interface Tree { x: number; z: number; scale: number; kind: TreeKind; seed: number }
export const TREES: Tree[] = []
export const TRUNK_R: Record<TreeKind, number> = { plane: 0.24, pine: 0.22, palm: 0.2, birch: 0.13 }
const rnd = mulberry32(90210)
const range = (a: number, b: number) => a + (b - a) * rnd()
const add = (x: number, z: number, kind: TreeKind, scale: number) => void TREES.push({ x, z, kind, scale, seed: Math.floor(rnd() * 1e9) })

export const nearStand = (x: number, z: number, m: number) => STANDS.some((s) => {
  const c = Math.cos(s.yaw), n = Math.sin(s.yaw), dx = x - s.x, dz = z - s.z
  const lx = dx * c - dz * n, lz = dx * n + dz * c
  return Math.abs(lx) < s.length / 2 + m && lz < 3 + m && lz > -s.rows * 0.85 - 3 - m
})
/** ease between lattice values; good enough for groves and clearings */
const hash = (i: number, j: number) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
export function noise2(x: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v)
  return (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) + (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b
}
export const fbm2 = (x: number, z: number) => noise2(x, z) * 0.55 + noise2(x * 2.1 + 7, z * 2.1 - 3) * 0.3 + noise2(x * 4.3 - 5, z * 4.3 + 11) * 0.15

/* street trees: every 16 m between the lamps, in the furniture strip beside the kerb */
export const TREE_LINE = 1.15
for (const r of ROADS) {
  let k = 0
  for (let s = 24; s < r.length - 20; s += 16, k++) {
    const p = roadAt(r, s)
    if (cityMask(p.x, p.z) < 0.9) continue
    for (const sg of [1, -1]) {
      const o = r.hw + TREE_LINE, x = p.x + p.tz * sg * o, z = p.z - p.tx * sg * o
      if (Math.abs(roadSDF(x, z) - TREE_LINE) > 0.05 || crosswalkDist(x, z) < 3 || nearStand(x, z, 3)) continue
      const dist = districtAt(x + p.tz * sg * 4, z - p.tx * sg * 4)
      if (z > 390) { add(x, z, 'palm', range(0.9, 1.15)); continue }
      if (r.id === 'ring' && z > 370) { if (k % 2 === 0) add(x, z, 'palm', range(0.9, 1.1)); continue }
      if (dist === 'downtown' ? k % 2 === 0 : dist === 'oldtown' ? k % 3 !== 0 : true) add(x, z, 'plane', dist === 'downtown' ? range(0.62, 0.78) : range(0.7, 0.92))
    }
  }
}
/* promenade: a double row of palms along the sea wall */
for (let x = -432; x < 492; x += 12) for (const z of [429.5, 434.5]) {
  const px = x + (z > 430 ? 6 : 0)
  if (!nearBuilding(px, z, 2.2) && !nearStand(px, z, 1.5) && !(Math.abs(px - 318) < 9)) add(px, z, 'palm', range(0.85, 1.2))
}
/* the wide lane between the two old-town quarters gets a middle row of planes */
for (let z = -58; z < 76; z += 13.5) add(-207.5, z, 'plane', range(0.55, 0.7))
/* gardens, courtyards and squares */
for (const y of YARDS) {
  const w = y.x1 - y.x0, d = y.z1 - y.z0
  if (y.kind === 'garden') {
    const n = Math.round((w * d) / 170)
    for (let i = 0, t = 0; i < n && t < n * 12; t++) {
      const x = range(y.x0 + 3, y.x1 - 3), z = range(y.z0 + 3, y.z1 - 3)
      const cx = (x - (y.x0 + y.x1) / 2) / (w / 2), cz = (z - (y.z0 + y.z1) / 2) / (d / 2)
      if (Math.hypot(cx, cz) < 0.45 || Math.abs(cx) < 0.06 || Math.abs(cz) < 0.07 || roadSDF(x, z) < 7 || nearBuilding(x, z, 2.5) || TREES.some((o) => Math.hypot(o.x - x, o.z - z) < 6)) continue
      add(x, z, rnd() < 0.6 ? 'plane' : 'birch', range(0.6, 0.95)); i++
    }
  } else {
    // bosquet: regular grid leaving the middle open
    const nx = Math.max(2, Math.floor((w - 8) / 8)), nz = Math.max(2, Math.floor((d - 8) / 8))
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
      if (i > 0 && i < nx && j > 0 && j < nz) continue
      if ((i + j) % 2) continue
      const x = y.x0 + 4.5 + ((w - 9) * i) / nx, z = y.z0 + 4.5 + ((d - 9) * j) / nz
      if (roadSDF(x, z) < 5.5 || nearBuilding(x, z, 2) || Math.hypot(x - CLOCK_TOWER.x, z - CLOCK_TOWER.z) < 9) continue
      add(x, z, y.kind === 'square' ? 'plane' : rnd() < 0.5 ? 'plane' : 'birch', range(0.55, 0.72))
    }
  }
}
/* forest: Poisson-disc by dart throwing on a jittered lattice, density from hills and noise */
{
  const step = 6.3, C = 8, cells = new Map<number, Tree[]>()
  const near = (x: number, z: number, m: number) => { const i = Math.floor(x / C), j = Math.floor(z / C); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const t of cells.get((i + a) * 1000 + j + b) ?? []) if (Math.hypot(t.x - x, t.z - z) < m) return true; return false }
  for (let z = -494; z < SEA_Z - 6; z += step) for (let x = -494; x < 496; x += step) {
    const px = x + range(0, step * 0.95), pz = z + range(0, step * 0.95)
    if (cityMask(px, pz) > 0.02 || Math.abs(px) > 494 || pz < -494 || pz > SEA_Z - 4) continue
    const d = roadSDF(px, pz)
    if (d < 9.5) continue
    const e = Math.hypot((px - LAKE.x) / LAKE.rx, (pz - LAKE.z) / LAKE.rz)
    if (e < 1.16 || pathDist(px, pz) < 1.6 || nearStand(px, pz, 5)) continue
    const g = fbm2(px / 62, pz / 62), h = terrainHeight(px, pz)
    // wooded hills and map rim, open meadow round the lake and the road
    const dens = smoothstep(0.5, 0.6, g + smoothstep(2, 13, h) * 0.2 + smoothstep(420, 480, Math.max(Math.abs(px), -pz)) * 0.3 - (1 - smoothstep(1.2, 2.1, e)) * 0.24 - (1 - smoothstep(9, 26, d)) * 0.1)
    if (rnd() > dens * 0.9 + 0.01) continue
    const conifer = smoothstep(4, 14, h + (fbm2(px / 40 + 90, pz / 40) - 0.5) * 16)
    const kind: TreeKind = rnd() < conifer * 0.92 ? 'pine' : fbm2(px / 28 - 40, pz / 28 + 9) + rnd() * 0.16 > 0.63 ? 'birch' : 'plane'
    const scale = kind === 'pine' ? range(0.72, 1.35) : range(0.7, 1.25)
    if (near(px, pz, kind === 'pine' ? 4.6 : 6)) continue
    add(px, pz, kind, scale)
    const k = Math.floor(px / C) * 1000 + Math.floor(pz / C); let l = cells.get(k); if (!l) cells.set(k, (l = [])); l.push(TREES[TREES.length - 1])
  }
}
