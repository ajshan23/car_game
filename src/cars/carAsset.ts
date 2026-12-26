import * as THREE from 'three'
import { asset, loadModel, releaseModel } from '@/core/assets'
import { budget } from '@/core/budget'
import type { CarId } from '@/core/types'
import { SUPERCARS } from './specs'
import { C, CLASS_ROWS, CLASSES, LAMPS, P, PART_COUNT, PARTS, WHEEL_TAGS, type PartName } from './parts'

/**
 * Turns a car GLB (dozens of nodes, a dozen materials) into two merged geometries, opaque and glass. Every vertex carries its part
 * index, which doubles as a rigid bone, and its material class. A whole car, moving panels and wheels included, is two draw calls.
 */
export interface PartRange { part: number; start: number; count: number }
export interface CarLod {
  opaque: THREE.BufferGeometry
  glass: THREE.BufferGeometry
  /** index ranges by part, for cutting a panel out as debris */
  opaqueParts: PartRange[]
  glassParts: PartRange[]
  /** vertex ranges by part, for bending */
  opaqueVerts: PartRange[]
  glassVerts: PartRange[]
}
export interface PartInfo {
  present: boolean
  origin: THREE.Vector3
  min: THREE.Vector3
  max: THREE.Vector3
  /** the part this one is bolted to: a lamp in a bumper, a mirror on a door */
  parent: number
}
export interface Hub { x: number; y: number; z: number; radius: number; width: number; rimRadius: number }
export interface CarAsset {
  id: CarId
  /** the same object as `lod1` when only the light model was loaded */
  hero: CarLod
  lod1: CarLod
  parts: PartInfo[]
  hubs: Hub[]
  min: THREE.Vector3
  max: THREE.Vector3
  exhausts: THREE.Vector3[]
  /** mirror glass, as six numbers a pane: centre, then half size; left, right, inside */
  mirrors: number[][]
  /** by part: a few points spread over the lit surface of a lamp, where its glare comes from */
  glare: THREE.Vector3[][]
  cockpit: THREE.Vector3
  hood: THREE.Vector3 | null
  /** rgb + metalness, then roughness + clearcoat + clearcoat roughness + spare */
  tableA: Float32Array
  tableB: Float32Array
  /** unit axis of the steering wheel, pointing at the driver */
  steerAxis: THREE.Vector3
  /** textures the modeller supplied, if any: tyre relief and instrument display */
  tyreNormal: THREE.Texture | null
  screen: THREE.Texture | null
  /** the plate already carries modelled lettering, so the texture stays blank */
  plateText: boolean
}

interface Look { rgb?: [number, number, number]; metal: number; rough: number; coat: number; coatRough: number }
/** rgb left out = keep the colour the modeller chose */
const LOOKS: Partial<Record<(typeof CLASSES)[number], Look>> = {
  Paint: { metal: 0.3, rough: 0.42, coat: 1, coatRough: 0.03 },
  Carbon: { rgb: [0.016, 0.017, 0.019], metal: 0, rough: 0.42, coat: 1, coatRough: 0.07 },
  Glass: { rgb: [0.01, 0.013, 0.014], metal: 0, rough: 0.03, coat: 0, coatRough: 0 },
  Rubber: { rgb: [0.014, 0.014, 0.015], metal: 0, rough: 0.88, coat: 0, coatRough: 0 },
  Rim: { metal: 0.95, rough: 0.3, coat: 0.5, coatRough: 0.08 },
  Chrome: { metal: 1, rough: 0.1, coat: 0, coatRough: 0 },
  Interior: { metal: 0, rough: 0.72, coat: 0, coatRough: 0 },
  Alcantara: { metal: 0, rough: 0.96, coat: 0, coatRough: 0 },
  Disc: { rgb: [0.34, 0.33, 0.32], metal: 0.9, rough: 0.4, coat: 0, coatRough: 0 },
  Caliper: { metal: 0, rough: 0.4, coat: 1, coatRough: 0.1 },
  Underbody: { rgb: [0.018, 0.018, 0.019], metal: 0, rough: 0.8, coat: 0, coatRough: 0 },
  Grille: { rgb: [0.012, 0.012, 0.013], metal: 0.2, rough: 0.5, coat: 0, coatRough: 0 },
  Plate: { rgb: [0.72, 0.73, 0.7], metal: 0, rough: 0.45, coat: 0, coatRough: 0 },
  LightHead: { rgb: [0.55, 0.57, 0.6], metal: 0.6, rough: 0.18, coat: 1, coatRough: 0.04 },
  LightTail: { rgb: [0.16, 0.005, 0.006], metal: 0, rough: 0.2, coat: 1, coatRough: 0.04 },
  LightBrake: { rgb: [0.2, 0.006, 0.007], metal: 0, rough: 0.2, coat: 1, coatRough: 0.04 },
  LightReverse: { rgb: [0.5, 0.5, 0.5], metal: 0.3, rough: 0.2, coat: 1, coatRough: 0.04 },
  LightIndicator: { rgb: [0.35, 0.13, 0.015], metal: 0, rough: 0.2, coat: 1, coatRough: 0.04 },
  LightLens: { rgb: [0.03, 0.03, 0.03], metal: 0, rough: 0.03, coat: 0, coatRough: 0 },
  Screen: { rgb: [0.004, 0.004, 0.005], metal: 0, rough: 0.12, coat: 0, coatRough: 0 },
  RimBlur: { rgb: [0.3, 0.3, 0.31], metal: 0.9, rough: 0.36, coat: 0, coatRough: 0 },
}

