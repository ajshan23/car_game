/** Procedural trees: real limbs, leaf cards only at the twigs. Unit scale is a full-grown tree; heights in metres. */
import { mulberry32 } from '@/core/rng'
import type { TreeKind } from '../plan/trees'
import { Mesher } from '../kit/mesher'
import { LEAF_CELL } from './leaves'

export interface TreeMesh { bark: Mesher; leaf: Mesher }
export const TREE_H: Record<TreeKind, number> = { plane: 11.5, birch: 12.5, pine: 15, palm: 8.8 }
type P = [number, number, number]
const norm = (v: P): P => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l] }

/** Card from `p` along `dir`, `len` long and `w` wide, facing `face`; normals lean away from the crown's centre so the canopy shades as a volume. */
function card(m: Mesher, kind: TreeKind, p: P, dir: P, face: P, len: number, w: number, centre: P, shade: number, sway: number, bend = 0) {
  const [cx, cy] = LEAF_CELL[kind], e = 0.004, u0 = cx / 2 + e, u1 = (cx + 1) / 2 - e, v0 = (cy + 1) / 2 - e, v1 = cy / 2 + e
  let s: P = [dir[1] * face[2] - dir[2] * face[1], dir[2] * face[0] - dir[0] * face[2], dir[0] * face[1] - dir[1] * face[0]]; s = norm(s)
  m.tint(shade, shade, shade, sway)
  const at = (a: number, t: number): number => {
    const q: P = [p[0] + s[0] * a * w * 0.5 + dir[0] * len * t, p[1] + s[1] * a * w * 0.5 + dir[1] * len * t - bend * t * t * len, p[2] + s[2] * a * w * 0.5 + dir[2] * len * t]
    const n = norm([q[0] - centre[0], (q[1] - centre[1]) * 0.8 + 0.6, q[2] - centre[2]])
    return m.vert(q[0], q[1], q[2], n[0], n[1], n[2], a < 0 ? u0 : u1, v0 + (v1 - v0) * t)
  }
  if (!bend) { const a = at(-1, 0), b = at(1, 0), c = at(1, 1), d = at(-1, 1); m.face(a, b, c); m.face(a, c, d); return }
  let a = at(-1, 0), b = at(1, 0); for (let i = 1; i <= 2; i++) { const c = at(1, i / 2), d = at(-1, i / 2); m.face(a, b, c); m.face(a, c, d); a = d; b = c }
}

