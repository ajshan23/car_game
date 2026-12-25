/** Bus shelters, clock tower, fountains, sea wall, pier, boats, hedges and the backdrop city past the eastern edge. */
import * as THREE from 'three'
import { mulberry32 } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { LAKE, SEA_LEVEL, SEA_Z, terrainHeight } from '../layout'
import { CLOCK_TOWER, PIER } from '../plan/buildings'
import { BUS_STOPS, FOUNTAINS, HEDGES, SEA_PARAPET } from '../plan/furniture'
import { cityMaterial } from '../city/materials'
import { Mesher } from '../kit/mesher'
import { patch } from '../kit/shader'
import { matte, metal, nightGlow, solid, textured } from '../kit/solid'
import { lathe } from '../props/models'
import { brandMaterial, brandUv } from './brands'
import { waterMaterial } from '../water/material'

const G = 0.15
interface Kit { solid: Mesher; stone: Mesher; concrete: Mesher; glass: Mesher; brand: Mesher; glow: Mesher; tiles: Mesher; hedge: Mesher }

function busStop(k: Kit, b: { x: number; z: number; yaw: number }, i: number) {
  for (const m of [k.solid, k.glass, k.brand, k.glow]) m.frame(b.x, G, b.z, b.yaw)
  const m = k.solid; m.tint(0.07, 0.075, 0.08, metal(0.4))
  for (const x of [-2.2, -0.75, 0.75, 2.2]) m.box(x - 0.035, 0, -0.55, x + 0.035, 2.45, -0.48); for (const x of [-2.2, 2.2]) m.box(x - 0.035, 0, 0.42, x + 0.035, 2.45, 0.49)
  m.box(-2.4, 2.45, -0.72, 2.4, 2.56, 0.85, ''); m.tint(0.45, 0.46, 0.47, metal(0.4)); m.box(-1.9, 0.44, -0.4, 0.9, 0.49, -0.08, ''); for (const x of [-1.7, 0.7]) m.box(x - 0.03, 0, -0.27, x + 0.03, 0.44, -0.21)
  const g = k.glass; g.tint(1); for (const [x0, x1] of [[-2.16, -0.79], [-0.71, 0.71], [0.79, 2.16]]) g.quad(x0, 0.2, -0.515, x1, 0.2, -0.515, x1, 2.3, -0.515, x0, 2.3, -0.515); g.quad(-2.2, 0.2, -0.45, -2.2, 0.2, 0.4, -2.2, 2.3, 0.4, -2.2, 2.3, -0.45)
  // lit poster case closing the far end
  m.tint(0.05, 0.05, 0.055, metal(0.4)); m.box(2.12, 0.35, -0.45, 2.28, 2.3, 0.4, ''); const [u0, v0, u1, v1] = brandUv(i * 3 + 4), mid = (u0 + u1) / 2; k.brand.tint(1, 1, 1, 1)
  for (const [x, s] of [[2.115, -1], [2.285, 1]] as const) s < 0 ? k.brand.quad(x, 0.45, -0.38, x, 0.45, 0.33, x, 2.2, 0.33, x, 2.2, -0.38, u0, v0, mid * 0.4 + u0 * 0.6, v1) : k.brand.quad(x, 0.45, 0.33, x, 0.45, -0.38, x, 2.2, -0.38, x, 2.2, 0.33, mid * 0.4 + u1 * 0.6, v0, u1, v1)
  k.glow.tint(1, 0.94, 0.85, 0.35); k.glow.quad(-2, 2.445, -0.1, 2, 2.445, -0.1, 2, 2.445, 0.02, -2, 2.445, 0.02)
  m.tint(0.5, 0.5, 0.5, metal(0.35)); m.cyl(-2.75, 0.35, 0, 2.7, 0.03, 0.03, 8); m.tint(0.62, 0.4, 0.02, matte(0.4)); m.box(-2.98, 2.15, 0.33, -2.52, 2.68, 0.37, '')
}

