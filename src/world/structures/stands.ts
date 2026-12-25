import * as THREE from 'three'
import { budget } from '@/core/budget'
import { STANDS, STAND_BASE, STAND_ROW_DEPTH as D, STAND_ROW_RISE as R, STAND_SEAT_W, seatPosition, seatsPerRow, terrainHeight, type Stand } from '../layout'
import { Mesher } from '../kit/mesher'
import { matte, metal, nightGlow, solid, textured } from '../kit/solid'
import { brandMaterial, brandUv } from './brands'

/** Seat shell with its feet-level origin where seatPosition() puts it; the sitter faces +Z. */
function seat(lod: 0 | 1 | 2): THREE.BufferGeometry {
  const m = new Mesher(); m.tint(1, 1, 1, matte(0.42))
  // thousands of seats at once on a phone: a cushion and a backrest, nothing else
  if (lod === 2) { m.quad(-0.22, 0.44, 0, 0.22, 0.44, 0, 0.22, 0.44, -0.4, -0.22, 0.44, -0.4); m.quad(-0.22, 0.44, -0.38, 0.22, 0.44, -0.38, 0.22, 0.8, -0.44, -0.22, 0.8, -0.44) } else if (lod) { m.box(-0.22, 0.36, -0.4, 0.22, 0.44, 0, 'bk'); m.box(-0.22, 0.44, -0.44, 0.22, 0.8, -0.38, 'b') } else {
    const P: [number, number][] = [[0.42, 0.02], [0.445, -0.02], [0.425, -0.12], [0.42, -0.3], [0.46, -0.37], [0.6, -0.4], [0.8, -0.44], [0.82, -0.455]]
    for (let i = 0; i + 1 < P.length; i++) { const [y0, z0] = P[i], [y1, z1] = P[i + 1]; for (const s of [-1, 0, 1]) { const x0 = s * 0.147 - 0.0735, x1 = x0 + 0.147, l = s < 0 ? 0.03 : 0, r = s > 0 ? 0.03 : 0, up = z0 > -0.35 ? 1 : 0; m.quad(x0, y0 + l * up, z0 + l * (1 - up), x1, y0 + r * up, z0 + r * (1 - up), x1, y1 + r * up, z1 + r * (1 - up), x0, y1 + l * up, z1 + l * (1 - up)) } }
    m.quad(0.22, 0.4, -0.36, -0.22, 0.4, -0.36, -0.22, 0.8, -0.47, 0.22, 0.8, -0.47); m.tint(0.25, 0.25, 0.25, matte(0.7)); m.box(-0.03, 0, -0.3, 0.03, 0.42, -0.24)
  }
  return m.build()
}
const BANDS = ['#0f3d6e', '#d8d6cf', '#e2541b', '#d8d6cf', '#0f3d6e'].map((c) => new THREE.Color(c))

