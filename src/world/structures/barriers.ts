import * as THREE from 'three'
import { GUARDRAILS, MAP_HALF, RACE_BARRIERS, SEA_Z, cityMask, projectToCircuit, roadSDF, surfaceHeight, terrainHeight } from '../layout'
import { Mesher } from '../kit/mesher'
import { matte, metal, solid } from '../kit/solid'
import { patch } from '../kit/shader'
import { raceOn } from '../props/index'
import { brandMaterial, brandUv } from './brands'

const bucket = (x: number, z: number) => `${Math.floor((x + 500) / 250)}${Math.floor((z + 500) / 250)}`
/** W-beam: height above the beam's middle and depth towards the road. */
const WAVE: [number, number][] = [[-0.155, 0.01], [-0.115, 0.075], [-0.07, 0.08], [-0.02, 0.012], [0.02, 0.012], [0.07, 0.08], [0.115, 0.075], [0.155, 0.01]]

export function createBarriers() {
  const group = new THREE.Group(); group.name = 'barriers'
  const add = (m: Mesher, mat: THREE.Material, cast: boolean, parent: THREE.Object3D = group) => { if (m.empty) return; const o = new THREE.Mesh(m.build(), mat); o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; parent.add(o); return o }
  /* guard rail */
  const cells = new Map<string, Mesher>()
  // beams run from post to post: each rail reaches for the next one ahead on its own side
  const ahead = GUARDRAILS.map((g, i) => { const dx = Math.sin(g.yaw), dz = Math.cos(g.yaw); let best: (typeof GUARDRAILS)[number] | null = null; for (let j = i + 1; j < Math.min(i + 4, GUARDRAILS.length); j++) { const o = GUARDRAILS[j], a = (o.x - g.x) * dx + (o.z - g.z) * dz, b = Math.abs((o.x - g.x) * dz - (o.z - g.z) * dx); if (a > 1 && a < 8 && b < 2.2) { best = o; break } } return best })
  GUARDRAILS.forEach((g, gi) => {
    const k = bucket(g.x, g.z); let m = cells.get(k); if (!m) cells.set(k, (m = new Mesher()))
    const nxt = ahead[gi], dx = Math.sin(g.yaw), dz = Math.cos(g.yaw), side = roadSDF(g.x + dz * 0.5, g.z - dx * 0.5) < roadSDF(g.x - dz * 0.5, g.z + dx * 0.5) ? 1 : -1, nx = dz * side, nz = -dx * side
    const X = nxt ? nxt.x : g.x + dx * 2, Z = nxt ? nxt.z : g.z + dz * 2, Nx = nxt ? Math.cos(nxt.yaw) * side : nx, Nz = nxt ? -Math.sin(nxt.yaw) * side : nz, y0 = terrainHeight(g.x, g.z) + 0.62, y1 = terrainHeight(X, Z) + 0.62
    m.frame(); const tone = 0.5 + (((g.x * 13.7 + g.z * 7.1) % 1) + 1) % 1 * 0.12; m.tint(tone, tone, tone * 1.02, metal(0.5))
    const back = 0.02
    for (let i = 0; i + 1 < WAVE.length; i++) {
      const [ya, da] = WAVE[i], [yb, db] = WAVE[i + 1]
      const p = (s: number, y: number, d: number) => (s < 0 ? [g.x + nx * d, y0 + y, g.z + nz * d] as const : [X + Nx * d, y1 + y, Z + Nz * d] as const)
      const a = p(-1, ya, da), b = p(1, ya, da), c = p(1, yb, db), e = p(-1, yb, db)
      if (side > 0) { m.quad(...b, ...a, ...e, ...c); m.quad(...a, ...b, ...c, ...e) } else { m.quad(...a, ...b, ...c, ...e); m.quad(...b, ...a, ...e, ...c) }
    }
    const y = terrainHeight(g.x, g.z); m.frame(g.x - nx * 0.13, y, g.z - nz * 0.13, g.yaw); m.tint(0.42, 0.42, 0.43, metal(0.6)); m.box(-0.045, -0.4, -0.07, 0.045, 0.8, 0.07, 'b'); m.box(Math.min(0, side * 0.12), 0.5, -0.06, Math.max(0, side * 0.12), 0.74, 0.06, '')
    // reflector every other post
    if (Math.round(g.x + g.z) % 2 === 0) { m.frame(g.x + nx * back, y, g.z + nz * back, Math.atan2(nx, nz)); m.tint(0.9, 0.3, 0.02, matte(0.2)); m.box(-0.05, 0.6, 0.0, 0.05, 0.64, 0.03, 'k') }
  })
  for (const m of cells.values()) add(m, solid(), true)

  /* race blocks with sponsor boards */
  const race = new THREE.Group(); race.name = 'race-barriers'
  const c = new Mesher(), b = new Mesher()
  // position of each block within its own unbroken row, so colours alternate and boards read across
  const last: Record<string, { x: number; z: number; n: number; row: number }> = {}; let rows = 0
  RACE_BARRIERS.forEach((g) => {
    const side = projectToCircuit(g.x, g.z).lateral > 0 ? 'l' : 'r', p = last[side], i = p && Math.hypot(p.x - g.x, p.z - g.z) < 3.5 ? p.n + 1 : 0, row = i ? p.row : rows++; last[side] = { x: g.x, z: g.z, n: i, row }
    const y = surfaceHeight(g.x, g.z), h = g.length / 2 - 0.02
    c.frame(g.x, y, g.z, g.yaw)
    const red = Math.floor(i / 2) % 2 === 0; red ? c.tint(0.5, 0.03, 0.025, matte(0.5)) : c.tint(0.66, 0.65, 0.62, matte(0.55))
    // jersey profile, both sides
    const P: [number, number][] = [[0.26, 0], [0.26, 0.09], [0.15, 0.32], [0.09, 0.95]]
    for (const s of [1, -1]) for (let j = 0; j + 1 < P.length; j++) { const [x0, y0] = P[j], [x1, y1] = P[j + 1]; s > 0 ? c.quad(x0, y0, h, x0, y0, -h, x1, y1, -h, x1, y1, h) : c.quad(-x0, y0, -h, -x0, y0, h, -x1, y1, h, -x1, y1, -h) }
    c.quad(-0.09, 0.95, h, 0.09, 0.95, h, 0.09, 0.95, -h, -0.09, 0.95, -h)
    c.quad(-0.26, 0, h, 0.26, 0, h, 0.09, 0.95, h, -0.09, 0.95, h); c.quad(0.26, 0, -h, -0.26, 0, -h, -0.09, 0.95, -h, 0.09, 0.95, -h)
    // boards on a light frame, one brand per four blocks
    b.frame(g.x, y, g.z, g.yaw); const q = Math.floor(i / 4) + row * 3, [u0, v0, u1, v1] = brandUv(q * 5 + 1), k = (i % 4) / 4, a0 = u0 + (u1 - u0) * k, a1 = u0 + (u1 - u0) * (k + 0.25); b.tint(1, 1, 1, 1)
    b.quad(0.1, 0.98, h + 0.02, 0.1, 0.98, -h - 0.02, 0.1, 1.98, -h - 0.02, 0.1, 1.98, h + 0.02, a0, v0, a1, v1); b.quad(-0.1, 0.98, -h - 0.02, -0.1, 0.98, h + 0.02, -0.1, 1.98, h + 0.02, -0.1, 1.98, -h - 0.02, u1 - (a1 - u0), v0, u1 - (a0 - u0), v1)
    c.tint(0.1, 0.1, 0.1, metal(0.5)); c.box(-0.1, 1.98, -h, 0.1, 2.02, h, ''); c.box(-0.03, 0.95, -0.03, 0.03, 1.98, 0.03)
  })
  add(c, solid(), true, race); add(b, brandMaterial(), true, race); group.add(race)

  /* deer fence round the park */
  const posts = new Mesher(), wire = new Mesher(), E = MAP_HALF - 2.6
  const run = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.round(len / 4), a = Math.atan2(x1 - x0, z1 - z0)
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n; if (cityMask(x, z) > 0.5) continue
      const y = terrainHeight(x, z); posts.frame(x, y, z, a); posts.tint(0.1, 0.075, 0.05, matte(0.9)); posts.cyl(0, 0, -0.3, 2.1, 0.07, 0.06, 6)
      if (i === n) continue
      const X = x0 + ((x1 - x0) * (i + 1)) / n, Z = z0 + ((z1 - z0) * (i + 1)) / n, Y = terrainHeight(X, Z)
      wire.frame().tint(1, 1, 1, 1); wire.quad(x, y + 0.05, z, X, Y + 0.05, Z, X, Y + 1.95, Z, x, y + 1.95, z, 0, 0, 4, 1.9)
    }
  }
  run(-E, -E, E, -E); run(-E, -E, -E, SEA_Z - 3); run(E, -E, E, -70)
  add(posts, solid(), false)
  const mesh = wireMaterial(); add(wire, mesh, false)
  return { group, update() { race.visible = raceOn() }, dispose() { group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); mesh.alphaMap!.dispose(); mesh.dispose() } }
}
function wireMaterial() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!; g.strokeStyle = '#fff'; g.lineWidth = 3.4
  for (const x of [0, 64, 128]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 128); g.stroke() } for (const y of [0, 64, 128]) { g.beginPath(); g.moveTo(0, y); g.lineTo(128, y); g.stroke() }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8
  return patch(new THREE.MeshStandardMaterial({ alphaMap: t, transparent: true, depthWrite: false, side: THREE.DoubleSide, color: '#6f7274', metalness: 0.7, roughness: 0.5 }), { key: 'wire', uv: 'vAlphaMapUv = uv / .4;', color: '', surface: '' })
}
