import * as THREE from 'three'
import { CITY_PLINTH, CORNER_R, ROADS, RING_HW, cityMask, plinth, roadAt, roadSDF, surfaceType, terrainHeight } from '../layout'
import { YARDS } from '../plan/buildings'
import { buildGround, type GroundData } from './mesh'
import { groundMaterials } from './materials'
import { buildPaint, paintAtlas } from './paint'

const geometry = (pos: Float32Array | number[], nrm: Float32Array | number[], index: Uint32Array | number[], extra: Record<string, Float32Array | number[]>) => {
  const g = new THREE.BufferGeometry(), f = (a: Float32Array | number[], n: number) => new THREE.BufferAttribute(a instanceof Float32Array ? a : new Float32Array(a), n)
  g.setAttribute('position', f(pos, 3)); g.setAttribute('normal', f(nrm, 3))
  for (const k in extra) g.setAttribute(k, f(extra[k], 1))
  g.setIndex(new THREE.BufferAttribute(pos.length / 3 < 65536 ? new Uint16Array(index) : new Uint32Array(index), 1))
  g.computeBoundingSphere()
  return g
}

/** Granite kerbs: the vertical face along the exact road edge and the top strip the ground mesh left free. */
function kerbs(data: GroundData): THREE.BufferGeometry[] {
  const cells = new Map<string, { p: number[]; n: number[]; r: number[]; i: number[] }>()
  const cell = (x: number, z: number) => { const k = `${Math.floor((x + 500) / 250)}${Math.floor((z + 500) / 250)}`; let c = cells.get(k); if (!c) cells.set(k, (c = { p: [], n: [], r: [], i: [] })); return c }
  // distance along the kerb: dominant axis on streets, arc length round corners; consistent between face and top
  const run = (x: number, z: number, nx: number, nz: number) => (Math.abs(nx) > Math.abs(nz) ? z : x) + (Math.min(Math.abs(nx), Math.abs(nz)) > 0.03 ? Math.atan2(nz, nx) * CORNER_R * 0.4 : 0)
  const E = data.edge
  for (let i = 0; i < E.length; i += 4) {
    const [x0, z0, x1, z1] = [E[i], E[i + 1], E[i + 2], E[i + 3]], mx = (x0 + x1) / 2, mz = (z0 + z1) / 2
    if (cityMask(mx, mz) < 0.02) continue
    const l = Math.hypot(x1 - x0, z1 - z0); if (l < 1e-4) continue
    // road on the left of p→q, so the face looks left
    const nx = (z1 - z0) / l, nz = -(x1 - x0) / l, c = cell(mx, mz), b = c.p.length / 3
    const h0 = terrainHeight(x0, z0), h1 = terrainHeight(x1, z1), t0 = h0 + plinth(x0, z0, 0), t1 = h1 + plinth(x1, z1, 0)
    const lean = 0.012, bev = 0.02
    const row = (x: number, z: number, y: number, back: number, ux: number, uy: number) => { c.p.push(x - nx * back, y, z - nz * back); c.n.push(nx * ux, uy, nz * ux); c.r.push(run(x, z, nx, nz)) }
    row(x0, z0, h0 - 0.02, 0, 1, 0.05); row(x1, z1, h1 - 0.02, 0, 1, 0.05)
    row(x0, z0, Math.max(h0, t0 - bev), lean, 0.95, 0.3); row(x1, z1, Math.max(h1, t1 - bev), lean, 0.95, 0.3)
    row(x0, z0, t0, lean + bev, 0.3, 0.95); row(x1, z1, t1, lean + bev, 0.3, 0.95)
    for (const k of [0, 2]) c.i.push(b + k, b + k + 2, b + k + 1, b + k + 1, b + k + 2, b + k + 3)
  }
  for (const s of data.chunks) if (s.region === 'kerb') {
    const c = cell(s.pos[0], s.pos[2]), b = c.p.length / 3
    for (let i = 0; i < s.dist.length; i++) {
      const x = s.pos[i * 3], z = s.pos[i * 3 + 2], e = 0.05
      let nx = roadSDF(x - e, z) - roadSDF(x + e, z), nz = roadSDF(x, z - e) - roadSDF(x, z + e); const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l
      const back = s.dist[i] < 0.01 ? 0.032 : 0 // meet the bevel
      c.p.push(x - nx * back, s.pos[i * 3 + 1], z - nz * back); c.n.push(0, 1, 0); c.r.push(run(x, z, nx, nz))
    }
    for (const j of s.index) c.i.push(b + j)
  }
  return [...cells.values()].map((c) => geometry(c.p, c.n, c.i, { aRun: c.r }))
}