/** Nearest ancestor (or self) that names a part; everything fixed to the shell belongs to Body. */
function partOf(o: THREE.Object3D | null): number {
  for (; o; o = o.parent) {
    const i = P[o.name as PartName]
    if (i !== undefined) return i
    if (/^(Body|Roof|Interior)/.test(o.name)) return P.Body
  }
  return P.Body
}
const isGlassClass = (c: number) => c === C.Glass || c === C.LightLens || c === C.RimBlur

interface Raw { part: number; cls: number; pos: Float32Array; nrm: Float32Array; uv: Float32Array; ao: Float32Array | null; idx: Uint32Array }

function collect(root: THREE.Object3D, classOf: (m: THREE.Material) => number): Raw[] {
  root.updateMatrixWorld(true)
  const out: Raw[] = [], v = new THREE.Vector3(), nm = new THREE.Matrix3()
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const g = mesh.geometry, p = g.getAttribute('position'), n = g.getAttribute('normal'), t = g.getAttribute('uv'), count = p.count
    const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), uv = new Float32Array(count * 2)
    nm.getNormalMatrix(mesh.matrixWorld)
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray(pos, i * 3)
      if (n) v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize().toArray(nrm, i * 3)
      if (t) { uv[i * 2] = t.getX(i); uv[i * 2 + 1] = t.getY(i) }
    }
    const src = g.index, m = src ? src.count : count, idx = new Uint32Array(m)
    for (let i = 0; i < m; i++) idx[i] = src ? src.getX(i) : i
    if (mesh.matrixWorld.determinant() < 0) for (let i = 0; i < m; i += 3) { const a = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = a }
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    out.push({ part: partOf(mesh), cls: classOf(mat), pos, nrm, uv, ao: null, idx })
  })
  return out
}

/** Box made of merged raw geometry, used for the structure behind bumpers and bonnet. */
function rawBox(part: number, cls: number, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, ao = 0.5): Raw {
  const g = new THREE.BoxGeometry(sx, sy, sz, Math.max(1, Math.round(sx / 0.12)), Math.max(1, Math.round(sy / 0.12)), Math.max(1, Math.round(sz / 0.12))).translate(cx, cy, cz)
  const pos = g.getAttribute('position').array as Float32Array
  return { part, cls, pos, nrm: g.getAttribute('normal').array as Float32Array, uv: g.getAttribute('uv').array as Float32Array, ao: new Float32Array(pos.length / 3).fill(ao), idx: Uint32Array.from(g.index!.array) }
}

/**
 * What the eye sees of a fast wheel: the spokes smeared around the axle. Rasterise the rim into polar bins, average each radius,
 * and build a disc whose opacity is the fraction of the circle covered by metal.
 */
