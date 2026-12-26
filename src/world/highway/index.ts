/**
 * The highway as it is drawn. Built when the mode is entered and thrown away afterwards, see ../create.ts. The road comes first,
 * the rest follows one step a frame while the screen is still black. ./plan.ts decides what stands where, ./strips.ts shapes the
 * ground, ./materials.ts paints it.
 */
import * as THREE from 'three'
import { budget } from '@/core/budget'
import { lerp } from '@/core/rng'
import { runtime } from '@/core/runtime'
import type { Part } from '../create'
import { LodField, type LodLevel } from '../kit/lod'
import { Mesher, release } from '../kit/mesher'
import { nightGlow, solid, textured } from '../kit/solid'
import { treeKit } from '../trees/index'
import { HIGHWAY_LENGTH, LAMP_ARM, LAMP_COUNT, LAMP_HEIGHT, OVERPASSES, RAIL, highwayAt, highwayPos, highwayY, lampS } from './layout'
import { highwayMaterials } from './materials'
import { HUB, MEDIAN, MEDIAN_RUN, WIRES, beam, bridges, farm, lampPost, marker, pylon, railPost, rotor, signage, turbineTower } from './models'
import { CHUNKS, POST_STEP, farms, lampDeck, plantings, pylons, sideRoad, signSpots, turbines, type SideRoad, type Spot } from './plan'
import { signSheet } from './signs'
import { countryPiece, folded, join, makeCountry, makeRows, roadPiece, rounded, sideBanks, sidePaving, sweep, type Country, type Piece } from './strips'

/** Rows of points along the road per piece. Has to be divisible by four, see the loops in ./strips.ts. */
const ROWS = { full: 40, plain: 28 }

function geometry(p: Piece, extra = ''): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), set = (name: string, a: Float32Array, n: number) => g.setAttribute(name, new THREE.BufferAttribute(a, n))
  set('position', p.pos, 3); set('normal', p.nrm, 3); set('aRoad', p.road, 4)
  if (p.uv) set('uv', p.uv, 2)
  if (extra) set(extra, p.extra!, 1)
  g.setIndex(new THREE.BufferAttribute(p.index, 1)); g.computeBoundingSphere()
  return release(g)
}