function structure(s: Stand, concrete: Mesher, steel: Mesher, panel: Mesher, brand: Mesher, glow: Mesher) {
  const g = terrainHeight(s.x, s.z), L = s.length / 2, back = -(s.rows - 1) * D - 0.95, top = STAND_BASE + (s.rows - 1) * R, roofed = s.rows >= 12
  for (const m of [concrete, steel, panel, brand, glow]) m.frame(s.x, g, s.z, s.yaw)
  // terraces: tread and riser per row
  concrete.tint(0.78, 0.77, 0.74, 0.7)
  for (let r = 0; r < s.rows; r++) { const y = STAND_BASE + r * R, z = -r * D + 0.42, z1 = r + 1 < s.rows ? z - D : back; concrete.quad(-L, y, z, L, y, z, L, y, z1, -L, y, z1, 0, 0, s.length, D); concrete.quad(-L, r ? y - R : 0, z, L, r ? y - R : 0, z, L, y, z, -L, y, z, 0, 0, s.length, r ? R : STAND_BASE) }
  // front walkway wall and rail
  concrete.box(-L, 0, 0.42, L, STAND_BASE, 1.0, 'bk'); steel.tint(0.5, 0.5, 0.52, metal(0.35)); for (let x = -L; x <= L + 0.01; x += 2) steel.bar(x, STAND_BASE, 0.95, x, STAND_BASE + 1.05, 0.95, 0.022, 6); for (const y of [0.55, 1.05]) steel.bar(-L, STAND_BASE + y, 0.95, L, STAND_BASE + y, 0.95, 0.024, 6)
  // stairs in the end aisles, half steps
  concrete.tint(0.9, 0.86, 0.6, 0.8); for (const e of [-1, 1]) for (let r = 0; r + 1 < s.rows; r++) { const y = STAND_BASE + r * R, z = -r * D + 0.42 - D, x = e * (L - 0.5); concrete.box(x - 0.45, y, z, x + 0.45, y + R / 2, z + 0.3, 'bk') }
  // sides: stepped cladding, then open steel under the rake
  panel.tint(0.86, 0.86, 0.88, 0.85)
  for (const e of [-1, 1]) for (let r = 0; r < s.rows; r++) { const y = STAND_BASE + r * R, z0 = -r * D + 0.42, z1 = r + 1 < s.rows ? z0 - D : back, x = e * L; e > 0 ? panel.quad(x, 0, z0, x, 0, z1, x, y, z1, x, y, z0, z0, 0, z1, y) : panel.quad(x, 0, z1, x, 0, z0, x, y, z0, x, y, z1, z1, 0, z0, y); steel.tint(0.5, 0.5, 0.52, metal(0.35)); steel.bar(x, y + 1.0, z0 - 0.2, x, y + 1.0 + (r + 1 < s.rows ? R : 0), z1 - 0.2, 0.022, 5); steel.bar(x, y, z0 - 0.4, x, y + 1.0, z0 - 0.4, 0.018, 5) }
  // back wall with vomitories
  const h = top + (roofed ? 1.2 : 1.3); panel.tint(0.75, 0.77, 0.8, 0.8)
  const bays = Math.round(s.length / 8), bw = s.length / bays
  for (let i = 0; i < bays; i++) { const x0 = -L + i * bw, x1 = x0 + bw, door = i % 2 === 1; panel.quad(x1, door ? 2.6 : 0, back, x0, door ? 2.6 : 0, back, x0, h, back, x1, h, back, x1, door ? 2.6 : 0, x0, h); if (door) { panel.quad(x0 + 1.4, 0, back, x0, 0, back, x0, 2.6, back, x0 + 1.4, 2.6, back, x0, 0, x0 + 1.4, 2.6); panel.quad(x1, 0, back, x1 - 1.4, 0, back, x1 - 1.4, 2.6, back, x1, 2.6, back, x0, 0, x0 + 1.4, 2.6); concrete.tint(0.02, 0.02, 0.02, 1); concrete.quad(x1 - 1.4, 0, back + 0.5, x0 + 1.4, 0, back + 0.5, x0 + 1.4, 2.6, back + 0.5, x1 - 1.4, 2.6, back + 0.5) } }
  concrete.tint(0.5, 0.5, 0.5, 0.8); panel.quad(-L, h - 1.2 - 0.02, back + 0.02, L, h - 1.2 - 0.02, back + 0.02, L, h, back + 0.02, -L, h, back + 0.02, 0, 0, s.length, 1.2)
  steel.tint(0.16, 0.17, 0.18, metal(0.5)); for (let i = 0; i <= bays; i++) { const x = -L + i * bw; steel.box(x - 0.14, 0, back - 0.32, x + 0.14, roofed ? top + 6.2 : h + 0.1, back - 0.02) }
  // sponsor strip on the front wall and along the back
  const n = Math.max(1, Math.floor(s.length / 8.4)), w = s.length / n
  for (let i = 0; i < n; i++) { const [u0, v0, u1, v1] = brandUv(s.id * 3 + i * 7), x0 = -L + i * w + 0.05, x1 = x0 + w - 0.1; brand.tint(1, 1, 1, 0.9); brand.quad(x0, 0.06, 1.012, x1, 0.06, 1.012, x1, STAND_BASE - 0.04, 1.012, x0, STAND_BASE - 0.04, 1.012, u0, v0, u1, v1) }
  for (let i = 0; i < bays; i += 2) { const [u0, v0, u1, v1] = brandUv(s.id * 5 + i * 3 + 2), x0 = -L + i * bw + 0.4; brand.quad(x0 + bw - 0.8, h - 2.1, back - 0.03, x0, h - 2.1, back - 0.03, x0, h - 1.2, back - 0.03, x0 + bw - 0.8, h - 1.2, back - 0.03, u0, v0, u1, v1) }
  for (const e of [-1, 1]) { const x = e * L, z = -(s.rows - 1) * D + 0.42; e > 0 ? panel.quad(x, top, z - 0.5, x, top, back, x, h, back, x, h, z - 0.5, 0, 0, 0.9, h - top) : panel.quad(x, top, back, x, top, z - 0.5, x, h, z - 0.5, x, h, back, 0, 0, 0.9, h - top) }
  if (!roofed) return
  // cantilever roof: raking girders over the back columns, deck, fascia with the event name, lights underneath
  const yb = top + 5.1, yf = top + 6.6, zf = 1.6, zb = back - 0.4
  for (let i = 0; i <= bays; i++) { const x = -L + i * bw; steel.tint(0.62, 0.62, 0.63, metal(0.4)); const at = (t: number, o: number): [number, number, number] => [x, yb + (yf - yb) * t - o, zb + (zf - zb) * t]; steel.bar(...at(0, 0.05), ...at(1, 0.05), 0.09, 6); steel.bar(...at(0, 1.1), ...at(0.97, 0.2), 0.07, 6); for (let k = 0; k < 8; k++) steel.bar(...at(k / 8, 0.05), ...at((k + 0.5) / 8, 1.1 - 0.9 * ((k + 0.5) / 7.76)), 0.035, 5); steel.bar(x, top + 1.2, back - 0.2, x, yb + 0.1, zb - 1.6, 0.05, 6); steel.bar(...at(0, 0), x, yb, zb - 1.6, 0.06, 6) }
  panel.tint(0.92, 0.92, 0.93, 0.8); panel.quad(-L - 0.6, yf + 0.16, zf, L + 0.6, yf + 0.16, zf, L + 0.6, yb + 0.16, zb - 0.6, -L - 0.6, yb + 0.16, zb - 0.6, 0, 0, s.length, 14); panel.quad(L + 0.6, yf + 0.06, zf, -L - 0.6, yf + 0.06, zf, -L - 0.6, yb + 0.06, zb - 0.6, L + 0.6, yb + 0.06, zb - 0.6, 0, 0, s.length, 14)
  const m = Math.floor(s.length / 9), q = s.length / m
  for (let i = 0; i < m; i++) { const [u0, v0, u1, v1] = brandUv(i % 2 ? s.id + i * 3 : 0), x0 = -L + i * q; brand.tint(1, 1, 1, 0.9); brand.quad(x0, yf - 0.95, zf + 0.03, x0 + q, yf - 0.95, zf + 0.03, x0 + q, yf + 0.18, zf + 0.03, x0, yf + 0.18, zf + 0.03, u0, v0, u1, v1) }
  steel.tint(0.3, 0.3, 0.31, metal(0.5)); steel.box(-L - 0.6, yf - 0.98, zf - 0.02, L + 0.6, yf + 0.2, zf + 0.02, 'f')
  for (const t of [0.35, 0.75]) for (let i = 0; i < bays; i++) { const x = -L + (i + 0.5) * bw, y = yb + (yf - yb) * t - 0.02, z = zb + (zf - zb) * t; glow.tint(1, 0.9, 0.76, 0.55); glow.quad(x - 1.3, y, z - 0.08, x + 1.3, y, z - 0.08, x + 1.3, y, z + 0.08, x - 1.3, y, z + 0.08) }
}