function blurDisc(raws: Raw[], part: number, hub: Hub, NR: number, SEG: number): Raw | null {
  const NA = 144, R = hub.rimRadius, side = Math.sign(hub.x) || 1
  const hit = new Float32Array(NR * NA).fill(-1)
  for (const r of raws) {
    if (r.part !== part || r.cls !== C.Rim) continue
    for (let i = 0; i < r.idx.length; i += 3) {
      const a = r.idx[i] * 3, b = r.idx[i + 1] * 3, c = r.idx[i + 2] * 3
      const q = [a, b, c].map((k) => [(r.pos[k] - hub.x) * side, r.pos[k + 1] - hub.y, r.pos[k + 2] - hub.z])
      const span = Math.max(Math.hypot(q[1][1] - q[0][1], q[1][2] - q[0][2]), Math.hypot(q[2][1] - q[0][1], q[2][2] - q[0][2]), Math.hypot(q[2][1] - q[1][1], q[2][2] - q[1][2]))
      const n = Math.min(24, Math.max(1, Math.ceil(span / (R / NR) * 1.5)))
      for (let u = 0; u <= n; u++) for (let w = 0; w <= n - u; w++) {
        const s = u / n, t = w / n, o = 1 - s - t
        const x = q[0][0] * o + q[1][0] * s + q[2][0] * t, y = q[0][1] * o + q[1][1] * s + q[2][1] * t, z = q[0][2] * o + q[1][2] * s + q[2][2] * t
        const rr = Math.hypot(y, z) / R, ri = Math.min(NR - 1, Math.floor(rr * NR)), ai = Math.floor(((Math.atan2(z, y) / (Math.PI * 2)) % 1 + 1) % 1 * NA) % NA
        // only the visible half of the wheel counts as spoke
        if (x > 0 && x + 0.2 > hit[ri * NA + ai]) hit[ri * NA + ai] = x + 0.2
      }
    }
  }
  const cover: number[] = [], depth: number[] = []
  let any = false
  for (let r = 0; r < NR; r++) {
    let n = 0, d = 0
    for (let a = 0; a < NA; a++) if (hit[r * NA + a] > 0) { n++; d += hit[r * NA + a] - 0.2 }
    cover.push(n / NA); depth.push(n ? d / n : NaN); if (n) any = true
  }
  if (!any) return null
  for (let r = 0; r < NR; r++) if (Number.isNaN(depth[r])) depth[r] = depth.find((d, i) => i > r && !Number.isNaN(d)) ?? depth[Math.max(0, r - 1)] ?? 0
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = []
  for (let r = 0; r <= NR; r++) {
    const k = Math.min(NR - 1, r), rad = (r / NR) * R, x = hub.x + side * (depth[k] + 0.002)
    const slope = (depth[Math.min(NR - 1, k + 1)] - depth[Math.max(0, k - 1)]) / ((2 * R) / NR), l = Math.hypot(1, slope)
    for (let a = 0; a <= SEG; a++) {
      const t = (a / SEG) * Math.PI * 2, cy = Math.cos(t), cz = Math.sin(t)
      pos.push(x, hub.y + cy * rad, hub.z + cz * rad); nrm.push(side / l, (-slope / l) * cy, (-slope / l) * cz); uv.push(cover[k], r / NR)
      if (r < NR && a < SEG) { const i = r * (SEG + 1) + a, j = i + SEG + 1; side > 0 ? idx.push(i, i + 1, j, i + 1, j + 1, j) : idx.push(i, j, i + 1, i + 1, j, j + 1) }
    }
  }
  return { part: P[`Caliper_${PARTS[part].slice(6)}` as PartName], cls: C.RimBlur, pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), ao: null, idx: new Uint32Array(idx) }
}

