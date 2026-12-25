/** Everything painted on or let into the asphalt, as thin decals carrying their own analytic edges. */
import * as THREE from 'three'
import { dropCanvas } from '@/core/assets'
import { budget } from '@/core/budget'
import { mulberry32 } from '@/core/rng'
import { CIRCUIT, CITY_PLINTH, GRID_HW, GRID_SLOTS, INTERSECTIONS, RING_HW, ROADS, circuitAt, cityMask, roadAt, roadSDF, terrainHeight, type Road } from '../layout'
import { YARDS } from '../plan/buildings'
import { BUS_STOPS } from '../plan/furniture'
import { TREES } from '../plan/trees'
import { CROSSWALKS, STOP_AT, type Arm } from '../plan/streets'
import { RACING_LINE } from './macro'

/* ───────── stencil atlas: 8 × 8 cells ───────── */
const CELLS = ['up', 'upLeft', 'upRight', 'left', 'right', 'manhole', 'manhole2', 'drain', 'BUS', 'SLOW', '50', 'crack0', 'crack1', 'crack2', 'crack3', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'bike', 'grate'] as const
type Cell = (typeof CELLS)[number]
const GRID = 6
export function paintAtlas(): THREE.Texture {
  // drawn for 2048, scaled to what the budget allows
  const S = 2048, N = budget().paintMap, q = S / GRID, c = document.createElement('canvas'); c.width = c.height = N
  const g = c.getContext('2d')!; g.scale(N / S, N / S); g.fillStyle = '#000'; g.fillRect(0, 0, S, S)
  const r = mulberry32(9)
  const head = (x: number, y: number, a: number, s = 1) => { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, -78 * s); g.lineTo(50 * s, 18 * s); g.lineTo(-50 * s, 18 * s); g.closePath(); g.fill(); g.restore() }
  const draw: Record<string, () => void> = {
    up: () => { g.fillRect(158, 120, 26, 200); head(171, 100, 0) },
    upLeft: () => { g.fillRect(190, 120, 24, 200); head(202, 98, 0, 0.9); g.fillRect(110, 196, 92, 24); head(112, 208, -Math.PI / 2, 0.8) },
    upRight: () => { g.fillRect(128, 120, 24, 200); head(140, 98, 0, 0.9); g.fillRect(140, 196, 92, 24); head(230, 208, Math.PI / 2, 0.8) },
    left: () => { g.fillRect(190, 150, 26, 170); g.fillRect(110, 138, 106, 26); head(110, 151, -Math.PI / 2, 0.95) },
    right: () => { g.fillRect(126, 150, 26, 170); g.fillRect(126, 138, 106, 26); head(232, 151, Math.PI / 2, 0.95) },
    bike: () => { g.lineWidth = 13; for (const x of [98, 244]) { g.beginPath(); g.arc(x, 210, 52, 0, 7); g.stroke() } g.beginPath(); g.moveTo(98, 210); g.lineTo(138, 128); g.lineTo(212, 128); g.lineTo(170, 210); g.closePath(); g.moveTo(138, 128); g.lineTo(170, 210); g.moveTo(244, 210); g.lineTo(206, 104); g.lineTo(236, 98); g.stroke() },
    grate: () => { g.fillRect(6, 6, 329, 329); g.fillStyle = '#1c1c1c'; for (let a = 0; a < 28; a++) for (const [r0, r1] of [[74, 108], [116, 152]]) { g.save(); g.translate(171, 171); g.rotate((a / 28) * 6.2832); g.fillRect(-5, r0, 10, r1 - r0); g.restore() } g.beginPath(); g.arc(171, 171, 62, 0, 7); g.fill() },
  }
  for (const [k, grate] of [['manhole', 0], ['manhole2', 1]] as const) draw[k] = () => {
    const m = 171; g.fillStyle = '#fff'; g.beginPath(); g.arc(m, m, 158, 0, 7); g.fill(); g.strokeStyle = '#5a5a5a'; g.lineWidth = 9; g.beginPath(); g.arc(m, m, 138, 0, 7); g.stroke(); g.save(); g.beginPath(); g.arc(m, m, 130, 0, 7); g.clip(); g.fillStyle = '#6b6b6b'
    if (grate) { for (let y = 40; y < 310; y += 34) for (let x = 40; x < 310; x += 34) { g.fillRect(x + ((y / 34) % 2) * 8, y, 20, 12) } } else { for (let a = 0; a < 12; a++) { g.save(); g.translate(m, m); g.rotate((a / 12) * 6.283); g.fillRect(-7, 40, 14, 84); g.restore() } g.beginPath(); g.arc(m, m, 26, 0, 7); g.fill() }
    g.restore(); g.fillStyle = '#222'; g.fillRect(m - 60, m - 8, 22, 14); g.fillRect(m + 38, m - 8, 22, 14)
  }
  draw.drain = () => { g.fillRect(8, 60, 326, 222); g.fillStyle = '#1a1a1a'; for (let x = 30; x < 310; x += 30) g.fillRect(x, 82, 15, 178) }
  for (const t of ['BUS', 'SLOW', '50', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8']) draw[t] = () => { g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 ${t.length > 3 ? 118 : t.length > 2 ? 150 : 230}px "Archivo Variable", Arial, sans-serif`; g.fillText(t.replace('P', ''), 171, 178) }
  for (let k = 0; k < 4; k++) draw[`crack${k}`] = () => {
    g.lineCap = 'round'; g.lineJoin = 'round'; let x = 14, y = 171 + (r() - 0.5) * 60; const pts: [number, number][] = [[x, y]]
    while (x < 326) { x += 9 + r() * 16; y += (r() - 0.5) * 34; y = Math.max(60, Math.min(282, y)); pts.push([x, y]) }
    const path = () => { g.beginPath(); pts.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b))); g.stroke() }
    g.lineWidth = 4.5 + r() * 2; path()
    for (let b = 0; b < 3; b++) { const [sx, sy] = pts[Math.floor(r() * pts.length)]; let bx = sx, by = sy; const dy = r() < 0.5 ? -1 : 1; g.lineWidth = 2.5 + r() * 2; g.beginPath(); g.moveTo(bx, by); for (let i = 0; i < 7; i++) { bx += (r() - 0.3) * 20; by += dy * (6 + r() * 14); if (by > 24 && by < 318) g.lineTo(bx, by) } g.stroke() }
  }
  CELLS.forEach((n, i) => { g.save(); g.translate((i % GRID) * q, Math.floor(i / GRID) * q); g.beginPath(); g.rect(0, 0, q, q); g.clip(); g.fillStyle = g.strokeStyle = '#fff'; draw[n](); g.restore() })
  const t = dropCanvas(new THREE.CanvasTexture(c)); t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.anisotropy = 16; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true
  return t
}

