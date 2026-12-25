/** Street furniture geometry. Origin on the ground, sizes agree with the colliders in src/physics/props.ts. */
import { Mesher } from '../kit/mesher'
import { matte, metal } from '../kit/solid'

const STEEL = [0.32, 0.33, 0.34] as const, IRON = [0.028, 0.03, 0.032] as const
const steel = (m: Mesher, k = 1, rough = 0.42) => m.tint(STEEL[0] * k, STEEL[1] * k, STEEL[2] * k, metal(rough))
const iron = (m: Mesher, rough = 0.5) => m.tint(IRON[0], IRON[1], IRON[2], matte(rough))

/** Lathe: profile of [radius, y] from bottom to top, smooth normals. */
export function lathe(m: Mesher, prof: [number, number][], seg: number, x = 0, z = 0) {
  const base = m.verts, n = prof.length
  for (let j = 0; j < n; j++) {
    const a = prof[Math.max(0, j - 1)], b = prof[Math.min(n - 1, j + 1)], dy = b[1] - a[1], dr = b[0] - a[0], l = Math.hypot(dy, dr) || 1
    for (let i = 0; i <= seg; i++) { const t = (i / seg) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); m.vert(x + c * prof[j][0], prof[j][1], z + s * prof[j][0], (c * dy) / l, -dr / l, (s * dy) / l, i / seg, prof[j][1]) }
  }
  for (let j = 0; j + 1 < n; j++) for (let i = 0; i < seg; i++) { const q = base + j * (seg + 1) + i, r = q + seg + 1; m.face(q, r, r + 1); m.face(q, r + 1, q + 1) }
}
/** Tube through points with an even radius. */
export function tube(m: Mesher, pts: [number, number, number][], r: number, seg = 8, r1 = r) { for (let i = 0; i + 1 < pts.length; i++) { const k0 = r + ((r1 - r) * i) / (pts.length - 1), k1 = r + ((r1 - r) * (i + 1)) / (pts.length - 1); m.bar(...pts[i], ...pts[i + 1], k0, seg, k1) } }