const clockFace = () => {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d')!; g.translate(256, 256)
  g.fillStyle = '#efe8d4'; g.beginPath(); g.arc(0, 0, 250, 0, 7); g.fill(); g.strokeStyle = '#22201c'; g.lineWidth = 12; g.beginPath(); g.arc(0, 0, 240, 0, 7); g.stroke(); g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 176, 0, 7); g.stroke()
  g.fillStyle = '#22201c'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 46px Georgia, serif'; ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((t, i) => { g.save(); g.rotate((i / 12) * Math.PI * 2); g.translate(0, -206); g.fillText(t, 0, 0); g.restore() })
  for (let i = 0; i < 60; i++) { g.save(); g.rotate((i / 60) * Math.PI * 2); g.fillRect(-2, -174, 4, i % 5 ? 8 : 16); g.restore() }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t
}
function clockTower(k: Kit, group: THREE.Group) {
  const { x, z, w, h } = CLOCK_TOWER, a = w / 2, s = k.stone; for (const m of [s, k.solid, k.tiles]) m.frame(x, 0, z)
  s.tint(0.98, 0.94, 0.86, 0.7); s.box(-a, 0, -a, a, h - 9, a, 'bt'); s.tint(0.9, 0.86, 0.78, 0.7); for (const y of [4.6, 11.5, 18, h - 9]) s.box(-a - 0.22, y, -a - 0.22, a + 0.22, y + 0.45, a + 0.22, '')
  s.box(-a - 0.35, 0, -a - 0.35, a + 0.35, 1.3, a + 0.35); for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) s.box(sx * a - 0.5, 1.3, sz * a - 0.5, sx * a + 0.5, h - 9, sz * a + 0.5, 'bt')
  // belfry: four piers, arches, cornice, steep pyramid
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) s.box(sx * (a - 0.7) - 0.75, h - 8.6, sz * (a - 0.7) - 0.75, sx * (a - 0.7) + 0.75, h - 3.2, sz * (a - 0.7) + 0.75, 'bt')
  s.box(-a, h - 4.4, -a, a, h - 3.0, a, 't'); s.box(-a - 0.35, h - 3.0, -a - 0.35, a + 0.35, h - 2.4, a + 0.35, '')
  const t = k.tiles; t.tint(0.09, 0.2, 0.17, 1); const e = a + 0.4, y0 = h - 2.4, y1 = h + 7; for (const [ax, az, bx, bz] of [[-e, e, e, e], [e, e, e, -e], [e, -e, -e, -e], [-e, -e, -e, e]]) t.tri(ax, y0, az, bx, y0, bz, 0, y1, 0, [0, 0, 2 * e, 0, e, 10.2])
  const m = k.solid; m.tint(0.5, 0.36, 0.1, metal(0.25)); m.cyl(0, 0, y1 - 0.3, y1 + 2.2, 0.07, 0.03, 8); lathe(m, [[0, y1 + 0.4], [0.24, y1 + 0.65], [0, y1 + 0.9]], 10); m.tint(0.16, 0.11, 0.05, metal(0.45)); lathe(m, [[0.95, h - 7.4], [0.85, h - 7.1], [0.6, h - 6.4], [0.45, h - 5.8], [0.1, h - 5.5], [0.06, h - 4.4]], 16)
  m.tint(0.05, 0.045, 0.04, matte(0.7)); for (let i = 0; i < 4; i++) { m.frame(x, 0, z, (i * Math.PI) / 2); for (const y of [6.4, 13]) { m.box(-0.45, y, a - 0.02, 0.45, y + 2.6, a + 0.02, 'k') } if (i === 0) { m.box(-0.9, G, a - 0.02, 0.9, 3.2, a + 0.03, 'k') } }
  const tex = clockFace(), face = patch(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4 }), { key: 'clock', color: '', surface: 'totalEmissiveRadiance = diffuseColor.rgb * vec3(1., .85, .6) * 1.3 * smoothstep(.2, .5, uNight);' })
  const hands: THREE.Mesh[] = []
  const hand = (l: number, wd: number) => { const q = new Mesher(); q.tint(0.012, 0.011, 0.01, matte(0.5)); q.box(-wd, -l * 0.18, 0, wd, l, 0.03, 'k'); return q.build() }
  const hour = hand(0.95, 0.075), minute = hand(1.5, 0.05), disc = new THREE.CircleGeometry(1.85, 40), faces = new THREE.Group(); group.add(faces)
  for (let i = 0; i < 4; i++) { const g = new THREE.Group(); g.position.set(x, h - 11.6, z); g.rotation.y = (i * Math.PI) / 2; const d = new THREE.Mesh(disc, face); d.position.z = a + 0.06; g.add(d); for (const [geo, zz] of [[hour, 0.08], [minute, 0.12]] as const) { const p = new THREE.Mesh(geo, solid()); p.position.z = a + zz; g.add(p); hands.push(p) } faces.add(g) }
  let last = -1
  return { update(cam: THREE.Vector3) { faces.visible = Math.hypot(cam.x - x, cam.z - z) < 420; const t = runtime.env.time; if (Math.abs(t - last) < 0.004) return; last = t; hands.forEach((o, i) => { o.rotation.z = -(i % 2 ? t % 1 : (t % 12) / 12) * Math.PI * 2 }) }, dispose() { tex.dispose(); face.dispose() } }
}

