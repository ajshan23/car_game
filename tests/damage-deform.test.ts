import { describe, expect, it } from 'vitest'
import { deform, softness, type Dent, type Shape, type Skin } from '../src/damage/deform'

const S: Shape = { length: 4.57, width: 1.93, height: 1.2, wheelbase: 2.67, front: 2.365 }
/** A car-sized box sampled every 6 cm, normals outwards. */
function box(): Skin {
  const p: number[] = [], n: number[] = [], W = S.width / 2, zf = S.front, zr = zf - S.length, step = 0.06
  const face = (f: (u: number, v: number) => [number, number, number], nm: [number, number, number], a: number, b: number) => { for (let u = 0; u <= a; u += step) for (let v = 0; v <= b; v += step) { p.push(...f(u, v)); n.push(...nm) } }
  for (const s of [1, -1]) face((u, v) => [s * W, 0.12 + v, zr + u], [s, 0, 0], S.length, 1.05)
  // columns placed symmetrically about the centreline
  const xs = Array.from({ length: 33 }, (_, i) => (i / 32) * 2 * W - W)
  for (const x of xs) { for (let v = 0; v <= 1.05; v += step) { p.push(x, 0.12 + v, zf); n.push(0, 0, 1); p.push(x, 0.12 + v, zr); n.push(0, 0, -1) } for (let u = 0; u <= S.length; u += step) { p.push(x, S.height, zr + u); n.push(0, 1, 0) } }
  const rest = new Float32Array(p), restN = new Float32Array(n)
  return { rest, restN, pos: rest.slice(), nrm: restN.slice(), dmg: new Uint8Array((p.length / 3) * 4) }
}
const front = (depth: number, x = 0): Dent => ({ x, y: 0.5, z: S.front, nx: 0, ny: 0, nz: -1, depth, radius: 1, zone: 0, seed: 3 })
const side = (s: number, z: number): Dent => ({ x: (s * S.width) / 2, y: 0.5, z, nx: -s, ny: 0, nz: 0, depth: 0.28, radius: 0.8, zone: s > 0 ? 2 : 3, seed: 3 })
const n = (k: Skin) => k.rest.length / 3
const moved = (k: Skin, i: number) => Math.hypot(k.pos[i * 3] - k.rest[i * 3], k.pos[i * 3 + 1] - k.rest[i * 3 + 1], k.pos[i * 3 + 2] - k.rest[i * 3 + 2])
const mean = (k: Skin, pick: (x: number, y: number, z: number) => boolean) => { let s = 0, c = 0; for (let i = 0; i < n(k); i++) if (pick(k.rest[i * 3], k.rest[i * 3 + 1], k.rest[i * 3 + 2])) { s += moved(k, i); c++ } return s / c }

describe('mesh deformation', () => {
  it('a frontal crash crushes the nose and leaves cabin and tail alone', () => {
    const k = box(); deform(k, 0, n(k), front(0.6), S)
    expect(mean(k, (x, y, z) => z > 2.3 && Math.abs(x) < 0.6 && y < 0.9)).toBeGreaterThan(0.45)
    expect(mean(k, (_x, _y, z) => z < 0.6)).toBeLessThan(0.02)
    expect(mean(k, (_x, _y, z) => z < 0)).toBe(0)
  })
  it('front, side, rear and roof leave different wrecks', () => {
    const zones: [string, Dent][] = [['front', front(0.5)], ['rear', { ...front(0.5), z: S.front - S.length, nz: 1, zone: 1 }], ['side', side(1, 0.4)], ['roof', { x: 0, y: S.height, z: 0, nx: 0, ny: -1, nz: 0, depth: 0.25, radius: 0.9, zone: 4, seed: 1 }]]
    const centre = zones.map(([, d]) => { const k = box(); deform(k, 0, n(k), d, S); let x = 0, y = 0, z = 0, w = 0; for (let i = 0; i < n(k); i++) { const m = moved(k, i); x += k.rest[i * 3] * m; y += k.rest[i * 3 + 1] * m; z += k.rest[i * 3 + 2] * m; w += m } return [x / w, y / w, z / w] })
    expect(centre[0][2]).toBeGreaterThan(1.2); expect(centre[1][2]).toBeLessThan(-1); expect(centre[2][0]).toBeGreaterThan(0.6); expect(centre[3][1]).toBeGreaterThan(1)
  })
  it('mirrored blows give mirrored folds', () => {
    const pick = (k: Skin, x: number, y: number, z: number) => { let b = -1, d = 1e9; for (let i = 0; i < n(k); i++) { const q = Math.hypot(k.rest[i * 3] - x, k.rest[i * 3 + 1] - y, k.rest[i * 3 + 2] - z); if (q < d) { d = q; b = i } } return b }
    const a = box(), b = box(); deform(a, 0, n(a), front(0.4, 0.5), S); deform(b, 0, n(b), front(0.4, -0.5), S)
    deform(a, 0, n(a), side(1, 0.6), S); deform(b, 0, n(b), side(-1, 0.6), S)
    for (const [x, y, z] of [[0.6, 0.5, S.front], [0.3, S.height, 1.9], [S.width / 2, 0.6, 0.7], [S.width / 2, 0.4, 1.4]]) {
      const i = pick(a, x, y, z), j = pick(b, -a.rest[i * 3], a.rest[i * 3 + 1], a.rest[i * 3 + 2])
      expect(a.pos[i * 3]).toBeCloseTo(-b.pos[j * 3], 5); expect(a.pos[i * 3 + 1]).toBeCloseTo(b.pos[j * 3 + 1], 5); expect(a.pos[i * 3 + 2]).toBeCloseTo(b.pos[j * 3 + 2], 5)
    }
  })
  it('damage accumulates but has a limit, and normals stay unit length', () => {
    const k = box(); let last = 0
    for (let i = 0; i < 12; i++) { deform(k, 0, n(k), front(0.3), S); const m = mean(k, (x, y, z) => z > 2.3 && Math.abs(x) < 0.5 && y < 0.9); expect(m).toBeGreaterThanOrEqual(last - 1e-3); last = m }
    for (let i = 0; i < n(k); i++) { expect(moved(k, i)).toBeLessThan(0.95); expect(Math.hypot(k.nrm[i * 3], k.nrm[i * 3 + 1], k.nrm[i * 3 + 2])).toBeCloseTo(1, 4) }
  })
  it('the cell is stiffer than the nose, the sill stiffer than the door', () => {
    expect(softness(S, 0, 0, 0.6, 0)).toBeLessThan(softness(S, 0, 0, 0.6, 2) * 0.2)
    expect(softness(S, 2, 0.9, 0.15, 0)).toBeLessThan(softness(S, 2, 0.9, 0.5, 0) * 0.6)
  })
})