/** Slim LED street lamp: head 1.6 m out along +Z at 7.3 m, where the sky module puts its light. */
export function lamp(lod: 0 | 1): { body: Mesher; glow: Mesher } {
  const b = new Mesher(), g = new Mesher(), seg = lod ? 5 : 12
  b.tint(0.05, 0.055, 0.06, metal(0.45))
  if (!lod) { b.cyl(0, 0, 0, 0.05, 0.2, 0.2, 12); lathe(b, [[0.13, 0.05], [0.13, 0.9], [0.115, 0.96], [0.085, 1.0]], 12); for (let i = 0; i < 4; i++) { const a = i * 1.571 + 0.785; b.cyl(Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0.05, 0.085, 0.022, 0.022, 6) } b.box(-0.05, 0.45, 0.115, 0.05, 0.75, 0.136) }
  b.cyl(0, 0, lod ? 0 : 1, 6.6, 0.085, 0.055, seg, '')
  const arm: [number, number, number][] = lod ? [[0, 6.6, 0], [0, 7.32, 0.4], [0, 7.42, 1.3]] : [[0, 6.6, 0], [0, 6.95, 0.06], [0, 7.2, 0.24], [0, 7.34, 0.55], [0, 7.4, 0.95], [0, 7.42, 1.3]]
  tube(b, arm, 0.05, lod ? 4 : 8, 0.035)
  b.box(-0.14, 7.37, 1.22, 0.14, 7.45, 1.95, ''); if (!lod) for (let i = 0; i < 5; i++) b.box(-0.11, 7.45, 1.36 + i * 0.11, 0.11, 7.475, 1.385 + i * 0.11)
  g.tint(1, 0.76, 0.48, 0.9); g.quad(-0.11, 7.365, 1.3, 0.11, 7.365, 1.3, 0.11, 7.365, 1.9, -0.11, 7.365, 1.9)
  return { body: b, glow: g }
}
/** Event banner hung from a lamp post on the pavement side; brand panel turned upright. Local frame of the lamp. */
export function banner(uv: [number, number, number, number]): { body: Mesher; cloth: Mesher } {
  const b = new Mesher(), c = new Mesher(), [u0, v0, u1, v1] = uv, y0 = 2.75, y1 = 6.15, z0 = -0.14, z1 = -0.7, n = 6
  b.tint(0.05, 0.055, 0.06, metal(0.45)); for (const y of [y0 - 0.03, y1 + 0.03]) b.bar(0, y, 0, 0, y, z1 - 0.03, 0.016, 6)
  c.tint(1, 1, 1, 0.8)
  for (let i = 0; i < n; i++) { const a = i / n, d = (i + 1) / n, ya = y0 + (y1 - y0) * a, yb = y0 + (y1 - y0) * d, ua = u0 + (u1 - u0) * a, ub = u0 + (u1 - u0) * d
    for (const s of [1, -1]) { // reads upwards from both sides
      const zl = s > 0 ? z0 : z1, zr = s > 0 ? z1 : z0, x = s * 0.006, base = c.verts
      c.vert(x, ya, zl, s, 0, 0, ua, v1); c.vert(x, ya, zr, s, 0, 0, ua, v0); c.vert(x, yb, zr, s, 0, 0, ub, v0); c.vert(x, yb, zl, s, 0, 0, ub, v1); c.face(base, base + 1, base + 2); c.face(base, base + 2, base + 3)
    } }
  return { body: b, cloth: c }
}
export function bench(): Mesher {
  const m = new Mesher()
  for (const x of [-0.62, 0.62]) { iron(m); tube(m, [[x, 0.02, 0.24], [x, 0.4, 0.2], [x, 0.42, -0.16], [x, 0.84, -0.26]], 0.022, 6); tube(m, [[x, 0.02, -0.26], [x, 0.41, -0.14]], 0.022, 6); tube(m, [[x, 0.4, 0.2], [x, 0.62, 0.2], [x, 0.64, -0.2]], 0.018, 6); m.box(x - 0.03, 0, 0.18, x + 0.03, 0.02, 0.3); m.box(x - 0.03, 0, -0.3, x + 0.03, 0.02, -0.18) }
  const plank = (y: number, z: number, h: number, d: number, i: number) => { const k = 0.8 + ((i * 37) % 11) / 28; m.tint(0.2 * k, 0.105 * k, 0.045 * k, matte(0.55)); m.box(-0.8, y, z, 0.8, y + h, z + d, '') }
  for (let i = 0; i < 5; i++) plank(0.43, -0.17 + i * 0.084, 0.032, 0.07, i)
  for (let i = 0; i < 3; i++) plank(0.54 + i * 0.105, -0.215 - i * 0.026, 0.085, 0.03, i + 5)
  return m
}
export function bin(): Mesher {
  const m = new Mesher()
  m.tint(0.012, 0.028, 0.022, matte(0.45)); m.cyl(0, 0, 0, 0.05, 0.22, 0.22, 14); m.cyl(0, 0, 0.05, 0.78, 0.235, 0.235, 14, 't')
  for (let i = 0; i < 18; i++) { const a = (i / 18) * 6.283, c = Math.cos(a), s = Math.sin(a); m.bar(c * 0.255, 0.07, s * 0.255, c * 0.262, 0.78, s * 0.262, 0.014, 4) }
  steel(m, 0.9); lathe(m, [[0.265, 0.78], [0.272, 0.8], [0.272, 0.83], [0.2, 0.86], [0.17, 0.86]], 16); m.tint(0.003, 0.003, 0.003, matte(0.9)); m.cyl(0, 0, 0.8, 0.845, 0.175, 0.175, 14)
  steel(m, 0.8); for (let i = 0; i < 3; i++) { const a = i * 2.094; m.bar(Math.cos(a) * 0.23, 0.84, Math.sin(a) * 0.23, Math.cos(a) * 0.22, 0.93, Math.sin(a) * 0.22, 0.01, 5) } lathe(m, [[0.26, 0.92], [0.265, 0.935], [0.15, 0.965], [0, 0.975]], 16)
  return m
}
export function hydrant(): Mesher {
  const m = new Mesher(); m.tint(0.5, 0.024, 0.018, matte(0.35))
  lathe(m, [[0.15, 0], [0.15, 0.05], [0.1, 0.07], [0.095, 0.5], [0.13, 0.52], [0.13, 0.57], [0.1, 0.6], [0.095, 0.68], [0.05, 0.75], [0.03, 0.76], [0.03, 0.8], [0, 0.8]], 14)
  for (const [dx, dz, r] of [[1, 0, 0.05], [-1, 0, 0.05], [0, 1, 0.065]] as const) { m.bar(0, 0.41, 0, dx * 0.16, 0.41, dz * 0.16, r, 10); steel(m, 0.7); m.bar(dx * 0.15, 0.41, dz * 0.15, dx * 0.19, 0.41, dz * 0.19, r + 0.012, 6); m.tint(0.5, 0.024, 0.018, matte(0.35)) }
  return m
}
export function bollard(lod: 0 | 1): Mesher {
  const m = new Mesher(); iron(m, 0.4)
  if (lod) { m.cyl(0, 0, 0, 0.96, 0.08, 0.075, 6); return m }
  lathe(m, [[0.1, 0], [0.1, 0.06], [0.078, 0.09], [0.072, 0.82], [0.088, 0.85], [0.088, 0.88], [0.06, 0.93], [0.045, 0.97], [0, 0.99]], 12)
  m.tint(0.75, 0.74, 0.7, matte(0.4)); lathe(m, [[0.0775, 0.7], [0.0772, 0.78]], 12)
  return m
}
export function mailbox(): Mesher {
  const m = new Mesher(); m.tint(0.5, 0.02, 0.018, matte(0.3))
  m.box(-0.28, 0.32, -0.25, 0.28, 1.08, 0.25, 'b'); const n = 8
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI, b = ((i + 1) / n) * Math.PI; m.quad(Math.cos(a) * 0.28, 1.08 + Math.sin(a) * 0.16, 0.25, Math.cos(a) * 0.28, 1.08 + Math.sin(a) * 0.16, -0.25, Math.cos(b) * 0.28, 1.08 + Math.sin(b) * 0.16, -0.25, Math.cos(b) * 0.28, 1.08 + Math.sin(b) * 0.16, 0.25); for (const s of [1, -1]) s > 0 ? m.tri(0, 1.08, 0.25, Math.cos(a) * 0.28, 1.08 + Math.sin(a) * 0.16, 0.25, Math.cos(b) * 0.28, 1.08 + Math.sin(b) * 0.16, 0.25, [0, 0, 0, 0, 0, 0]) : m.tri(0, 1.08, -0.25, Math.cos(b) * 0.28, 1.08 + Math.sin(b) * 0.16, -0.25, Math.cos(a) * 0.28, 1.08 + Math.sin(a) * 0.16, -0.25, [0, 0, 0, 0, 0, 0]) }
  m.box(-0.29, 1.06, -0.26, 0.29, 1.085, 0.26, ''); m.tint(0.004, 0.004, 0.004, matte(0.9)); m.box(-0.19, 1.0, 0.25, 0.19, 1.03, 0.256); m.tint(0.62, 0.6, 0.55, matte(0.5)); m.box(-0.12, 0.72, 0.25, 0.12, 0.9, 0.256)
  iron(m); for (const x of [-0.23, 0.23]) for (const z of [-0.2, 0.2]) m.box(x - 0.025, 0, z - 0.025, x + 0.025, 0.33, z + 0.025)
  return m
}
export function cafeTable(): Mesher {
  const m = new Mesher(); steel(m, 1.5, 0.3)
  lathe(m, [[0.2, 0], [0.2, 0.015], [0.03, 0.04], [0.025, 0.7]], 14); m.tint(0.55, 0.54, 0.5, matte(0.25)); m.cyl(0, 0, 0.71, 0.74, 0.36, 0.36, 22, 'tb')
  for (const s of [1, -1]) { // two bistro chairs facing the table
    const z = s * 0.62; iron(m, 0.4)
    for (const x of [-0.19, 0.19]) { tube(m, [[x, 0, z - s * 0.17], [x, 0.45, z - s * 0.15]], 0.011, 5); tube(m, [[x, 0, z + s * 0.2], [x, 0.45, z + s * 0.17], [x * 0.95, 0.86, z + s * 0.24]], 0.011, 5) }
    tube(m, [[-0.18, 0.86, z + s * 0.24], [0, 0.89, z + s * 0.25], [0.18, 0.86, z + s * 0.24]], 0.011, 5)
    m.tint(0.33, 0.2, 0.09, matte(0.5)); for (let i = 0; i < 5; i++) m.box(-0.2, 0.45, z - 0.18 + i * 0.075, 0.2, 0.465, z - 0.12 + i * 0.075, ''); for (let i = 0; i < 2; i++) m.box(-0.18, 0.64 + i * 0.1, z + s * 0.205 - 0.008, 0.18, 0.7 + i * 0.1, z + s * 0.205 + 0.008, '')
  }
  return m
}
export function cone(): Mesher {
  const m = new Mesher(); m.tint(0.85, 0.13, 0.015, matte(0.5)); m.box(-0.18, 0, -0.18, 0.18, 0.035, 0.18)
  lathe(m, [[0.14, 0.035], [0.105, 0.26]], 16); m.tint(0.8, 0.79, 0.75, matte(0.35)); lathe(m, [[0.105, 0.26], [0.075, 0.45]], 16); m.tint(0.85, 0.13, 0.015, matte(0.5)); lathe(m, [[0.075, 0.45], [0.036, 0.7], [0.0, 0.7]], 16)
  return m
}
export function barrel(): Mesher {
  const m = new Mesher(); m.tint(0.03, 0.1, 0.26, matte(0.4))
  lathe(m, [[0.29, 0], [0.3, 0.02], [0.285, 0.05], [0.285, 0.28], [0.3, 0.3], [0.285, 0.32], [0.285, 0.6], [0.3, 0.62], [0.285, 0.64], [0.285, 0.88], [0.3, 0.9], [0.295, 0.92], [0.275, 0.92], [0.272, 0.9], [0, 0.9]], 18)
  steel(m, 0.6); m.cyl(0.16, 0.05, 0.9, 0.925, 0.04, 0.04, 10)
  return m
}
export function tyreStack(lod: 0 | 1 | 2): Mesher {
  const m = new Mesher(), n = 5, h = 0.2, r = 0.345
  for (let i = 0; i < n; i++) {
    const y = i * h, white = i === n - 1 || i === 2
    if (white) m.tint(0.62, 0.61, 0.58, matte(0.55)); else m.tint(0.011, 0.011, 0.012, matte(0.75))
    if (lod === 2) { m.cyl(0, 0, y, y + h, r * 0.97, r * 0.97, 6, i === n - 1 ? 't' : ''); continue }
    lathe(m, lod ? [[r * 0.86, y], [r, y + h * 0.3], [r, y + h * 0.7], [r * 0.86, y + h]] : [[r * 0.6, y + 0.03], [r * 0.7, y + 0.004], [r * 0.88, y + 0.008], [r * 0.985, y + 0.045], [r, y + h / 2], [r * 0.985, y + h - 0.045], [r * 0.88, y + h - 0.008], [r * 0.7, y + h - 0.004], [r * 0.6, y + h - 0.03]], lod ? 10 : 18)
  }
  m.tint(0.004, 0.004, 0.004, matte(0.95)); m.cyl(0, 0, 0.5, n * h - (lod ? 0.005 : 0.05), r * 0.62, r * 0.62, lod ? 6 : 12)
  return m
}
export function signPost(): Mesher { const m = new Mesher(); steel(m, 1.2, 0.38); m.cyl(0, 0, 0, 2.6, 0.032, 0.032, 8); m.tint(0.2, 0.2, 0.2, matte(0.8)); m.cyl(0, 0, 0, 0.03, 0.12, 0.1, 8); steel(m, 0.8); m.box(-0.05, 2.02, -0.036, 0.05, 2.06, 0.04); m.box(-0.05, 2.42, -0.036, 0.05, 2.46, 0.04); return m }
/** Plate facing +Z; uv 0..1 inside one atlas cell. */
export function signPlate(): Mesher { const m = new Mesher(), s = 0.4, y = 2.24; m.tint(1, 1, 1, 1); m.quad(-s, y - s, 0.045, s, y - s, 0.045, s, y + s, 0.045, -s, y + s, 0.045, 0, 0, 1, 1); m.quad(s, y - s, 0.04, -s, y - s, 0.04, -s, y + s, 0.04, s, y + s, 0.04, 1, 0, 2, 1); return m }