function broadleaf(kind: 'plane' | 'birch', seed: number, lod: 0 | 1): TreeMesh {
  const r = mulberry32(seed), bark = new Mesher(), leaf = new Mesher(), birch = kind === 'birch', H = TREE_H[kind]
  const mark = birch ? 0 : 1 // alpha tells the bark shader which skin to draw
  const centre: P = [0, H * (birch ? 0.6 : 0.62), 0], trunkR = birch ? 0.13 : 0.24
  const limb = (p: P, d: P, len: number, rad: number, depth: number) => {
    const seg = depth === 0 ? 4 : 2; let q = p, dir = d, rr = rad
    const pts: { p: P; d: P; r: number }[] = [{ p, d, r: rad }]
    for (let i = 0; i < seg; i++) {
      const k = 0.14 + depth * 0.09, up = depth === 0 ? 0.12 : birch ? -0.02 : 0.1
      dir = norm([dir[0] + (r() - 0.5) * k, dir[1] + up * 0.5 + (r() - 0.5) * k, dir[2] + (r() - 0.5) * k])
      const n: P = [q[0] + dir[0] * (len / seg), q[1] + dir[1] * (len / seg), q[2] + dir[2] * (len / seg)], nr = rr * (depth === 0 ? 0.84 : 0.72)
      if (lod === 0 || depth < 2) { bark.tint(1, 1, 1, mark); bark.bar(...q, ...n, rr, lod ? (depth ? 3 : 6) : depth === 0 ? 10 : depth === 1 ? 6 : 4, nr) }
      q = n; rr = nr; pts.push({ p: q, d: dir, r: rr })
    }
    return pts
  }
  if (!lod) { bark.tint(1, 1, 1, mark); bark.bar(0, -0.15, 0, 0, 0.5, 0, trunkR * 1.75, 10, trunkR) }
  const trunk = limb([0, 0.0, 0], [0, 1, 0], H * (birch ? 0.86 : 0.52), trunkR, 0)
  // main limbs spread through the crown; then every leafy tip on the crown's shell grows from the nearest limb
  const nodes: { p: P; r: number }[] = trunk.slice(2).map((t) => ({ p: t.p, r: t.r })), nMain = birch ? 10 : 7
  const R: P = birch ? [2.05, H * 0.37, 2.05] : [3.7, H * 0.36, 3.7]
  for (let i = 0; i < nMain; i++) {
    const f = (birch ? 0.36 + (0.6 * i) / nMain : 0.66 + (0.34 * i) / nMain) * 4, j = Math.min(3, Math.floor(f)), a = trunk[j], b = trunk[j + 1], u = f - j, p: P = [a.p[0] + (b.p[0] - a.p[0]) * u, a.p[1] + (b.p[1] - a.p[1]) * u, a.p[2] + (b.p[2] - a.p[2]) * u]
    const yaw = i * 2.4 + r() * 0.5, d = norm([Math.cos(yaw) * (birch ? 0.7 : 1), 0.55 + (i / nMain) * 0.7, Math.sin(yaw) * (birch ? 0.7 : 1)])
    for (const e of limb(p, d, birch ? 2.1 : 3.4, a.r * (birch ? 0.4 : 0.5), 1).slice(1)) nodes.push(e)
  }
  const tips = lod ? (birch ? 26 : 24) : birch ? 58 : 54, per = lod ? 3 : birch ? 5 : 6, size = (birch ? 1.2 : 1.65) * (lod ? 1.6 : 1)
  for (let i = 0; i < tips; i++) {
    const y = 1 - ((i + 0.5) / tips) * 1.78, a = i * 2.39996 + r() * 0.5, q = Math.sqrt(Math.max(0, 1 - y * y)), k = (0.62 + 0.4 * Math.sqrt(r())) * (0.86 + 0.28 * Math.sin(a * 2 + seed) * Math.cos(y * 4 + seed))
    const t: P = [centre[0] + Math.cos(a) * q * R[0] * k, centre[1] + y * R[1] * k, centre[2] + Math.sin(a) * q * R[2] * k]
    let best = nodes[0], bd = 1e9; for (const n of nodes) { const d = Math.hypot(n.p[0] - t[0], (n.p[1] - t[1]) * 1.5 + 0.8, n.p[2] - t[2]); if (d < bd) { bd = d; best = n } }
    const out = norm([t[0] - best.p[0], t[1] - best.p[1], t[2] - best.p[2]])
    if (!lod) { const m: P = [(best.p[0] + t[0]) / 2 + (r() - 0.5) * 0.3, (best.p[1] + t[1]) / 2 + 0.12, (best.p[2] + t[2]) / 2 + (r() - 0.5) * 0.3], w = Math.min(best.r * 0.6, 0.045); bark.tint(1, 1, 1, mark); bark.bar(...best.p, ...m, w, 4, w * 0.7); bark.bar(...m, ...t, w * 0.7, 3, 0.008) }
    const rim = Math.min(1, 0.42 + 0.5 * k + 0.16 * y)
    for (let c = 0; c < per; c++) {
      const b = r() * 6.283, d = norm([out[0] * 0.55 + Math.cos(b) * 0.8, out[1] * 0.45 + r() * 0.7 - (birch ? 0.5 : 0.18), out[2] * 0.55 + Math.sin(b) * 0.8]), f = norm([r() - 0.5, r() * 0.9, r() - 0.5]), L = size * (0.78 + r() * 0.45)
      card(leaf, kind, [t[0] - d[0] * L * 0.42, t[1] - d[1] * L * 0.42, t[2] - d[2] * L * 0.42], d, f, L, L * (0.95 + r() * 0.2), centre, Math.min(1, rim * (0.74 + r() * 0.3)), r())
    }
  }
  return { bark, leaf }
}
function pine(seed: number, lod: 0 | 1): TreeMesh {
  const r = mulberry32(seed), bark = new Mesher(), leaf = new Mesher(), H = TREE_H.pine
  bark.tint(0.8, 0.7, 0.62, 1); bark.bar(0, -0.15, 0, 0, H * 0.55, 0, 0.25, lod ? 5 : 9, 0.14); bark.bar(0, H * 0.55, 0, 0, H * 0.99, 0, 0.14, lod ? 4 : 7, 0.02)
  const rows = lod ? 13 : 26
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1), y = H * (0.13 + t * 0.83), n = lod ? 6 : Math.round(9 - t * 3), L = (3.1 * Math.pow(1 - t, 0.8) + 0.42) * (0.9 + r() * 0.2), off = r() * 6.28
    for (let k = 0; k < n; k++) {
      const a = off + (k / n) * 6.283 + (r() - 0.5) * 0.35, l = L * (0.82 + r() * 0.34), d = norm([Math.cos(a), 0.16 - (1 - t) * 0.42, Math.sin(a)]), shade = 0.55 + 0.45 * t
      const tip = shade * (0.85 + r() * 0.25)
      card(leaf, 'pine', [d[0] * 0.05, y, d[2] * 0.05], d, [r() * 0.3 - 0.15, 1, r() * 0.3 - 0.15], l, l * (lod ? 1.05 : 0.88), [0, y - 1.6, 0], Math.min(1, tip), r() * 0.5, 0.26)
      if (!lod) card(leaf, 'pine', [d[0] * 0.05, y - 0.1, d[2] * 0.05], norm([d[0], d[1] - 0.18, d[2]]), norm([-d[2], 0.35, d[0]]), l * 0.9, l * 0.62, [0, y - 1.6, 0], Math.min(1, tip * 0.85), r() * 0.5, 0.2)
    }
  }
  card(leaf, 'pine', [0, H * 0.9, 0], [0, 1, 0], [1, 0, 0], 1.7, 0.9, [0, H * 0.8, 0], 1, 0.4); card(leaf, 'pine', [0, H * 0.9, 0], [0, 1, 0], [0, 0, 1], 1.7, 0.9, [0, H * 0.8, 0], 1, 0.4)
  return { bark, leaf }
}
function palm(seed: number, lod: 0 | 1): TreeMesh {
  const r = mulberry32(seed), bark = new Mesher(), leaf = new Mesher(), H = 6.6, lean = (r() - 0.5) * 1.1, seg = lod ? 4 : 11
  let p: P = [0, -0.1, 0]
  for (let i = 1; i <= seg; i++) { const t = i / seg, q: P = [lean * t * t, H * t, lean * 0.3 * t * t]; const w = (k: number) => 0.2 - 0.075 * k + 0.1 * Math.exp(-k * 9); bark.tint(1, 1, 1, 0.75); bark.bar(...p, ...q, w((i - 1) / seg), lod ? 6 : 12, w(t)); p = q }
  const top = p, n = lod ? 11 : 19
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996, tier = i / n, pitch = 1.05 - tier * 1.35, L = 2.7 + r() * 0.5, cards = lod ? 2 : 6, w = 1.25
    let q: P = [top[0], top[1] + 0.05, top[2]], ang = pitch
    const [cx, cy] = LEAF_CELL.palm, u0 = cx / 2 + 0.004, u1 = (cx + 1) / 2 - 0.004, v0 = (cy + 1) / 2 - 0.004, v1 = cy / 2 + 0.004, side: P = [-Math.sin(a), 0, Math.cos(a)], shade = 0.62 + 0.38 * (1 - tier * 0.7)
    leaf.tint(shade, shade * (tier > 0.85 ? 0.8 : 1), shade * (tier > 0.85 ? 0.6 : 1), 0.4 + r() * 0.6)
    let prev: [number, number, number] | null = null
    for (let k = 0; k <= cards; k++) { // V-shaped blade arching over
      const t = k / cards, up = Math.cos(ang), v = v0 + (v1 - v0) * t, vee = 0.2 * w, row = [-1, 0, 1].map((e) => leaf.vert(q[0] + side[0] * e * w * 0.5 - (e ? 0 : 0), q[1] + (e ? vee * up * 0.6 : 0), q[2] + side[2] * e * w * 0.5, -Math.cos(a) * Math.sin(ang) * 0.7 + side[0] * e * -0.35, 0.75, -Math.sin(a) * Math.sin(ang) * 0.7 + side[2] * e * -0.35, e < 0 ? u0 : e > 0 ? u1 : (u0 + u1) / 2, v)) as [number, number, number]
      if (prev) { leaf.face(prev[0], prev[1], row[1]); leaf.face(prev[0], row[1], row[0]); leaf.face(prev[1], prev[2], row[2]); leaf.face(prev[1], row[2], row[1]) }
      prev = row; q = [q[0] + Math.cos(a) * Math.cos(ang) * (L / cards), q[1] + Math.sin(ang) * (L / cards), q[2] + Math.sin(a) * Math.cos(ang) * (L / cards)]; ang -= 1.85 / cards * (0.7 + t * 0.7)
    }
  }
  if (!lod) { bark.tint(0.8, 0.62, 0.42, 0.75); bark.bar(top[0], top[1] - 0.45, top[2], top[0], top[1] + 0.15, top[2], 0.2, 9, 0.26) }
  return { bark, leaf }
}
export function grow(kind: TreeKind, seed: number, lod: 0 | 1): TreeMesh { return kind === 'pine' ? pine(seed, lod) : kind === 'palm' ? palm(seed, lod) : broadleaf(kind, seed, lod) }