function merge(raws: Raw[]): { geometry: THREE.BufferGeometry; parts: PartRange[]; verts: PartRange[] } {
  raws.sort((a, b) => a.part - b.part)
  let nv = 0, ni = 0
  for (const r of raws) { nv += r.pos.length / 3; ni += r.idx.length }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), info = new Uint8Array(nv * 4), skin = new Uint8Array(nv * 4), weight = new Uint8Array(nv * 4), idx = new Uint32Array(ni)
  const parts: PartRange[] = [], verts: PartRange[] = []
  let v = 0, i = 0
  for (const r of raws) {
    const n = r.pos.length / 3
    pos.set(r.pos, v * 3); nrm.set(r.nrm, v * 3); uv.set(r.uv, v * 2)
    for (let k = 0; k < n; k++) {
      const o = (v + k) * 4
      info[o] = r.cls; info[o + 1] = r.part; info[o + 2] = r.ao ? Math.round(THREE.MathUtils.clamp(r.ao[k], 0, 1) * 255) : 255
      skin[o] = r.part; weight[o] = 255
    }
    for (let k = 0; k < r.idx.length; k++) idx[i + k] = r.idx[k] + v
    const last = parts[parts.length - 1]
    if (last?.part === r.part) last.count += r.idx.length
    else parts.push({ part: r.part, start: i, count: r.idx.length })
    const lv = verts[verts.length - 1]
    if (lv?.part === r.part) lv.count += n
    else verts.push({ part: r.part, start: v, count: n })
    v += n; i += r.idx.length
  }
  const g = new THREE.BufferGeometry(), p = new THREE.BufferAttribute(pos, 3), n = new THREE.BufferAttribute(nrm, 3)
  g.setAttribute('position', p); g.setAttribute('normal', n)
  // the same buffers double as rest pose until a crash gives a car its own copy
  g.setAttribute('aRest', p); g.setAttribute('aRestN', n)
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4))
  g.setAttribute('skinIndex', new THREE.BufferAttribute(skin, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4, true))
  g.setAttribute('aDmg', new THREE.BufferAttribute(new Uint8Array(nv * 4), 4, true))
  g.setIndex(new THREE.BufferAttribute(idx, 1))
  return { geometry: g, parts, verts }
}