/* ───────── traffic lights: pole, mast of unit length along -X, heads ───────── */
export const MAST_Y = 5.75
export function signalPole(): Mesher {
  const m = new Mesher(); m.tint(0.045, 0.048, 0.05, metal(0.5))
  m.cyl(0, 0, 0, 0.06, 0.24, 0.24, 14); lathe(m, [[0.16, 0.06], [0.155, 0.95], [0.11, 1.02], [0.095, 5.6], [0.09, MAST_Y + 0.25], [0, MAST_Y + 0.28]], 14)
  m.tint(0.62, 0.4, 0.02, matte(0.45)); m.box(-0.07, 1.0, 0.1, 0.07, 1.22, 0.19); m.tint(0.5, 0.5, 0.5, metal(0.3)); m.cyl(0, 0.19, 1.09, 1.13, 0.028, 0.028, 8)
  return m
}
export function signalMast(): Mesher { const m = new Mesher(); m.tint(0.045, 0.048, 0.05, metal(0.5)); m.bar(0, MAST_Y, 0, -1, MAST_Y + 0.12, 0, 0.075, 10, 0.05); return m }
/** Three-lamp head, centre at the origin, facing +Z. Lens colours are handled by the signal material through alpha = 0.1 red, 0.2 amber, 0.3 green. */
export function signalHead(lod: 0 | 1): { body: Mesher; lens: Mesher } {
  const b = new Mesher(), l = new Mesher()
  b.tint(0.006, 0.006, 0.007, matte(0.55)); b.box(-0.17, -0.52, -0.12, 0.17, 0.52, 0.08, '')
  b.tint(0.01, 0.01, 0.011, matte(0.7)); b.box(-0.27, -0.62, -0.03, 0.27, 0.62, -0.015, '')
  if (!lod) { b.tint(0.62, 0.61, 0.57, matte(0.4)); for (const [x0, x1, y0, y1] of [[-0.275, -0.25, -0.625, 0.625], [0.25, 0.275, -0.625, 0.625], [-0.275, 0.275, -0.625, -0.6], [-0.275, 0.275, 0.6, 0.625]]) b.box(x0, y0, -0.034, x1, y1, -0.012, '') }
  for (let i = 0; i < 3; i++) {
    const y = 0.335 - i * 0.335, seg = lod ? 8 : 20, r = 0.135
    l.tint(1, 1, 1, 0.1 + i * 0.1)
    const c = l.vert(0, y, 0.1, 0, 0, 1, 0, 0), k = l.verts
    for (let j = 0; j <= seg; j++) { const a = (j / seg) * 6.2832; l.vert(Math.cos(a) * r, y + Math.sin(a) * r, 0.086, Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.95, Math.cos(a), Math.sin(a)) }
    for (let j = 0; j < seg; j++) l.face(c, k + j, k + j + 1)
    if (!lod) { // visor: open-bottomed hood
      b.tint(0.006, 0.006, 0.007, matte(0.6)); const n = 14, q = 0.15
      for (let j = 0; j < n; j++) { const a = -0.45 + ((Math.PI + 0.9) * j) / n, d = -0.45 + ((Math.PI + 0.9) * (j + 1)) / n, z = (t: number) => 0.08 + 0.2 * (0.35 + 0.65 * Math.max(0, Math.sin(t))); for (const [p, w] of [[a, d], [d, a]]) b.quad(Math.cos(p) * q, y + Math.sin(p) * q, 0.08, Math.cos(w) * q, y + Math.sin(w) * q, 0.08, Math.cos(w) * q, y + Math.sin(w) * q, z(w), Math.cos(p) * q, y + Math.sin(p) * q, z(p)) }
    }
  }
  return { body: b, lens: l }
}
/** Two-lamp pedestrian head facing +Z: alpha 0.5 standing figure, 0.6 walking figure; uv spans each lamp. */
export function walkHead(): { body: Mesher; lens: Mesher } {
  const b = new Mesher(), l = new Mesher()
  b.tint(0.006, 0.006, 0.007, matte(0.55)); b.box(-0.13, -0.25, -0.1, 0.13, 0.25, 0.06, ''); b.box(-0.13, 0.23, 0.06, 0.13, 0.245, 0.16, ''); b.box(-0.13, -0.01, 0.06, 0.13, 0.005, 0.16, '')
  for (let i = 0; i < 2; i++) { const y = 0.12 - i * 0.24; l.tint(1, 1, 1, 0.5 + i * 0.1); l.quad(-0.1, y - 0.1, 0.064, 0.1, y - 0.1, 0.064, 0.1, y + 0.1, 0.064, -0.1, y + 0.1, 0.064, -1, -1, 1, 1) }
  return { body: b, lens: l }
}