export function createStands() {
  const group = new THREE.Group(); group.name = 'stands'
  const concrete = textured('concrete', { flat: '#a8a49d' }), panel = textured('metal_panel', { flat: '#a0a3a5', res: '2k' })
  // harbour stands share meshes; each park stand is its own cluster
  const sets: Stand[][] = [STANDS.filter((s) => s.rows >= 12), ...STANDS.filter((s) => s.rows < 12).map((s) => [s])]
  for (const list of sets) {
    const M = [new Mesher(), new Mesher(), new Mesher(), new Mesher(), new Mesher()] as const
    for (const s of list) structure(s, ...M)
    ;[concrete, solid(), panel, brandMaterial(), nightGlow()].forEach((mat, i) => { if (M[i].empty) return; const o = new THREE.Mesh(M[i].build(), mat); o.castShadow = i !== 4; o.receiveShadow = true; o.matrixAutoUpdate = false; group.add(o) })
  }
  const plain = budget().plainSeats, near = seat(plain ? 1 : 0), far = seat(plain ? 2 : 1), mat = solid(), seats: { a: THREE.InstancedMesh; b: THREE.InstancedMesh; s: Stand }[] = []
  const q = new THREE.Quaternion(), m4 = new THREE.Matrix4(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), c = new THREE.Color()
  for (const s of STANDS) {
    const per = seatsPerRow(s), n = per * s.rows, a = new THREE.InstancedMesh(near, mat, n), b = new THREE.InstancedMesh(far, mat, n); let i = 0
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, s.yaw)
    for (let r = 0; r < s.rows; r++) for (let k = 0; k < per; k++, i++) { p.fromArray(seatPosition(s, r, k)); a.setMatrixAt(i, m4.compose(p, q, one)); const t = (k * STAND_SEAT_W) / s.length + r * 0.012, w = ((r * 7919 + k * 104729) % 97) / 97; c.copy(BANDS[Math.floor(t * 5) % 5]).multiplyScalar(0.82 + w * 0.26); a.setColorAt(i, c) }
    b.instanceMatrix = a.instanceMatrix; b.instanceColor = a.instanceColor; a.computeBoundingSphere(); b.boundingSphere = a.boundingSphere
    for (const o of [a, b]) { o.receiveShadow = true; o.matrixAutoUpdate = false; group.add(o) }
    seats.push({ a, b, s })
  }
  return {
    group,
    update(cam: THREE.Vector3) { for (const o of seats) { const c = Math.cos(o.s.yaw), n = Math.sin(o.s.yaw), dx = cam.x - o.s.x, dz = cam.z - o.s.z, lx = Math.max(0, Math.abs(dx * c - dz * n) - o.s.length / 2), lz = dx * n + dz * c, d = Math.hypot(lx, Math.max(0, lz, -lz - o.s.rows * D), Math.max(0, cam.y - 12)); o.a.visible = d < 16; o.b.visible = d >= 16 && d < 520 } },
    dispose() { group.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose() }) },
  }
}