/* ───────── decal builder ───────── */
type Rgb = [number, number, number]
const WHITE: Rgb = [0.72, 0.71, 0.68], YELLOW: Rgb = [0.72, 0.47, 0.06], IRON: Rgb = [0.1, 0.098, 0.095], TAR: Rgb = [0.02, 0.02, 0.021], PATCH: Rgb = [0.034, 0.034, 0.037]
const KIND = { bar: 0, atlas: 1, rubber: 2, hatch: 3, patch: 4, tactile: 5 } as const
const PAD = 0.06

class Decals {
  pos: number[] = []; nrm: number[] = []; uv: number[] = []; col: number[] = []; par: number[] = []; idx: number[] = []
  /** height added for decals that lie on the pavement */
  lift = 0
  private v(x: number, z: number, u: number, w: number, c: Rgb, p: [number, number, number, number]) {
    const park = z < -60 || x < -405, e = 0.8
    let nx = 0, nz = 0
    if (park) { nx = terrainHeight(x - e, z) - terrainHeight(x + e, z); nz = terrainHeight(x, z - e) - terrainHeight(x, z + e) }
    const l = Math.hypot(nx, 2 * e, nz)
    this.pos.push(x, terrainHeight(x, z) + (park ? 0.022 : 0.005) + this.lift, z); this.nrm.push(nx / l, (2 * e) / l, nz / l); this.uv.push(u, w); this.col.push(c[0], c[1], c[2], 1); this.par.push(...p)
    return this.pos.length / 3 - 1
  }
  /** Rectangle centred at (x, z): `hu` along direction (dx, dz), `hv` across. Split so it hugs hills. */
  rect(x: number, z: number, dx: number, dz: number, hu: number, hv: number, c: Rgb, kind: number, wear: number, cell?: Cell) {
    const n = Math.max(1, Math.ceil(hu / 1.5)), U = kind === 1 ? hu : hu + PAD, V = kind === 1 ? hv : hv + PAD
    const k = cell ? CELLS.indexOf(cell) : 0, cu = (k % GRID) / GRID, cv = Math.floor(k / GRID) / GRID, m = 0.004
    let a = -1, b = -1
    for (let i = 0; i <= n; i++) {
      const t = -1 + (2 * i) / n, u = t * U
      // stencils: +u is the reading direction of travel, so atlas "up" points along (dx, dz)
      const f = (s: number): [number, number] => (kind === 1 ? [cu + m + ((s + 1) / 2) * (1 / GRID - 2 * m), cv + m + ((1 - t) / 2) * (1 / GRID - 2 * m)] : [u, s * V])
      const p: [number, number, number, number] = [kind, hu, hv, wear]
      const l = f(-1), q = f(1)
      const a1 = this.v(x + dx * u + dz * V, z + dz * u - dx * V, l[0], l[1], c, p), b1 = this.v(x + dx * u - dz * V, z + dz * u + dx * V, q[0], q[1], c, p)
      if (i) this.idx.push(a, b, b1, a, b1, a1)
      a = a1; b = b1
    }
  }
  /** Line following a road at lateral offset `lat` (positive = left) from s0 to s1. */
  line(at: (s: number) => { x: number; z: number; tx: number; tz: number; k: number }, s0: number, s1: number, lat: number | ((s: number) => number), hw: number, c: Rgb, wear: number, kind: number = KIND.bar) {
    const len = s1 - s0, n = Math.max(1, Math.ceil(len / 2.4)), V = hw + PAD; let a = -1, b = -1
    for (let i = 0; i <= n; i++) {
      const u = -len / 2 + (len * i) / n + (i === 0 ? -PAD : i === n ? PAD : 0), s = (s0 + s1) / 2 + u, p = at(s), o = typeof lat === 'number' ? lat : lat(s), q: [number, number, number, number] = [kind, len / 2, hw, wear]
      const a1 = this.v(p.x + p.tz * (o + V), p.z - p.tx * (o + V), u, -V, c, q), b1 = this.v(p.x + p.tz * (o - V), p.z - p.tx * (o - V), u, V, c, q)
      if (i) this.idx.push(a, b, b1, a, b1, a1)
      a = a1; b = b1
    }
  }
  get empty() { return !this.idx.length }
  build() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 4)); g.setAttribute('aPaint', new THREE.Float32BufferAttribute(this.par, 4)); g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