/** Red and white rumble strips: low humps on top of the verge wherever surfaceType says 'kerb'. */
function rumble(): THREE.BufferGeometry {
  const p: number[] = [], n: number[] = [], r: number[] = [], idx: number[] = [], ring = ROADS[0], step = 0.5
  // across: road edge → crest → outer lip
  const prof: [number, number, number][] = [[-0.03, 0.002, 0], [0.12, 0.028, -0.25], [0.55, 0.04, 0], [0.98, 0.03, 0.25], [1.1, -0.03, 1]]
  for (const sg of [1, -1]) {
    let prev = -1
    for (let s = 0; s <= ring.length; s += step) {
      const q = roadAt(ring, s), o = RING_HW + 0.5, x = q.x + q.tz * sg * o, z = q.z - q.tx * sg * o
      if (q.z > -96 || surfaceType(x, z) !== 'kerb') { prev = -1; continue }
      const b = p.length / 3
      for (const [d, h, lean] of prof) { const w = RING_HW + d, px = q.x + q.tz * sg * w, pz = q.z - q.tx * sg * w; p.push(px, terrainHeight(px, pz) + h, pz); const l = Math.hypot(lean, 1); n.push((q.tz * sg * lean) / l, 1 / l, (-q.tx * sg * lean) / l); r.push(s) }
      if (prev >= 0) for (let i = 0; i < prof.length - 1; i++) { const a = prev + i, c = b + i; sg > 0 ? idx.push(a, c, a + 1, a + 1, c, c + 1) : idx.push(a, a + 1, c, a + 1, c + 1, c) }
      prev = b
    }
  }
  return geometry(p, n, idx, { aRun: r })
}

/** Raised lawns with a stone edge in courtyards: four beds round a crossing of paths and a round clearing. */
function lawns(): { grass: THREE.BufferGeometry; edge: THREE.BufferGeometry } {
  const gp: number[] = [], gn: number[] = [], gi: number[] = [], ep: number[] = [], en: number[] = [], er: number[] = [], ei: number[] = [], H = 0.09, y0 = CITY_PLINTH
  for (const y of YARDS) if (y.kind === 'garden') {
    const cx = (y.x0 + y.x1) / 2, cz = (y.z0 + y.z1) / 2, hx = (y.x1 - y.x0) / 2 - 2.4, hz = (y.z1 - y.z0) / 2 - 2.4, R = Math.min(hx, hz) * 0.56 + 2.6, gap = 1.7
    for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const o: [number, number][] = [], c = 2.5, a0 = Math.asin(gap / R), a1 = Math.PI / 2 - a0
      for (let i = 0; i <= 14; i++) { const a = a0 + ((a1 - a0) * i) / 14; o.push([Math.cos(a) * R, Math.sin(a) * R]) }
      o.push([gap, hz]); for (let i = 0; i <= 6; i++) { const a = Math.PI / 2 - (i / 6) * (Math.PI / 2); o.push([hx - c + Math.cos(a) * c, hz - c + Math.sin(a) * c]) }
      o.push([hx, gap])
      const pts = o.map(([a, b]) => new THREE.Vector2(cx + sx * a, cz + sz * b)); if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse()
      const b = gp.length / 3; for (const q of pts) { gp.push(q.x, y0 + H, q.y); gn.push(0, 1, 0) }
      for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) gi.push(b + f[0], b + f[2], b + f[1])
      let run = 0
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length], l = p.distanceTo(q), nx = (q.y - p.y) / l, nz = -(q.x - p.x) / l, e = ep.length / 3, t = 0.12
        const v = (x: number, yy: number, z: number, a: number, b2: number, c2: number, r: number) => { ep.push(x, yy, z); en.push(a, b2, c2); er.push(r) }
        v(p.x + nx * t, y0, p.y + nz * t, nx, 0, nz, run); v(q.x + nx * t, y0, q.y + nz * t, nx, 0, nz, run + l); v(p.x + nx * t, y0 + H + 0.03, p.y + nz * t, nx, 0, nz, run); v(q.x + nx * t, y0 + H + 0.03, q.y + nz * t, nx, 0, nz, run + l)
        v(p.x + nx * t, y0 + H + 0.03, p.y + nz * t, 0, 1, 0, run); v(q.x + nx * t, y0 + H + 0.03, q.y + nz * t, 0, 1, 0, run + l); v(p.x - nx * 0.02, y0 + H + 0.03, p.y - nz * 0.02, 0, 1, 0, run); v(q.x - nx * 0.02, y0 + H + 0.03, q.y - nz * 0.02, 0, 1, 0, run + l)
        for (const k of [0, 4]) ei.push(e + k, e + k + 1, e + k + 2, e + k + 1, e + k + 3, e + k + 2)
        run += l
      }
    }
  }
  return { grass: geometry(gp, gn, gi, {}), edge: geometry(ep, en, ei, { aRun: er }) }
}

export interface Ground { group: THREE.Group; dispose(): void }
export function createGround(): Ground {
  const group = new THREE.Group(); group.name = 'ground'
  const atlas = paintAtlas(), mats = groundMaterials(atlas), data = buildGround()
  const add = (g: THREE.BufferGeometry, m: THREE.Material, name: string, order = 0) => { const o = new THREE.Mesh(g, m); o.name = name; o.receiveShadow = true; o.matrixAutoUpdate = false; o.renderOrder = order; group.add(o); return o }
  // the last of the solid things: many phones shade whatever they draw, seen or not, and most of a street is behind something
  for (const c of data.chunks) if (c.region !== 'kerb') add(geometry(c.pos, c.nrm, c.index, { aDist: c.dist }), mats[c.region], c.region, 10)
  for (const g of kerbs(data)) add(g, mats.kerb, 'kerb')
  for (const g of buildPaint()) add(g, mats.paint, 'paint', 1)
  add(rumble(), mats.rumble, 'rumble')
  const l = lawns(); add(l.grass, mats.lawn, 'lawn'); add(l.edge, mats.kerb, 'lawn-edge')
  return { group, dispose() { group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); mats.dispose(); atlas.dispose() } }
}