const smooth = (a: number, b: number, x: number) => { const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

/** Cheap baked occlusion where screen-space AO cannot reach: wheel wells, floor, footwells, rim barrels. */
function bakeAo(raws: Raw[], hubs: Hub[], h: number) {
  for (const r of raws) {
    if (r.ao) continue
    const n = r.pos.length / 3, ao = (r.ao = new Float32Array(n).fill(1))
    const wheel = r.part >= P.Wheel_FL && r.part <= P.Wheel_RR ? hubs[r.part - P.Wheel_FL] : null
    for (let i = 0; i < n; i++) {
      const x = r.pos[i * 3], y = r.pos[i * 3 + 1], z = r.pos[i * 3 + 2]
      if (wheel) {
        if (r.cls === C.Rubber) { const rr = Math.hypot(y - wheel.y, z - wheel.z) / wheel.radius; ao[i] = 0.55 + 0.45 * smooth(1.02, 0.85, rr) }
        else { const depth = (wheel.x - x) * Math.sign(wheel.x) + wheel.width * 0.5; ao[i] = 1 - 0.8 * smooth(0.04, wheel.width * 0.8, depth) }
        continue
      }
      if (r.cls === C.Interior || r.cls === C.Alcantara) { ao[i] = 0.25 + 0.6 * smooth(h * 0.25, h * 0.8, y); continue }
      let a = 0.35 + 0.65 * smooth(0.02, 0.3, y)
      for (const hub of hubs) {
        const d = Math.hypot(y - hub.y, z - hub.z) / hub.radius
        const inside = smooth(0, 0.05, Math.abs(hub.x) + hub.width * 0.5 - 0.015 - Math.abs(x)) * (x * hub.x > 0 ? 1 : 0)
        a = Math.min(a, 1 - 0.85 * inside * smooth(1.45, 1.2, d))
      }
      ao[i] = a
    }
  }
}

function build(id: CarId, heroRoot: THREE.Object3D, lodRoot: THREE.Object3D): CarAsset {
  const tableA = new Float32Array(CLASS_ROWS * 4), tableB = new Float32Array(CLASS_ROWS * 4)
  const setRow = (row: number, l: Look, rgb: ArrayLike<number>) => { tableA.set([rgb[0], rgb[1], rgb[2], l.metal], row * 4); tableB.set([l.rough, l.coat, l.coatRough, 0], row * 4) }
  CLASSES.forEach((name, i) => { const l = LOOKS[name]!; setRow(i, l, l.rgb ?? [0.4, 0.4, 0.4]) })
  const unknown = new Map<string, number>()
  let tyreNormal: THREE.Texture | null = null, screen: THREE.Texture | null = null
  const classOf = (m: THREE.Material): number => {
    const name = m.name.replace(/[._]\d+$/, ''), known = C[name as keyof typeof C], std = m as THREE.MeshStandardMaterial
    if (known === C.Rubber) tyreNormal ??= std.normalMap
    if (known === C.Screen) screen ??= std.emissiveMap ?? std.map
    if (known !== undefined) {
      const l = LOOKS[name as keyof typeof LOOKS]!
      if (!l.rgb && std.color) setRow(known, l, std.color.toArray())
      return known
    }
    let row = unknown.get(name)
    if (row === undefined) {
      row = Math.min(CLASS_ROWS - 1, CLASSES.length + unknown.size); unknown.set(name, row)
      setRow(row, { metal: std.metalness ?? 0, rough: std.roughness ?? 0.6, coat: 0, coatRough: 0.1 }, std.color?.toArray() ?? [0.3, 0.3, 0.3])
    }
    return row
  }
  const lodRaw = collect(lodRoot, classOf), heroRaw = heroRoot === lodRoot ? lodRaw : collect(heroRoot, classOf)
  const parts: PartInfo[] = PARTS.map(() => ({ present: false, origin: new THREE.Vector3(), min: new THREE.Vector3(1e9, 1e9, 1e9), max: new THREE.Vector3(-1e9, -1e9, -1e9), parent: 0 }))
  const v = new THREE.Vector3(), min = new THREE.Vector3(1e9, 1e9, 1e9), max = new THREE.Vector3(-1e9, -1e9, -1e9)
  for (const r of heroRaw) {
    const p = parts[r.part]; p.present = true
    for (let i = 0; i < r.pos.length; i += 3) { v.fromArray(r.pos, i); p.min.min(v); p.max.max(v); min.min(v); max.max(v) }
  }
  heroRoot.traverse((o) => { const i = P[o.name as PartName]; if (i !== undefined) o.getWorldPosition(parts[i].origin) })
  const locate = (name: string) => { const o = heroRoot.getObjectByName(name); return o ? o.getWorldPosition(new THREE.Vector3()) : null }

  const hubs = WHEEL_TAGS.map((t): Hub => {
    const p = parts[P[`Wheel_${t}`]], c = p.min.clone().add(p.max).multiplyScalar(0.5)
    if (p.origin.lengthSq() > 0) c.copy(p.origin)
    let rim = 0
    for (const r of heroRaw) if (r.part === P[`Wheel_${t}`] && r.cls === C.Rim) for (let i = 0; i < r.pos.length; i += 3) rim = Math.max(rim, Math.hypot(r.pos[i + 1] - c.y, r.pos[i + 2] - c.z))
    const radius = (p.max.y - p.min.y) / 2 || 0.34
    return { x: c.x, y: c.y, z: c.z, radius, width: p.max.x - p.min.x || 0.25, rimRadius: rim || radius * 0.7 }
  })
  WHEEL_TAGS.forEach((t, i) => { const h = hubs[i]; parts[P[`Wheel_${t}`]].origin.set(h.x, h.y, h.z); parts[P[`Caliper_${t}`]].origin.set(h.x, h.y, h.z) })

  // hinges: trust the modelled origin unless it sits in the middle of the part (placeholders do that)
  const hinge = (name: PartName, fx: number, fy: number, fz: number) => {
    const p = parts[P[name]]; if (!p.present) return
    const s = v.copy(p.max).sub(p.min), c = p.min.clone().add(p.max).multiplyScalar(0.5)
    if (p.origin.distanceTo(c) < Math.max(s.x, s.y, s.z) * 0.12 || p.origin.lengthSq() === 0) p.origin.set(p.min.x + s.x * fx, p.min.y + s.y * fy, p.min.z + s.z * fz)
  }
  hinge('Hood', 0.5, 0.6, 0); hinge('Door_L', 0.5, 0.5, 1); hinge('Door_R', 0.5, 0.5, 1); hinge('Bumper_F', 0.5, 0.9, 0.2); hinge('Bumper_R', 0.5, 0.9, 0.8)
  hinge('Mirror_L', 0, 0.3, 0.5); hinge('Mirror_R', 1, 0.3, 0.5); hinge('Wing', 0.5, 0, 0.5); hinge('Splitter', 0.5, 0.5, 0); hinge('Diffuser', 0.5, 0.8, 1)
  hinge('Skirt_L', 0.3, 0.8, 0.5); hinge('Skirt_R', 0.7, 0.8, 0.5)

  const within = (child: number, parent: number, pad: number) => {
    const c = parts[child], q = parts[parent]
    if (!c.present || !q.present) return false
    const x = (c.min.x + c.max.x) / 2, y = (c.min.y + c.max.y) / 2, z = (c.min.z + c.max.z) / 2
    return x > q.min.x - pad && x < q.max.x + pad && y > q.min.y - pad && y < q.max.y + pad && z > q.min.z - pad && z < q.max.z + pad
  }
  for (let i = P.Light_Head_L; i <= P.Light_Indicator_RR; i++) parts[i].parent = within(i, P.Bumper_F, 0.03) ? P.Bumper_F : within(i, P.Bumper_R, 0.03) ? P.Bumper_R : P.Body
  for (const s of ['L', 'R'] as const) {
    const door = parts[P[`Door_${s}`]], mirror = parts[P[`Mirror_${s}`]]
    if (door.present) {
      if (mirror.present && mirror.origin.z < door.max.z + 0.05 && mirror.origin.z > door.min.z) mirror.parent = P[`Door_${s}`]
      parts[P[`Glass_Side_${s}`]].parent = P[`Door_${s}`]
    }
  }
  parts[P.Splitter].parent = P.Bumper_F
  parts[P.Diffuser].parent = P.Bumper_R

  const extra: Raw[] = []
  const inner = (part: number, src: PartInfo, make: (c: THREE.Vector3, s: THREE.Vector3) => Raw[]) => {
    if (!src.present) return
    const s = src.max.clone().sub(src.min), c = src.min.clone().add(src.max).multiplyScalar(0.5)
    parts[part].present = true; parts[part].origin.copy(c); extra.push(...make(c, s))
  }
  inner(P.Inner_F, parts[P.Bumper_F], (c, s) => {
    const z = src(parts[P.Bumper_F], 0.12)
    return [rawBox(P.Inner_F, C.Underbody, c.x, c.y, z - 0.09, s.x * 0.8, s.y * 0.72, 0.05, 0.35), rawBox(P.Inner_F, C.Disc, c.x, c.y + s.y * 0.1, z, s.x * 0.74, 0.1, 0.07, 0.6),
      rawBox(P.Inner_F, C.Grille, c.x, c.y - s.y * 0.12, z - 0.05, s.x * 0.5, s.y * 0.42, 0.04, 0.55)]
  })
  inner(P.Inner_R, parts[P.Bumper_R], (c, s) => {
    const z = parts[P.Bumper_R].min.z + s.z * 0.55
    return [rawBox(P.Inner_R, C.Underbody, c.x, c.y, z + 0.09, s.x * 0.8, s.y * 0.72, 0.05, 0.35), rawBox(P.Inner_R, C.Disc, c.x, c.y + s.y * 0.1, z, s.x * 0.72, 0.1, 0.07, 0.6)]
  })
  inner(P.Inner_H, parts[P.Hood], (c, s) => [rawBox(P.Inner_H, C.Underbody, c.x, parts[P.Hood].min.y - 0.1, c.z, s.x * 0.86, 0.04, s.z * 0.86, 0.3),
    rawBox(P.Inner_H, C.Interior, c.x, parts[P.Hood].min.y - 0.06, c.z, s.x * 0.5, 0.1, s.z * 0.5, 0.4)])

  const h = max.y
  const lodOf = (raws: Raw[], rings: number, segments: number): CarLod => {
    const all = raws.concat(extra.map((r) => ({ ...r })))
    WHEEL_TAGS.forEach((t, i) => { const d = blurDisc(raws, P[`Wheel_${t}`], hubs[i], rings, segments); if (d) all.push(d) })
    bakeAo(all, hubs, h)
    plateUv(all)
    const o = merge(all.filter((r) => !isGlassClass(r.cls))), g = merge(all.filter((r) => isGlassClass(r.cls)))
    return { opaque: o.geometry, glass: g.geometry, opaqueParts: o.parts, glassParts: g.parts, opaqueVerts: o.verts, glassVerts: g.verts }
  }
  const light = lodOf(lodRaw, 8, 24)
  const rimRow = C.Rim * 4, blur = C.RimBlur * 4
  tableA.set(tableA.subarray(rimRow, rimRow + 4), blur)

  return {
    id, hero: heroRoot === lodRoot ? light : lodOf(heroRaw, 26, 48), lod1: light, parts, hubs, min, max, tableA, tableB,
    exhausts: ['Exhaust_L', 'Exhaust_R'].map(locate).filter((p): p is THREE.Vector3 => !!p),
    mirrors: findMirrors(heroRaw, h),
    glare: parts.map((q, i) => (q.present && LIT.has(PARTS[i]) ? glarePoints(heroRaw, i, PARTS[i].includes('Head') || PARTS[i].includes('_F') ? 1 : -1) : [])),
    cockpit: locate('Cam_Cockpit') ?? new THREE.Vector3(0.35, h * 0.85, 0), hood: locate('Cam_Hood'),
    steerAxis: steeringAxis(heroRaw), tyreNormal, screen, plateText: hasLettering(heroRaw),
  }
}
/** Bright glass that faces the driver: one pane on each door mirror, one below the roof. */
function findMirrors(raws: Raw[], h: number): number[][] {
  const box = [0, 1, 2].map(() => [1e9, 1e9, 1e9, -1e9, -1e9, -1e9])
  for (const r of raws) if (r.cls === C.Chrome && !(r.part >= P.Wheel_FL && r.part <= P.Caliper_RR)) for (let i = 0; i < r.pos.length; i += 3) {
    if (r.nrm[i + 2] > -0.55) continue
    const x = r.pos[i], y = r.pos[i + 1], z = r.pos[i + 2]
    const k = r.part === P.Mirror_L ? 0 : r.part === P.Mirror_R ? 1 : y > h * 0.66 && z > 0 && Math.abs(x) < 0.3 ? 2 : -1
    if (k < 0) continue
    const b = box[k]; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.min(b[2], z); b[3] = Math.max(b[3], x); b[4] = Math.max(b[4], y); b[5] = Math.max(b[5], z)
  }
  return box.map((b) => (b[3] < b[0] ? [0, -9, 0, 0, 0, 0] : [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2, (b[3] - b[0]) / 2, (b[4] - b[1]) / 2, (b[5] - b[2]) / 2]))
}
const LIT = new Set<string>(LAMPS), LIT_CLASS = new Set<number>([C.LightHead, C.LightTail, C.LightBrake, C.LightReverse, C.LightIndicator])
/** Up to four well separated vertices of the emissive surface; a light blade glows along its length, not in the middle of its box. */
function glarePoints(raws: Raw[], part: number, dir: number): THREE.Vector3[] {
  const all: THREE.Vector3[] = [], mid = new THREE.Vector3()
  for (const r of raws) if (r.part === part && LIT_CLASS.has(r.cls)) for (let i = 0; i < r.pos.length; i += 3) all.push(new THREE.Vector3(r.pos[i], r.pos[i + 1], r.pos[i + 2]))
  if (!all.length) return []
  for (const p of all) mid.add(p)
  mid.multiplyScalar(1 / all.length)
  const out = [all.reduce((a, b) => (b.distanceToSquared(mid) < a.distanceToSquared(mid) ? b : a))]
  while (out.length < 4) {
    let best = all[0], far = 0
    for (const p of all) { let d = 1e9; for (const o of out) d = Math.min(d, p.distanceToSquared(o)); if (d > far) { far = d; best = p } }
    if (far < 0.18 * 0.18) break
    out.push(best)
  }
  return out.map((p) => p.clone().setZ(p.z + dir * 0.02))
}

/** z of the plane `depth` metres behind the front of a bumper */
const src = (p: PartInfo, depth: number) => p.max.z - Math.max(depth, (p.max.z - p.min.z) * 0.45)

/** Anything dark modelled right on top of a number plate is its lettering. */
function hasLettering(raws: Raw[]): boolean {
  for (const r of raws) {
    if (r.cls !== C.Plate || r.part >= P.Wheel_FL) continue
    const lo = new THREE.Vector3(1e9, 1e9, 1e9), hi = new THREE.Vector3(-1e9, -1e9, -1e9), v = new THREE.Vector3()
    for (let i = 0; i < r.pos.length; i += 3) { v.fromArray(r.pos, i); lo.min(v); hi.max(v) }
    if (hi.x - lo.x > 0.8) continue
    let n = 0
    for (const o of raws) if (o.cls !== C.Plate && o.part === r.part) for (let i = 0; i < o.pos.length; i += 3) if (o.pos[i] > lo.x && o.pos[i] < hi.x && o.pos[i + 1] > lo.y && o.pos[i + 1] < hi.y && Math.abs(o.pos[i + 2] - (lo.z + hi.z) / 2) < 0.012 + (hi.z - lo.z) / 2) n++
    if (n > 60) return true
  }
  return false
}

/** Number plates get UVs from their own extents, so one texture fits whatever the modeller exported. */
function plateUv(raws: Raw[]) {
  for (const r of raws) {
    if (r.cls !== C.Plate) continue
    const n = r.pos.length / 3
    for (const front of [true, false]) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9
      for (let i = 0; i < n; i++) if (r.pos[i * 3 + 2] > 0 === front) { x0 = Math.min(x0, r.pos[i * 3]); x1 = Math.max(x1, r.pos[i * 3]); y0 = Math.min(y0, r.pos[i * 3 + 1]); y1 = Math.max(y1, r.pos[i * 3 + 1]) }
      for (let i = 0; i < n; i++) if (r.pos[i * 3 + 2] > 0 === front) { const u = (r.pos[i * 3] - x0) / (x1 - x0 || 1); r.uv[i * 2] = front ? u : 1 - u; r.uv[i * 2 + 1] = (r.pos[i * 3 + 1] - y0) / (y1 - y0 || 1) }
    }
  }
}

