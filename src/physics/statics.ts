import RAPIER from '@dimforge/rapier3d-compat'
import type { CollisionEvent } from '@/core/events'
import { smoothstep } from '@/core/rng'
import { CITY_PLINTH, GUARDRAILS, KERB_RAMP, MAP_HALF, RACE_BARRIERS, cityMask, roadSDF, surfaceHeight, terrainHeight, type Barrier } from '@/world/layout'
import { OBSTACLES } from '@/world/placements'
import { HIGHWAY_LENGTH, MEDIAN_HW, OVERPASSES, PIER_LAT, RAIL, highwayAt, highwayHeight, highwayPos, highwayY } from '@/world/highway/layout'
import { MEMBER } from './groups'

export interface StaticInfo { kind: CollisionEvent['other']; material: NonNullable<CollisionEvent['otherMaterial']> }
const FRICTION = { concrete: 0.55, glass: 0.3, metal: 0.35, wood: 0.6, stone: 0.6 } as const
const yawQuat = (a: number) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) })

const STEP = 2, N = (MAP_HALF * 2) / STEP + 1
/** Roads run along round coordinates. Shifting the grid keeps rays and hulls off its exact edges there. */
const SHIFT = 0.37

/**
 * Ground for bodies, wheels never touch it. The 2 m grid cannot hold a 15 cm kerb, so the plinth is eroded by one
 * cell: the mesh is never above the real surface and a car cruising along the kerb never scrapes on thin air.
 */
function ground(world: RAPIER.World): RAPIER.Collider {
  const plinth = new Float32Array(N * N), base = new Float32Array(N * N)
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = -MAP_HALF + j * STEP + SHIFT, z = -MAP_HALF + i * STEP + SHIFT, c = cityMask(x, z)
    base[j * N + i] = terrainHeight(x, z)
    if (c > 0) plinth[j * N + i] = CITY_PLINTH * c * smoothstep(0, KERB_RAMP, roadSDF(x, z))
  }
  const h = new Float32Array(N * N)
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let p = plinth[j * N + i]
    if (p > 0) for (let b = Math.max(0, j - 1); b <= Math.min(N - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(N - 1, i + 1); a++) p = Math.min(p, plinth[b * N + a])
    h[j * N + i] = base[j * N + i] + p - 0.004
  }
  // Rapier stores heights column by column: rows run along z, columns along x
  return world.createCollider(RAPIER.ColliderDesc.heightfield(N - 1, N - 1, h, { x: MAP_HALF * 2, y: 1, z: MAP_HALF * 2 }, RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES)
    .setTranslation(SHIFT, 0, SHIFT).setFriction(0.5).setRestitution(0.05).setCollisionGroups(MEMBER.ground))
}

/**
 * One segment of a chain of barriers. The ends taper back behind the neighbours' faces, so a car sliding along the
 * chain never catches the corner of the next piece.
 */
function segment(b: Barrier, y0: number, y1: number, half: number): RAPIER.ColliderDesc {
  const l = b.length / 2, e = l + 0.55, pts: number[] = []
  for (const y of [y0, y1]) for (const s of [1, -1]) pts.push(s * half, y, l, s * half, y, -l, s * half * 0.35, y, e, s * half * 0.35, y, -e)
  return RAPIER.ColliderDesc.convexHull(new Float32Array(pts))!.setTranslation(b.x, 0, b.z).setRotation(yawQuat(b.yaw))
}

export interface Statics { info: Map<number, StaticInfo>; setRaceBarriers(on: boolean): void }