export function buildPaint(): THREE.BufferGeometry[] {
  const chunks = new Map<string, Decals>(), rnd = mulberry32(77), range = (a: number, b: number) => a + (b - a) * rnd()
  const at = (x: number, z: number) => { const k = `${Math.floor((x + 500) / 250)}${Math.floor((z + 500) / 250)}`; let d = chunks.get(k); if (!d) chunks.set(k, (d = new Decals())); return d }
  const free = (road: Road, s0: number, s1: number) => { // clear of junction boxes and their approaches
    for (const n of INTERSECTIONS) for (const s of [s0, (s0 + s1) / 2, s1]) { const p = roadAt(road, s), h = STOP_AT + (road.group === 'ns' ? (n.z === 390 ? RING_HW : GRID_HW) : Math.abs(n.x) === 400 ? RING_HW : GRID_HW); if (Math.abs(p.x - n.x) < h - 0.05 && Math.abs(p.z - n.z) < h - 0.05) return false }
    return true
  }

  /* repairs, tar and ironwork lie under the paint */
  for (const road of ROADS) for (let s = 12; s < road.length - 12; s += range(5, 17)) {
    const p = roadAt(road, s), lat = range(-road.hw + 1.4, road.hw - 1.4), x = p.x + p.tz * lat, z = p.z - p.tx * lat, park = p.z < -90, q = rnd(), d = at(p.x, p.z)
    if (roadSDF(x, z) > -1) continue
    if (q < (park ? 0.1 : 0.24)) d.rect(x, z, p.tx, p.tz, range(0.7, 3.8), range(0.45, 1.3), PATCH, KIND.patch, 0)
    else if (q < 0.62) { const a = range(-0.5, 0.5) + (rnd() < 0.3 ? 1.57 : 0), c = Math.cos(a), n = Math.sin(a), w = range(1, 2.4); d.rect(x, z, p.tx * c - p.tz * n, p.tz * c + p.tx * n, w, w, TAR, KIND.atlas, -1, `crack${Math.floor(rnd() * 4)}` as Cell) }
    else if (q < 0.74 && !park) d.rect(x, z, p.tx, p.tz, 0.36, 0.36, IRON, KIND.atlas, -1, rnd() < 0.5 ? 'manhole' : 'manhole2')
  }
  for (const road of ROADS) for (let s = 10; s < road.length - 8; s += 22) for (const sg of [1, -1]) {
    const p = roadAt(road, s), o = sg * (road.hw - 0.24), x = p.x + p.tz * o, z = p.z - p.tx * o
    if (cityMask(x, z) > 0.9 && Math.abs(roadSDF(x, z) + 0.24) < 0.03) at(p.x, p.z).rect(x, z, p.tz, -p.tx, 0.2, 0.32, IRON, KIND.atlas, -1, 'drain')
  }
  /* skid marks: braking into every circuit corner and the odd drama elsewhere */
  const n = CIRCUIT.length
  for (let i = 0; i < n; i += 3) {
    const ahead = Math.abs(CIRCUIT[(i + 16) % n].k), here = Math.abs(CIRCUIT[i].k), chance = ahead > 1 / 70 && here < 1 / 90 ? 0.75 : here > 1 / 60 ? 0.3 : 0.03
    if (rnd() > chance) continue
    const s0 = CIRCUIT[i].s, len = range(9, 34), o0 = RACING_LINE[i] + range(-0.9, 0.9), drift = range(-0.02, 0.02), wide = range(0.1, 0.16)
    for (const t of [-0.8, 0.8]) if (rnd() < 0.85) at(CIRCUIT[i].x, CIRCUIT[i].z).line(circuitAt, s0, s0 + len, (s) => o0 + t + drift * (s - s0), wide, [0.008, 0.008, 0.009], range(0.2, 0.7), KIND.rubber)
  }

  /* longitudinal lines */
  for (const road of ROADS) {
    const c = (s: number) => roadAt(road, s), ring = road.group === 'ring'
    const run = (s0: number, s1: number, lat: number, hw: number, col: Rgb) => { if (s0 < 0.5 || s1 > road.length - 0.5) return; const p = roadAt(road, (s0 + s1) / 2); if (free(road, s0, s1) && Math.abs(roadSDF(p.x + p.tz * lat, p.z - p.tx * lat) + (road.hw - Math.abs(lat))) < 0.12) at(p.x, p.z).line(c, s0, s1, lat, hw, col, 0.16) }
    for (let s = 0; s < road.length; s += 6) { // solid lines in 6 m pieces so junctions can interrupt them
      for (const l of [0.14, -0.14]) run(s, s + 6, l, 0.06, WHITE)
      if (ring) for (const l of [7.15, -7.15]) run(s, s + 6, l, 0.075, WHITE)
      else for (const l of [6.42, 6.62, -6.42, -6.62]) run(s, s + 6, l, 0.04, YELLOW)
    }
    for (let s = 3; s < road.length; s += 9) for (const l of [3.5, -3.5]) run(s, s + 3, l, 0.06, WHITE)
  }
  /* junctions */
  for (const c of CROSSWALKS) {
    const d = at(c.x, c.z), rx = c.dz, rz = -c.dx // right-hand side of a driver approaching the junction
    for (let l = -c.hw - 0.4; l <= c.hw + 0.41; l += 1) { const x = c.x + rx * l, z = c.z + rz * l; if (roadSDF(x, z) < -0.28) d.rect(x, z, c.dx, c.dz, c.hd, 0.25, WHITE, KIND.bar, 0.2) }
    const s = c.stop - c.dist, sx = c.x + c.dx * s, sz = c.z + c.dz * s
    d.rect(sx + rx * (c.hw / 2 + 0.1), sz + rz * (c.hw / 2 + 0.1), rx, rz, c.hw / 2 - 0.35, 0.2, WHITE, KIND.bar, 0.16)
    const n0 = INTERSECTIONS[c.node], right: Arm = ({ n: 'w', s: 'e', e: 'n', w: 's' } as const)[c.arm], left: Arm = ({ n: 'e', s: 'w', e: 's', w: 'n' } as const)[c.arm], ahead: Arm = ({ n: 's', s: 'n', e: 'w', w: 'e' } as const)[c.arm]
    for (const [lat, inner] of [[1.75, true], [5.25, false]] as const) {
      const side = inner ? n0.arms[left] : n0.arms[right], cell: Cell = n0.arms[ahead] ? (side ? (inner ? 'upLeft' : 'upRight') : 'up') : side ? (inner ? 'left' : 'right') : inner ? 'right' : 'left'
      for (const back of [5.5, 25]) { const x = sx + c.dx * back + rx * lat, z = sz + c.dz * back + rz * lat; if (roadSDF(x, z) < -1) d.rect(x, z, -c.dx, -c.dz, 2.1, 0.85, WHITE, KIND.atlas, 0.15, cell) }
    }
    if ((c.node + c.arm.charCodeAt(0)) % 3 === 0 && c.z !== 390 /* the start straight keeps its grid clear */) { const x = sx + c.dx * 38 + rx * 3.5, z = sz + c.dz * 38 + rz * 3.5; if (Math.abs(roadSDF(x, z) + c.hw - 3.5) < 0.1) d.rect(x, z, -c.dx, -c.dz, 2.4, 1.5, WHITE, KIND.atlas, 0.2, c.arm === 'n' || c.arm === 'e' ? 'SLOW' : '50') }
  }
  for (const nd of INTERSECTIONS) if (nd.arms.n && nd.arms.s && nd.arms.e && nd.arms.w && nd.z > -30) at(nd.x, nd.z).rect(nd.x, nd.z, 1, 0, 6.3, 6.3, YELLOW, KIND.hatch, 0.22)
  /* on the pavement: grates round street trees, tactile paving behind the dropped kerbs */
  for (const t of TREES) if (cityMask(t.x, t.z) > 0.99 && !YARDS.some((y) => y.kind === 'garden' && t.x > y.x0 && t.x < y.x1 && t.z > y.z0 && t.z < y.z1)) { const d = at(t.x, t.z); d.lift = CITY_PLINTH; d.rect(t.x, t.z, 1, 0, 0.72, 0.72, IRON, KIND.atlas, -1, 'grate'); d.lift = 0 }
  for (const c of CROSSWALKS) for (const sg of [1, -1]) {
    let o = c.hw, x = 0, z = 0; do { o += 0.05; x = c.x + c.dz * sg * o; z = c.z - c.dx * sg * o } while (roadSDF(x, z) < 2.05 && o < 16)
    const d = at(x, z); d.lift = CITY_PLINTH; d.rect(x, z, c.dx, c.dz, c.hd, 0.4, [0.4, 0.29, 0.13], KIND.tactile, -1); d.lift = 0
  }
  /* bus bays */
  for (const b of BUS_STOPS) {
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), tx = -fz, tz = fx, d = at(b.x, b.z), o = 1.1 + 1.55, x = b.x + fx * o, z = b.z + fz * o
    for (const e of [-1, 1]) d.rect(x + tx * e * 7, z + tz * e * 7, fx, fz, 1.35, 0.07, YELLOW, KIND.bar, 0.18)
    d.rect(x + fx * 1.35, z + fz * 1.35, tx, tz, 7, 0.07, YELLOW, KIND.bar, 0.18); d.rect(x, z, tx, tz, 1.7, 1.15, YELLOW, KIND.atlas, 0.2, 'BUS')
  }
  /* start line, grid boxes */
  {
    const p = circuitAt(0), d = at(p.x, p.z)
    for (let r = 0; r < 4; r++) for (let i = 0; i < 26; i++) { const lat = -7.8 + 0.3 + i * 0.6, u = (r - 1.5) * 0.6, on = (i + r) % 2 === 0; d.rect(p.x + p.tx * u + p.tz * lat, p.z + p.tz * u - p.tx * lat, p.tx, p.tz, 0.3, 0.3, on ? WHITE : [0.012, 0.012, 0.013], KIND.bar, on ? 0.08 : -1) }
    GRID_SLOTS.forEach((g, i) => {
      const fx = Math.sin(g.yaw), fz = Math.cos(g.yaw), lx = fz, lz = -fx, q = at(g.x, g.z), f = 2.75
      q.rect(g.x + fx * f, g.z + fz * f, lx, lz, 1.25, 0.07, WHITE, KIND.bar, 0.08)
      for (const e of [-1, 1]) q.rect(g.x + fx * (f - 0.6) + lx * e * 1.18, g.z + fz * (f - 0.6) + lz * e * 1.18, fx, fz, 0.6, 0.07, WHITE, KIND.bar, 0.08)
      q.rect(g.x + fx * (f + 1.1), g.z + fz * (f + 1.1), fx, fz, 0.6, 0.6, WHITE, KIND.atlas, 0.08, `P${i + 1}` as Cell)
    })
  }
  return [...chunks.values()].filter((d) => !d.empty).map((d) => d.build())
}