/** Droplets thrown on parabolas from a ring of nozzles and a centre jet, all in the vertex shader. */
function fountains(k: Kit, group: THREE.Group) {
  const water = new Mesher(), N = 520, pos: number[] = [], seed: number[] = [], r = mulberry32(12)
  for (const f of FOUNTAINS) {
    const s = k.stone; s.frame(f.x, G, f.z); s.tint(0.92, 0.9, 0.86, 0.75); lathe(s, [[f.r + 0.3, 0], [f.r + 0.3, 0.5], [f.r + 0.38, 0.54], [f.r + 0.38, 0.62], [f.r - 0.02, 0.62], [f.r - 0.05, 0.1]], 40); lathe(s, [[0.55, 0], [0.4, 0.3], [0.32, 1.0], [0.5, 1.12], [1.25, 1.35], [1.3, 1.42], [1.2, 1.42], [0.2, 1.25]], 24)
    water.frame(f.x, G + 0.48, f.z); const c = water.vert(0, 0, 0, 0, 1, 0, 0, 0), b = water.verts; for (let i = 0; i <= 40; i++) { const a = (i / 40) * 6.2832; water.vert(Math.cos(a) * f.r, 0, Math.sin(a) * f.r, 0, 1, 0, 0, 0) } for (let i = 0; i < 40; i++) water.face(c, b + i + 1, b + i)
    for (let i = 0; i < N; i++) { pos.push(f.x, G + 0.5, f.z); seed.push(r(), r(), i < N * 0.3 ? 1 : 0, f.r) }
  }
  const pool = waterMaterial({ kind: 'pool' }), surf = new THREE.Mesh(water.build(), pool); surf.matrixAutoUpdate = false; group.add(surf)
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 4))
  const m = new THREE.PointsMaterial({ color: '#dfeaf2', transparent: true, depthWrite: false, size: 0.1 })
  const time = { value: 0 }, lit = { value: 1 }
  m.onBeforeCompile = (s) => {
    s.uniforms.uT = time; s.uniforms.uLit = lit
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aSeed; uniform float uT; varying float vA;').replace('#include <begin_vertex>', `#include <begin_vertex>
{ float jet = aSeed.z, vy = jet > .5 ? 7.2 : 4.4, life = 2. * vy / 9.81 * (jet > .5 ? .86 : .92), t = fract(uT / life + aSeed.x) * life; float noz = floor(aSeed.y * 14.), a = jet > .5 ? aSeed.y * 6.28318 : noz / 14. * 6.28318;
  float rr = jet > .5 ? t * .42 * fract(aSeed.x * 17.3) : aSeed.w * .86 - t * aSeed.w * .8 / life; float spread = (fract(aSeed.y * 311.7) - .5) * .1 * t;
  transformed += vec3(cos(a + spread) * rr, (jet > .5 ? .95 : .05) + vy * t - 4.905 * t * t, sin(a + spread) * rr); vA = .75; }`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vA; uniform float uLit;').replace('#include <color_fragment>', '#include <color_fragment>\n{ float r_ = length(gl_PointCoord - .5) * 2.; diffuseColor.a = vA * smoothstep(1., .2, r_) * .7; diffuseColor.rgb *= uLit; }')
  }
  const p = new THREE.Points(g, m); p.frustumCulled = false; group.add(p)
  return { update(cam: THREE.Vector3, time_: number) { time.value = time_; lit.value = 2.6 - 2.1 * runtime.env.night; p.visible = FOUNTAINS.some((f) => Math.hypot(f.x - cam.x, f.z - cam.z) < 160) }, dispose() { pool.dispose(); m.dispose() } }
}

function quay(k: Kit) {
  const { z, h, t } = SEA_PARAPET, s = k.stone, c = k.concrete
  s.frame(); s.tint(0.86, 0.84, 0.8, 0.65)
  // wall face down to the sea bed, coping, parapet
  s.quad(-2050, -7.5, SEA_Z - 0.28, 1200, -7.5, SEA_Z - 0.28, 1200, 0.15, SEA_Z - 0.5, -2050, 0.15, SEA_Z - 0.5, -2050, -7.5, 1200, 0.15)
  for (let x = -500; x < 500; x += 20) {
    s.tint(0.9, 0.88, 0.84, 0.75); s.box(x, G - 0.02, z - t / 2, x + 20, h - 0.12, z + t / 2, 'btlr'); c.frame(); c.tint(0.9, 0.89, 0.86, 0.8); c.box(x, h - 0.12, z - t / 2 - 0.07, x + 19.985, h, z + t / 2 + 0.07, '')
    s.tint(0.8, 0.78, 0.74, 0.7); s.box(x - 0.35, G - 0.02, z - t / 2 - 0.1, x + 0.35, h + 0.12, z + t / 2 + 0.1); k.solid.frame(); k.solid.tint(0.04, 0.042, 0.045, matte(0.5)); lathe(k.solid, [[0.16, G + 0.0], [0.13, G + 0.1], [0.1, G + 0.35], [0.17, G + 0.42], [0.14, G + 0.5], [0, G + 0.52]], 10, x + 10, z - 1.2)
  }
  // promenade band of pale stone with a dark line, laid flush
  k.concrete.frame(); k.concrete.tint(0.95, 0.93, 0.88, 0.8); k.concrete.quad(-446, G + 0.004, 445.0, 500, G + 0.004, 445.0, 500, G + 0.004, 444.2, -446, G + 0.004, 444.2, -446, 0, 500, 0.8)
}
function pier(k: Kit) {
  const m = k.solid.frame(PIER.x, 0, 0), w = PIER.w / 2, r = mulberry32(5), y = PIER.deck
  for (let z = PIER.z0 + 0.6, i = 0; z < PIER.z1; z += 0.62, i++) { const q = 0.75 + r() * 0.35; m.tint(0.23 * q, 0.165 * q, 0.11 * q, matte(0.8)); m.box(-w, y - 0.08, z, w, y + r() * 0.012, z + 0.6, 'b') }
  m.tint(0.12, 0.085, 0.055, matte(0.9)); for (let z = PIER.z0 + 4; z < PIER.z1; z += 8) { for (const x of [-w + 0.8, 0, w - 0.8]) m.cyl(x, z, -7, y - 0.1, 0.24, 0.24, 8, ''); m.box(-w, y - 0.5, z - 0.18, w, y - 0.08, z + 0.18, '') }
  for (const x of [-w + 0.3, w - 0.3]) { for (let z = PIER.z0 + 1; z <= PIER.z1; z += 2.5) { m.tint(0.62, 0.61, 0.58, matte(0.5)); m.box(x - 0.05, y, z - 0.05, x + 0.05, y + 1.1, z + 0.05) } for (const yy of [0.35, 0.7, 1.1]) m.box(x - 0.03, y + yy, PIER.z0 + 1, x + 0.03, y + yy + 0.05, PIER.z1, '') }
  // gate continuing the parapet, pavilion at the head, lamps on the way
  m.tint(0.05, 0.055, 0.06, metal(0.45)); for (let i = 0; i <= 24; i++) m.box(-w + (i / 24) * w * 2 - 0.02, G, SEA_Z - 0.4, -w + (i / 24) * w * 2 + 0.02, 2.1, SEA_Z - 0.36); m.box(-w, 2.05, SEA_Z - 0.42, w, 2.12, SEA_Z - 0.34, '')
  const zc = PIER.z1 - 7; m.tint(0.66, 0.65, 0.61, matte(0.5)); for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283; m.cyl(Math.cos(a) * 4.2, zc + Math.sin(a) * 4.2, y, 3.6, 0.12, 0.1, 10, '') } lathe(m, [[4.8, 3.6], [4.8, 3.85]], 24, 0, zc); m.tint(0.08, 0.2, 0.18, metal(0.5)); lathe(m, [[5.1, 3.85], [3.4, 5.0], [1.5, 5.8], [0.2, 6.6], [0, 7.4]], 24, 0, zc)
  for (let z = PIER.z0 + 14; z < PIER.z1 - 14; z += 18) for (const x of [-w + 0.6, w - 0.6]) { m.tint(0.04, 0.045, 0.05, metal(0.5)); m.cyl(x, z, y, 3.6, 0.05, 0.04, 8); k.glow.frame(PIER.x, 0, 0); k.glow.tint(1, 0.8, 0.55, 0.8); lathe(k.glow, [[0, 3.6], [0.15, 3.7], [0.17, 3.85], [0, 4.0]], 10, x, z) }
}
/** Moored boats; each bobs as one rigid mesh. */
function boats(group: THREE.Group) {
  const yacht = new Mesher(), sail = new Mesher()
  const hull = (m: Mesher, L: number, W: number, H: number, col: [number, number, number]) => { const n = 12, ring = (i: number) => { const t = i / n, z = -L / 2 + t * L, b = Math.pow(Math.sin(Math.min(1, (1 - t) * 1.5 + 0.02) * 1.5708), 0.7) * (t < 0.06 ? 0.86 : 1), sh = H * (1 + 0.35 * t * t); return [[0, -0.55 + 0.25 * t, z], [W * 0.36 * b, -0.35 + 0.2 * t, z], [W * 0.5 * b, 0.25, z], [W * 0.5 * b, sh, z]] as [number, number, number][] }; for (let i = 0; i < n; i++) { const a = ring(i), b = ring(i + 1); for (let j = 0; j < 3; j++) { j < 1 ? m.tint(0.3, 0.02, 0.02, matte(0.4)) : m.tint(...col, matte(0.18)); m.quad(...a[j], ...a[j + 1], ...b[j + 1], ...b[j]); const f = (p: [number, number, number]): [number, number, number] => [-p[0], p[1], p[2]]; m.quad(...f(b[j]), ...f(b[j + 1]), ...f(a[j + 1]), ...f(a[j])) } m.tint(0.42, 0.27, 0.14, matte(0.6)); m.quad(-a[3][0], a[3][1] - 0.05, a[3][2], -b[3][0], b[3][1] - 0.05, b[3][2], b[3][0], b[3][1] - 0.05, b[3][2], a[3][0], a[3][1] - 0.05, a[3][2]); m.tint(0.7, 0.69, 0.66, matte(0.3)) } const s = ring(0); m.tint(...col, matte(0.2)); for (let j = 0; j < 3; j++) m.quad(-s[j][0], s[j][1], s[j][2], -s[j + 1][0], s[j + 1][1], s[j + 1][2], s[j + 1][0], s[j + 1][1], s[j + 1][2], s[j][0], s[j][1], s[j][2]) }
  hull(yacht, 17, 4.6, 1.5, [0.75, 0.75, 0.74]); yacht.tint(0.76, 0.76, 0.75, matte(0.18)); yacht.box(-1.75, 1.5, -5.6, 1.75, 2.7, 2.2); yacht.tint(0.015, 0.02, 0.025, matte(0.06)); yacht.box(-1.78, 1.9, -5.0, 1.78, 2.45, 2.0, ''); yacht.quad(-1.7, 1.55, 3.9, 1.7, 1.55, 3.9, 1.6, 2.7, 2.2, -1.6, 2.7, 2.2); yacht.tint(0.76, 0.76, 0.75, matte(0.18)); yacht.box(-1.85, 2.7, -6.2, 1.85, 2.82, 2.4, ''); yacht.box(-1.2, 2.82, -3.6, 1.2, 3.7, 0.2); yacht.tint(0.015, 0.02, 0.025, matte(0.06)); yacht.box(-1.23, 3.0, -3.2, 1.23, 3.5, 0.24, ''); yacht.tint(0.6, 0.6, 0.6, metal(0.3)); yacht.bar(-0.9, 3.7, -2.4, -0.7, 5.2, -2.8, 0.05, 6); yacht.bar(0.9, 3.7, -2.4, 0.7, 5.2, -2.8, 0.05, 6); yacht.bar(-0.7, 5.2, -2.8, 0.7, 5.2, -2.8, 0.05, 6)
  hull(sail, 11.5, 3.3, 1.05, [0.05, 0.12, 0.26]); sail.tint(0.72, 0.71, 0.68, matte(0.3)); sail.box(-0.95, 1.05, -2.2, 0.95, 1.65, 1.6); sail.tint(0.7, 0.7, 0.71, metal(0.3)); sail.cyl(0, 1.4, 1.0, 15, 0.09, 0.05, 8); sail.bar(0, 2.3, 1.4, 0, 2.2, -4.6, 0.07, 8); sail.tint(0.72, 0.7, 0.64, matte(0.8)); sail.bar(0, 2.5, 1.0, 0, 2.42, -4.4, 0.2, 8, 0.12); sail.tint(0.3, 0.3, 0.3, metal(0.4)); for (const [x, z] of [[0, 5.7], [1.5, -0.4], [-1.5, -0.4], [0, -5.6]]) sail.bar(x, 1.15, z, 0, 14.8, 1.4, 0.012, 3); sail.bar(-1.3, 9, 1.4, 1.3, 9, 1.4, 0.03, 4)
  const gy = yacht.build(), gs = sail.build(), r = mulberry32(44), list: { mesh: THREE.InstancedMesh; i: number; x: number; y0: number; z: number; p: number; y: number; k: number }[] = [], all: { geo: THREE.BufferGeometry; x: number; z: number; yaw: number; y0: number; k: number }[] = []
  const spots: [number, number, number, 0 | 1][] = []
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) spots.push([PIER.x + s * (15 + r()), 470 + i * 15, Math.PI / 2 * s + Math.PI, ((i + (s > 0 ? 1 : 0)) % 2) as 0 | 1])
  for (let x = -400; x < 230; x += 48 + r() * 30) spots.push([x, 455.2 + r(), Math.PI / 2 * (r() < 0.5 ? 1 : -1), r() < 0.5 ? 0 : 1])
  spots.push([120, 560, 0.7, 1], [-60, 640, 2.2, 1], [-230, 590, -0.6, 1], [430, 620, 1.9, 1])
  for (const [x, z, yaw, k] of spots) all.push({ geo: k ? gs : gy, x, z, yaw, y0: SEA_LEVEL, k: 1 })
  // rowing boats on the lake
  const row = new Mesher(); hull(row, 4.2, 1.5, 0.45, [0.4, 0.06, 0.03]); row.tint(0.3, 0.19, 0.1, matte(0.7)); for (const z of [-0.9, 0.3]) row.box(-0.6, 0.28, z - 0.14, 0.6, 0.33, z + 0.14, ''); const gr = row.build()
  for (let i = 0; i < 5; i++) all.push({ geo: gr, x: LAKE.x + 22 + i * 2.3, z: LAKE.z + 40.5 - i * 0.25, yaw: (r() - 0.5) * 0.4, y0: LAKE.level, k: 0.3 })
  for (const geo of [gy, gs, gr]) {
    const mine = all.filter((a) => a.geo === geo), mesh = new THREE.InstancedMesh(geo, solid(), mine.length); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; group.add(mesh)
    mine.forEach((a, i) => list.push({ mesh, i, x: a.x, y0: a.y0, z: a.z, p: r() * 6.28, y: a.yaw, k: a.k }))
  }
  const e = new THREE.Euler(0, 0, 0, 'YXZ'), q = new THREE.Quaternion(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), m4 = new THREE.Matrix4()
  return {
    update(t: number) {
      const w = 0.5 + Math.min(1.6, Math.hypot(runtime.env.windX, runtime.env.windZ) * 0.12)
      for (const b of list) {
        const k = w * b.k
        e.set(Math.sin(t * 0.62 + b.p) * 0.016 * k, b.y + Math.sin(t * 0.21 + b.p) * 0.02, Math.sin(t * 0.8 + b.p * 1.7) * 0.035 * k)
        b.mesh.setMatrixAt(b.i, m4.compose(v.set(b.x, b.y0 + Math.sin(t * 0.9 + b.p) * 0.12 * k, b.z), q.setFromEuler(e), one)); b.mesh.instanceMatrix.needsUpdate = true
      }
    },
  }
}
/** Lake jetty and boat house. */
function jetty(k: Kit) {
  const x0 = LAKE.x + 18, z1 = LAKE.z + 58, y = LAKE.level + 0.5, m = k.solid.frame(x0, 0, 0)
  for (let i = 0; i < 46; i++) { const q = 0.8 + ((i * 37) % 17) / 50, z = z1 - i * 0.42, d = Math.max(y, Math.min(terrainHeight(x0, z) + 0.12, y + 0.8)); m.tint(0.22 * q, 0.16 * q, 0.105 * q, matte(0.8)); m.box(-1.1, d - 0.06, z, 1.1, d, z + 0.4, '') } m.tint(0.12, 0.085, 0.055, matte(0.9)); for (let i = 6; i < 46; i += 7) for (const x of [-1, 1]) m.cyl(x, z1 - i * 0.42, -4, y + 0.55, 0.09, 0.09, 7)
}
function hedges(k: Kit) { const m = k.hedge.frame(); m.tint(0.75, 0.8, 0.7, 1); for (const q of HEDGES) m.box(q.x0, G - 0.02, q.z0, q.x1, G + q.h, q.z1) }
const hedgeMaterial = () => patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), {
  key: 'hedge', color: 'vec3 hn = abs(normalize(cross(dFdx(wpos), dFdy(wpos)))); vec2 hq = hn.y > .6 ? wpos.xz : hn.x > .6 ? wpos.zy : wpos.xy; float hl = texture2D(uNoise, hq * .9).b * .55 + texture2D(uNoise, hq * 2.3 + .3).b * .45; diffuseColor = vec4(mix(vec3(.012, .028, .008), vec3(.085, .14, .035), smoothstep(.3, .75, hl)), 1.);',
  surface: 'kSpec = .3; normal = normalize(normal + (vec3(texture2D(uNoise, wpos.xy * 1.3 + wpos.z).b, texture2D(uNoise, wpos.zy * 1.3 + .4).b, texture2D(uNoise, wpos.xz * 1.3 + .7).b) - .5) * 1.4); diffuseColor.rgb *= mix(1., .7, uWetness);',
})
/** City and suburbs continuing east past the playable edge: plain facades, enough to close every street view. */
function backdropCity(k: Map<'glass' | 'office' | 'resi' | 'roof', Mesher>) {
  const r = mulberry32(909), q = (m: 'glass' | 'office' | 'resi' | 'roof') => { let o = k.get(m); if (!o) k.set(m, (o = new Mesher())); return o }
  for (let x = 540; x < 1500; x += 62) for (let z = -150; z < 440; z += 58) {
    const far = (x - 540) / 960; if (r() < 0.1 + far * 0.25) continue
    const w = 24 + r() * 24, d = 24 + r() * 22, tall = Math.max(0, 1 - far * 1.3) * Math.exp(-(((z - 130) / 210) ** 2)), set = r() < 0.4 * tall + 0.15 ? 'glass' : r() < 0.55 ? 'office' : 'resi', bay = set === 'resi' ? 3.25 : 3.5, f = Math.round(4 + r() * 5 + tall * (8 + r() * 24)), h = f * bay + 4, cx = x + (r() - 0.5) * 18, cz = z + (r() - 0.5) * 14
    const m = q(set), s = 0.75 + r() * 0.25; for (let i = 0; i < 4; i++) { const hw = (i % 2 ? d : w) / 2, off = (i % 2 ? w : d) / 2, n = Math.round((hw * 2) / bay), u = Math.floor(r() * 4) / 4; m.frame(cx, 0, cz, (i * Math.PI) / 2); m.tint(s, s, s * (0.95 + r() * 0.05), r()); m.quad(-hw, 4, off, hw, 4, off, hw, h, off, -hw, h, off, u, 0, u + n / 4, f / 4); m.tint(s * 0.6, s * 0.6, s * 0.6, 0); m.quad(-hw, 0, off, hw, 0, off, hw, 4, off, -hw, 4, off, 0.02, 0.01, 0.03, 0.02) }
    const t = q('roof').frame(cx, 0, cz); t.tint(1, 1, 1, 0.8); t.quad(-w / 2, h, d / 2, w / 2, h, d / 2, w / 2, h, -d / 2, -w / 2, h, -d / 2, 0, 0, w, d); if (r() < 0.6) t.box(-w * 0.2, h, -d * 0.2, w * 0.2, h + 3, d * 0.2)
  }
}

export function createCivic() {
  const group = new THREE.Group(); group.name = 'civic'
  const mk = () => new Mesher(), k: Kit = { solid: mk(), stone: mk(), concrete: mk(), glass: mk(), brand: mk(), glow: mk(), tiles: mk(), hedge: mk() }, waterfront: Kit = { ...k, solid: mk(), stone: mk(), concrete: mk() }
  BUS_STOPS.forEach((b, i) => busStop(k, b, i)); const clock = clockTower(k, group), spray = fountains(k, group); hedges(k); jetty(k); quay(waterfront); pier(waterfront)
  const pane = patch(new THREE.MeshStandardMaterial({ color: '#9fb4b8', transparent: true, opacity: 0.22, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false }), { key: 'pane', surface: 'diffuseColor.a = mix(diffuseColor.a, .7, pow(1. - abs(dot(normal, normalize(vViewPosition))), 4.));' }), hedge = hedgeMaterial()
  const mats = { solid: solid(), stone: textured('stone', { flat: '#b0a38c' }), concrete: textured('concrete', { flat: '#a8a49d' }), glass: pane, brand: brandMaterial(), glow: nightGlow(), tiles: cityMaterial('tiles'), hedge }
  const add = (m: Mesher, mat: THREE.Material, cast: boolean) => { if (m.empty) return; const o = new THREE.Mesh(m.build(), mat); o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; group.add(o); return o }
  for (const n of Object.keys(mats) as (keyof Kit)[]) { add(k[n], mats[n], n !== 'glass' && n !== 'glow'); if (waterfront[n] !== k[n]) add(waterfront[n], mats[n], n === 'solid') }
  const far = new Map<'glass' | 'office' | 'resi' | 'roof', Mesher>(); backdropCity(far); for (const [n, m] of far) add(m, cityMaterial(n), false)
  const fleet = boats(group)
  return {
    group, update(cam: THREE.Vector3, _dt: number, t: number) { clock.update(cam); spray.update(cam, t); fleet.update(t) },
    dispose() { group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); clock.dispose(); spray.dispose(); pane.dispose(); hedge.dispose() },
  }
}