/** Everything that never moves. Colliders without a body are fixed. */
export function buildStatics(world: RAPIER.World): Statics {
  const info = new Map<number, StaticInfo>()
  const add = (d: RAPIER.ColliderDesc, i: StaticInfo) => { const c = world.createCollider(d.setCollisionGroups(MEMBER.static)); info.set(c.handle, i); return c }
  const g = ground(world)
  info.set(g.handle, { kind: 'ground', material: 'ground' })
  for (const o of OBSTACLES) {
    const d = o.shape === 'box' ? RAPIER.ColliderDesc.cuboid(o.hx, o.hy, o.hz) : RAPIER.ColliderDesc.cylinder(o.hy, o.hx)
    add(d.setTranslation(o.x, o.y, o.z).setRotation(yawQuat(o.yaw)).setFriction(FRICTION[o.material]).setRestitution(0.1), { kind: 'static', material: o.material })
  }
  for (const b of GUARDRAILS) {
    const y = terrainHeight(b.x, b.z)
    // W-beam: slick steel that bends rather than bounces
    add(segment(b, y - 0.6, y + 0.82, 0.1).setFriction(0.12).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setRestitution(0).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min), { kind: 'barrier', material: 'metal' })
  }
  const blocks = RACE_BARRIERS.map((b) => {
    const y = surfaceHeight(b.x, b.z)
    const c = add(segment(b, y - 0.3, y + 0.95, 0.26).setFriction(0.45).setRestitution(0.08), { kind: 'barrier', material: 'concrete' })
    c.setEnabled(false)
    return c
  })
  // invisible edge of the world, well above any jump
  const m = MAP_HALF - 1.5
  for (const [x, z, hx, hz] of [[m + 2, 0, 2, MAP_HALF + 4], [-m - 2, 0, 2, MAP_HALF + 4], [0, m + 2, MAP_HALF + 4, 2], [0, -m - 2, MAP_HALF + 4, 2]])
    add(RAPIER.ColliderDesc.cuboid(hx, 60, hz).setTranslation(x, 40, z).setFriction(0.1).setRestitution(0), { kind: 'static', material: 'stone' })
  return { info, setRaceBarriers(on) { for (const c of blocks) if (c.isEnabled() !== on) c.setEnabled(on) } }
}

/** The ring road: median, both rails, the piers of the overpasses, and ground for whoever ends up on the roof. */
export function buildHighway(world: RAPIER.World, info: Map<number, StaticInfo>) {
  const add = (d: RAPIER.ColliderDesc, i: StaticInfo) => { const c = world.createCollider(d.setCollisionGroups(MEMBER.static)); info.set(c.handle, i) }
  const n = Math.round(HIGHWAY_LENGTH / 12), step = HIGHWAY_LENGTH / n, p = { x: 0, z: 0 }
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * step, t = highwayAt(s), yaw = Math.atan2(t.tx, t.tz), y = highwayY(s)
    for (const lat of [0, RAIL, -RAIL]) {
      highwayPos(s, lat, p)
      const b = { x: p.x, z: p.z, yaw, length: step * (1 - t.k * lat) }
      // the road climbs at most 40 cm within a segment, so each reaches a little further down and up than what is drawn
      if (lat === 0) add(segment(b, y - 0.6, y + 1.3, MEDIAN_HW).setFriction(0.3).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setRestitution(0.05), { kind: 'barrier', material: 'concrete' })
      else add(segment(b, y - 0.6, y + 1.3, 0.12).setFriction(0.12).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setRestitution(0).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min), { kind: 'barrier', material: 'metal' })
    }
  }
  for (const o of OVERPASSES) for (const lat of [PIER_LAT, -PIER_LAT]) {
    highwayPos(o.s + lat * Math.tan(o.skew), lat, p); const t = highwayAt(o.s)
    add(RAPIER.ColliderDesc.cuboid(0.6, 4, o.hw).setTranslation(p.x, highwayY(o.s) + 3, p.z).setRotation(yawQuat(Math.atan2(t.tx, t.tz))).setFriction(0.55).setRestitution(0.1), { kind: 'static', material: 'concrete' })
  }
  const across = [-120, -60, -30, -22, -17.6, 0, 17.6, 22, 30, 60, 120], w = across.length, verts = new Float32Array(n * w * 3), idx = new Uint32Array(n * (w - 1) * 6)
  for (let i = 0; i < n; i++) for (let j = 0; j < w; j++) { highwayPos(i * step, across[j], p); const o = (i * w + j) * 3; verts[o] = p.x; verts[o + 1] = highwayHeight(p.x, p.z) - 0.02; verts[o + 2] = p.z }
  for (let i = 0, o = 0; i < n; i++) for (let j = 0; j + 1 < w; j++) { const a = i * w + j, b = a + 1, c = ((i + 1) % n) * w + j, d = c + 1; idx.set([a, b, c, b, d, c], o); o += 6 }
  const g = world.createCollider(RAPIER.ColliderDesc.trimesh(verts, idx, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.5).setRestitution(0.05).setCollisionGroups(MEMBER.ground))
  info.set(g.handle, { kind: 'ground', material: 'ground' })
}

/** Endless flat ground for the proving-ground tests. */
export function buildFlat(world: RAPIER.World): Statics {
  const c = world.createCollider(RAPIER.ColliderDesc.cuboid(20000, 5, 20000).setTranslation(0, -5, 0).setFriction(0.5).setCollisionGroups(MEMBER.ground))
  return { info: new Map([[c.handle, { kind: 'ground', material: 'ground' }]]), setRaceBarriers() {} }
}