/** Wires sagging from mast to mast. */
function wires(line: readonly Spot[]): THREE.BufferGeometry {
  const p: number[] = [], N = 12, SAG = 7
  for (let i = 0; i + 1 < line.length; i++) for (const [x, y] of WIRES) {
    const a = line[i], b = line[i + 1], c = Math.cos(a.yaw) * x, s = -Math.sin(a.yaw) * x
    for (let k = 0; k < N; k++) for (const t of [k / N, (k + 1) / N]) p.push(lerp(a.x, b.x, t) + c, lerp(a.y, b.y, t) + y - SAG * 4 * t * (1 - t), lerp(a.z, b.z, t) + s)
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeBoundingSphere()
  return release(g)
}
/** One point for every lamp head and one for every turbine, see glintMaterial. */
function lights(spots: readonly Spot[], m: THREE.Material): THREE.Points {
  const p: number[] = [], c: number[] = [], xz = { x: 0, z: 0 }
  for (let i = 0; i < LAMP_COUNT; i++) for (const lat of [LAMP_ARM, -LAMP_ARM]) { const s = lampS(i); highwayPos(s, lat, xz); p.push(xz.x, highwayY(s) + (lampDeck(i)?.clear ?? LAMP_HEIGHT), xz.z); c.push(7, 5.2, 3.2, 0) }
  for (const t of spots) { p.push(t.x, t.y + (HUB[0] + 2.4) * t.scale, t.z); c.push(12, 0.5, 0.25, 1) }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aGlint', new THREE.Float32BufferAttribute(c, 4))
  const o = new THREE.Points(release(g), m); o.frustumCulled = false; o.name = 'highway-glints'
  return o
}

export function createHighway(): Part & { /** everything stands and has been drawn */ complete(): boolean; /** the road itself and what is too low to show in it: left out of mirror images */ flat: THREE.Object3D } {
  const group = new THREE.Group(), flat = new THREE.Group(); group.name = 'highway'; flat.name = 'highway-road'; group.add(flat)
  const plain = budget().plainRoad, haze = { value: 0 }, atlas = signSheet(plain ? 1024 : 2048), mats = highwayMaterials({ atlas, medianRun: MEDIAN_RUN, haze })
  const wire = new THREE.LineBasicMaterial({ color: '#14171a', transparent: true, opacity: 0.5 })
  const fields: LodField[] = [], woods: LodField[] = [], rows = makeRows(plain ? ROWS.plain : ROWS.full), per = rows.n / CHUNKS
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), at = new THREE.Vector3(), size = new THREE.Vector3(), up = THREE.Object3D.DEFAULT_UP, xz = { x: 0, z: 0 }
  const pose = (x: number, y: number, z: number, yaw: number, k = 1) => m4.compose(at.set(x, y, z), q.setFromAxisAngle(up, yaw), size.setScalar(k))

  const add = (g: THREE.BufferGeometry, m: THREE.Material, name: string, cast = false, parent: THREE.Object3D = group) => { const o = new THREE.Mesh(g, m); o.name = `highway-${name}`; o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; parent.add(o); return o }
  const built = (m: Mesher, mat: THREE.Material, name: string, cast = true) => { if (!m.empty) add(m.build(), mat, name, cast) }
  const field = (count: number, levels: LodLevel[], radius: number, capacity: number, place: (i: number) => THREE.Matrix4, parent: THREE.Object3D = group) => { const f = new LodField(count, levels, () => radius, { capacity }); for (let i = 0; i < count; i++) f.set(i, place(i)); fields.push(f); parent.add(f.group) }
  /** Copies that never change, in one draw call. */
  const copies = (g: THREE.BufferGeometry, m: THREE.Material, n: number, name: string, cast: boolean, place: (i: number) => THREE.Matrix4) => { const o = new THREE.InstancedMesh(g, m, n); for (let i = 0; i < n; i++) o.setMatrixAt(i, place(i)); o.name = `highway-${name}`; o.castShadow = cast; o.receiveShadow = true; o.matrixAutoUpdate = false; o.computeBoundingSphere(); group.add(o) }

  let outside: Country | null = null, inside: Country | null = null, roads: SideRoad[] = [], yards: Spot[] = [], glints: THREE.Points | null = null
  const land = (s: number, lat: number) => (lat < 0 ? inside : outside)!.height(s, lat)
  const country = (c: Country) => {
    const near = plain ? 10 : 20, far = c.side > 0 ? (plain ? 5 : 10) : 5
    for (let i = 0; i < near; i++) add(geometry(countryPiece(c, 0, c.beside, i, near), 'aWood'), mats.country, 'verge').renderOrder = 10
    for (let i = 0; i < far; i++) add(geometry(countryPiece(c, c.beside, c.loops.length - 1, i, far), 'aWood'), mats.country, 'country').renderOrder = 10
  }
  const spots = turbines()
  /** One a frame. A step that returns false is not ready and is asked again. */
  const steps: (() => boolean | void)[] = [
    () => {
      const wide = per * (plain ? 2 : 1), long = per * (plain ? 4 : 2), wall = folded(MEDIAN), rails = ([1, -1] as const).map((s) => rounded(beam(s, plain)))
      for (let i = 0; i < rows.n; i += wide) add(geometry(roadPiece(rows, i, i + wide), 'aCell'), mats.road, 'road', false, flat).renderOrder = 10
      for (let i = 0; i < rows.n; i += long) { add(geometry(sweep(rows, i, i + long, wall)), mats.median, 'median', true); add(geometry(join(rails.map((r) => sweep(rows, i, i + long, r)))), mats.rail, 'rail', true) }
    },
    () => country((outside = makeCountry(rows, 1, plain))),
    () => country((inside = makeCountry(rows, -1, plain))),
    () => {
      roads = OVERPASSES.map((o) => sideRoad(o, land)); yards = farms(roads, land)
      add(geometry(join(roads.map(sidePaving)), 'aCell'), mats.road, 'side-roads', false, flat); add(geometry(join(roads.map(sideBanks)), 'aWood'), mats.country, 'banks')
      const b = bridges(roads); built(b.concrete, textured('concrete', { flat: '#a7a39c' }), 'bridges'); built(b.steel, solid(), 'railings'); built(b.glow, nightGlow(), 'deck-lamps', false)
    },
    () => {
      const step = POST_STEP * (plain ? 2 : 1), n = Math.round(HIGHWAY_LENGTH / step), part = (m: Mesher, material: THREE.Material, cast = false) => ({ geometry: m.build(), material, cast })
      const beside = (s: number, lat: number, yaw: (tx: number, tz: number) => number) => { const p = highwayAt(s); highwayPos(s, lat, xz); return pose(xz.x, highwayY(s), xz.z, yaw(p.tx, p.tz)) }
      field(n * 2, [{ to: 55, parts: [part(railPost(0), solid(), true)] }, { to: plain ? 150 : 260, parts: [part(railPost(1), solid())] }], 1, 420, (i) => { const sg = i % 2 ? 1 : -1; return beside((i >> 1) * step, sg * RAIL, (tx, tz) => Math.atan2(tz * sg, -tx * sg)) }, flat)
      const m = marker(); field(LAMP_COUNT * 2, [{ to: 420, parts: [part(m.body, solid()), part(m.glow, nightGlow())] }], 1, 90, (i) => beside(lampS(i >> 1) + 24, (i % 2 ? 1 : -1) * (RAIL + 1.2), (tx, tz) => Math.atan2(tx, tz)))
      const masts = Array.from({ length: LAMP_COUNT }, (_, i) => i).filter((i) => !lampDeck(i)), a = lampPost(0), b = lampPost(1)
      field(masts.length, [{ to: 130, parts: [part(a.body, solid(), true), part(a.glow, nightGlow())] }, { to: 1500, parts: [part(b.body, solid()), part(b.glow, nightGlow())] }], 11, masts.length, (i) => beside(lampS(masts[i]), 0, (tx, tz) => Math.atan2(tx, tz)))
      const s = signage(signSpots(), land); built(s.steel, solid(), 'sign-steel'); built(s.print, mats.sign, 'signs', false)
    },
    () => {
      copies(turbineTower().build(), solid(), spots.length, 'turbines', true, (i) => { const t = spots[i]; return pose(t.x, t.y, t.z, t.yaw, t.scale) })
      copies(rotor().build(), mats.blades, spots.length, 'rotors', false, (i) => { const t = spots[i], z = (HUB[1] + 0.9) * t.scale; return pose(t.x + Math.sin(t.yaw) * z, t.y + HUB[0] * t.scale, t.z + Math.cos(t.yaw) * z, t.yaw, t.scale) })
      const line = pylons(), a = new Mesher(), b = new Mesher(); copies(pylon(plain).build(), solid(), line.length, 'pylons', false, (i) => pose(line[i].x, line[i].y, line[i].z, line[i].yaw))
      yards.forEach((f, i) => farm(a, b, f.x, f.y, f.z, f.yaw, i)); built(a, solid(), 'farms'); built(b, nightGlow(), 'windows', false)
      group.add(new THREE.LineSegments(wires(line), wire), (glints = lights(spots, mats.glint)))
    },
    // last, because it may have to wait for the city to have grown its trees
    () => {
      const kit = treeKit()
      if (!kit) return false
      const all = plantings(Math.round(Math.max(300, budget().farTrees) * (plain ? 1 : 1.6)), land, roads, [...yards.map((f) => ({ x: f.x, z: f.z, r: 34 })), ...spots.map((t) => ({ x: t.x, z: t.z, r: 20 }))])
      // half the shapes means half the draw calls
      const shapes = plain ? 1 : 2
      for (const kind of ['plane', 'birch', 'pine'] as const) for (let v = 0; v < shapes; v++) { const f = kit.sow(kind, v, all.filter((t) => t.kind === kind && t.variant % shapes === v)); woods.push(f); group.add(f.group) }
      // everything has been set down: the figures behind the ground are no longer needed
      outside = inside = null; roads = yards = []
    },
  ]
  let frames = 0, last = Infinity
  const run = () => { if (steps.length && steps[0]() !== false) { steps.shift(); if (!steps.length) last = frames } }
  run()

  return {
    group, flat,
    complete: () => frames > last + 2,
    update(cam: THREE.Vector3) {
      // textures that are already loaded arrive after this frame; drawing before that would compile every shader twice
      group.visible = frames++ > 0
      run()
      for (let i = 0; i < fields.length; i++) fields[i].update(cam)
      for (let i = 0; i < woods.length; i++) woods[i].update(cam)
      const e = runtime.env
      haze.value = 0.0002 + 0.007 * e.fog
      if (glints) glints.visible = e.night > 0.25
    },
    dispose() {
      for (const f of fields) f.dispose()
      const kit = treeKit()
      for (const f of woods) kit?.clear(f)
      for (const o of group.children) if (o instanceof THREE.InstancedMesh) o.dispose()
      for (const f of [...fields, ...woods]) f.group.removeFromParent()
      group.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
      mats.dispose(); atlas.dispose(); wire.dispose()
    },
  }
}
