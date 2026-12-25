/** Fallback people with the same attributes and pivots as people.glb, so the game never depends on that file loading. */
import * as THREE from 'three'
import type { Pivots } from './assets'

type V3 = [number, number, number]
interface Ring { c: V3; rx: number; rz: number }

export function standinPerson(variant: number, lod: 0 | 1): { geometry: THREE.BufferGeometry; pivots: Pivots } {
  const h = [1.78, 1.68, 1.84, 1.74, 1.64, 1.8][variant] / 1.76, w = [1, 0.9, 1.12, 1, 0.88, 1.14][variant]
  const seg = lod ? 5 : 12
  const pos: number[] = [], part: number[] = [], region: number[] = [], index: number[] = []
  const loft = (body: Ring[], p: number, reg: number | ((i: number) => number)) => {
    const point = (r: Ring): Ring => ({ c: r.c, rx: 0.001, rz: 0.001 })
    if (lod && body.length > 3) body = body.filter((_, i) => i === 0 || i === body.length - 1 || i % 2 === 0)
    const rings = [point(body[0]), ...body, point(body[body.length - 1])]
    rings.forEach((r, i) => {
      const base = pos.length / 3
      for (let k = 0; k < seg; k++) {
        const a = (k / seg) * Math.PI * 2
        pos.push((r.c[0] + Math.cos(a) * r.rx) * w, r.c[1] * h, r.c[2] + Math.sin(a) * r.rz)
        part.push(p); region.push(typeof reg === 'number' ? reg : reg(Math.min(Math.max(i - 1, 0), body.length - 1)))
      }
      const up = body[body.length - 1].c[1] > body[0].c[1]
      if (i + 1 < rings.length) for (let k = 0; k < seg; k++) {
        const q = base + ((k + 1) % seg), o = base + k
        up ? index.push(o, o + seg, q, q, o + seg, q + seg) : index.push(o, q, o + seg, q, q + seg, o + seg)
      }
    })
  }
  const limb = (a: V3, b: V3, r0: number, r1: number, p: number, reg: number | ((i: number) => number), n = lod ? 1 : 6) =>
    loft(Array.from({ length: n + 1 }, (_, i) => { const t = i / n, r = (r0 + (r1 - r0) * t) * (i === 0 || i === n ? 0.82 : 1); return { c: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] as V3, rx: r, rz: r * 1.08 } }), p, reg)

  loft([{ c: [0, 0.86, 0], rx: 0.13, rz: 0.1 }, { c: [0, 0.95, 0], rx: 0.17, rz: 0.12 }, { c: [0, 1.1, 0], rx: 0.145, rz: 0.105 }, { c: [0, 1.28, 0.01], rx: 0.175, rz: 0.12 }, { c: [0, 1.42, 0], rx: 0.17, rz: 0.1 }, { c: [0, 1.49, -0.005], rx: 0.07, rz: 0.065 }], 0, (i) => (i < 2 ? 3 : 2))
  limb([0, 1.46, 0], [0, 1.56, 0.012], 0.052, 0.05, 1, 0, 2)
  loft([[1.52, 0.045, 0.055], [1.56, 0.07, 0.085], [1.63, 0.078, 0.1], [1.69, 0.076, 0.098], [1.74, 0.055, 0.07], [1.765, 0.02, 0.03]].map(([y, rx, rz]) => ({ c: [0, y, 0.015] as V3, rx, rz })), 1, 0)
  loft([[1.6, 0.074, 0.075, -0.022], [1.67, 0.086, 0.095, -0.008], [1.73, 0.076, 0.09, 0.002], [1.775, 0.045, 0.055, 0.005], [1.785, 0.01, 0.01, 0.005]].map(([y, rx, rz, z]) => ({ c: [0, y, z] as V3, rx, rz })), 1, 1)
  for (const sd of [1, -1]) {
    const L = sd > 0
    limb([0.185 * sd, 1.43, 0], [0.245 * sd, 1.16, 0], 0.056, 0.042, L ? 2 : 4, 2)
    limb([0.245 * sd, 1.16, 0], [0.29 * sd, 0.86, 0.02], 0.041, 0.028, L ? 3 : 5, variant % 2 ? 2 : 0)
    limb([0.29 * sd, 0.88, 0.02], [0.3 * sd, 0.77, 0.035], 0.036, 0.024, L ? 3 : 5, 0, 2)
    limb([0.09 * sd, 0.92, 0], [0.095 * sd, 0.5, 0.01], 0.088, 0.058, L ? 6 : 8, 3)
    limb([0.095 * sd, 0.5, 0.01], [0.1 * sd, 0.07, -0.01], 0.057, 0.04, L ? 7 : 9, variant % 3 === 1 ? 0 : 3)
    loft([{ c: [0.1 * sd, 0, 0.05], rx: 0.045, rz: 0.13 }, { c: [0.1 * sd, 0.05, 0.05], rx: 0.045, rz: 0.13 }, { c: [0.1 * sd, 0.1, -0.005], rx: 0.036, rz: 0.055 }], L ? 7 : 9, 4)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('_part', new THREE.Float32BufferAttribute(part, 1))
  g.setAttribute('_region', new THREE.Float32BufferAttribute(region, 1))
  g.setIndex(index)
  g.computeVertexNormals()
  const s = (x: number, y: number, z: number): V3 => [x * w, y * h, z]
  return {
    geometry: g,
    pivots: {
      neck: s(0, 1.49, 0), shoulderL: s(0.185, 1.42, 0), elbowL: s(0.245, 1.16, 0), shoulderR: s(-0.185, 1.42, 0), elbowR: s(-0.245, 1.16, 0),
      hipL: s(0.09, 0.92, 0), kneeL: s(0.095, 0.5, 0.01), hipR: s(-0.09, 0.92, 0), kneeR: s(-0.095, 0.5, 0.01),
    },
  }
}