/** A steering wheel is flat, so its axis is the direction of least spread, whichever way the exporter oriented it. */
function steeringAxis(raws: Raw[]): THREE.Vector3 {
  const pts: number[] = []
  for (const r of raws) if (r.part === P.SteeringWheel) for (let i = 0; i < r.pos.length; i++) pts.push(r.pos[i])
  const axis = new THREE.Vector3(0, 0.35, -1).normalize(), n = pts.length / 3
  if (!n) return axis
  const c = new THREE.Vector3(), d = new THREE.Vector3(), best = axis.clone()
  for (let i = 0; i < n; i++) c.add(d.set(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]))
  c.multiplyScalar(1 / n)
  let low = Infinity
  // columns tilt between horizontal and nearly upright (buses), so a one-dimensional search is enough
  for (let a = 0; a <= 75; a++) {
    d.set(0, Math.sin((a * Math.PI) / 180), -Math.cos((a * Math.PI) / 180))
    let s = 0
    for (let i = 0; i < n; i++) { const q = (pts[i * 3] - c.x) * d.x + (pts[i * 3 + 1] - c.y) * d.y + (pts[i * 3 + 2] - c.z) * d.z; s += q * q }
    if (s < low) { low = s; best.copy(d) }
  }
  return best
}

const cache = new Map<CarId, Promise<CarAsset>>()
const ready = new Map<CarId, CarAsset>()
export function loadCar(id: CarId): Promise<CarAsset> {
  let p = cache.get(id)
  if (!p) {
    const light = asset(`models/${id}_lod1.glb`), { cars } = budget(), fine = cars === 'light' ? null : asset(`models/${id}${cars === 'mid' && id in SUPERCARS ? '_mid' : ''}.glb`)
    // without a network only what earlier visits have stored is there, and those may have been content with the light models
    p = Promise.all([loadModel(light), fine ? loadModel(fine).catch(() => null) : null]).then(([b, a]) => { const car = build(id, (a ?? b).scene, b.scene); releaseModel(light); if (fine) releaseModel(fine); ready.set(id, car); return car })
    cache.set(id, p)
    // no network for a moment must not mean invisible cars for the rest of the visit: ask again a little later
    p.catch(() => setTimeout(() => cache.delete(id), 4000))
  }
  return p
}
/** Synchronous access once loaded; starts loading otherwise. */
export function peekCar(id: CarId): CarAsset | null { const a = ready.get(id); if (!a) void loadCar(id); return a ?? null }
export { PART_COUNT }
