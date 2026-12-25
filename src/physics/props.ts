import RAPIER from '@dimforge/rapier3d-compat'
import { events } from '@/core/events'
import type { CollisionEvent } from '@/core/events'
import type { PropKind, PropPlacement, PropState } from '@/core/types'
import { runtime } from '@/core/runtime'
import { MEMBER } from './groups'
import { quat, vec } from './state'
import type { SimVehicle } from './vehicle'

interface PropDef {
  mass: number
  /** collider: box half extents, or cylinder [radius, half height]; `y` lifts it above the prop's base */
  box?: [number, number, number]; cyl?: [number, number]; y: number
  /** N·s needed to tear the fixing out of the ground; 0 = just standing there */
  anchor: number
  friction: number; bounce: number
}
/** Break-away strengths follow road-furniture practice: lamp posts have slip bases, bollards and hydrants are bolted. */
const DEFS: Record<PropKind, PropDef> = {
  lamp: { mass: 110, cyl: [0.09, 3.6], y: 3.6, anchor: 1500, friction: 0.4, bounce: 0.15 },
  trafficlight: { mass: 170, cyl: [0.11, 2.9], y: 2.9, anchor: 2400, friction: 0.4, bounce: 0.1 },
  sign: { mass: 22, cyl: [0.04, 1.3], y: 1.3, anchor: 260, friction: 0.4, bounce: 0.2 },
  bollard: { mass: 45, cyl: [0.09, 0.5], y: 0.5, anchor: 2600, friction: 0.5, bounce: 0.2 },
  hydrant: { mass: 70, cyl: [0.15, 0.4], y: 0.4, anchor: 2200, friction: 0.5, bounce: 0.2 },
  bench: { mass: 65, box: [0.8, 0.42, 0.28], y: 0.42, anchor: 420, friction: 0.6, bounce: 0.1 },
  mailbox: { mass: 55, box: [0.28, 0.62, 0.25], y: 0.62, anchor: 500, friction: 0.5, bounce: 0.15 },
  bin: { mass: 18, cyl: [0.27, 0.47], y: 0.47, anchor: 40, friction: 0.5, bounce: 0.3 },
  cafe_table: { mass: 16, cyl: [0.36, 0.37], y: 0.37, anchor: 0, friction: 0.5, bounce: 0.25 },
  cone: { mass: 3.2, cyl: [0.15, 0.35], y: 0.35, anchor: 0, friction: 0.6, bounce: 0.35 },
  barrel: { mass: 28, cyl: [0.3, 0.46], y: 0.46, anchor: 0, friction: 0.5, bounce: 0.35 },
  tyrestack: { mass: 48, cyl: [0.35, 0.5], y: 0.5, anchor: 0, friction: 0.55, bounce: 0.25 },
}
const MATERIAL: Record<PropKind, NonNullable<CollisionEvent['otherMaterial']>> = {
  lamp: 'metal', trafficlight: 'metal', sign: 'metal', bollard: 'metal', hydrant: 'metal', bench: 'wood', mailbox: 'metal', bin: 'metal', cafe_table: 'metal', cone: 'wood', barrel: 'metal', tyrestack: 'wood',
}
export const propMaterial = (k: PropKind) => MATERIAL[k]

const CELL = 8
const T = vec(), V = vec(), P = vec(), Q = quat()

export interface Prop { state: PropState; def: PropDef; body: RAPIER.RigidBody; x: number; y: number; z: number; yaw: number; loose: boolean; hitAt: number }

/**
 * Street furniture. Anything bolted down starts as a fixed body: a car about to touch it hard enough tears it loose just
 * before the solver sees the contact, so the car feels the fixing and the mass of the prop, never an immovable post.
 * Cones, tyre stacks and the like are ordinary bodies that sleep until something reaches them.
 */
export class PropField {
  readonly byCollider = new Map<number, Prop>()
  private readonly byBody = new Map<number, Prop>()
  private readonly grid = new Map<number, Prop[]>()

  constructor(private readonly world: RAPIER.World, list: PropPlacement[], height: (x: number, z: number) => number) {
    const out: PropState[] = []
    for (const p of list) {
      const def = DEFS[p.kind], y = height(p.x, p.z), rot = { x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) }
      const desc = def.anchor > 0 ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic()
      const body = world.createRigidBody(desc.setTranslation(p.x, y, p.z).setRotation(rot).setAngularDamping(0.35).setLinearDamping(0.05))
      const shape = def.box ? RAPIER.ColliderDesc.cuboid(...def.box) : RAPIER.ColliderDesc.cylinder(def.cyl![1], def.cyl![0])
      const collider = world.createCollider(shape.setTranslation(0, def.y, 0).setMass(def.mass).setFriction(def.friction).setRestitution(def.bounce).setCollisionGroups(MEMBER.prop), body)
      const state: PropState = { id: p.id, kind: p.kind, moved: false, x: p.x, y, z: p.z, qx: 0, qy: rot.y, qz: 0, qw: rot.w }
      const prop: Prop = { state, def, body, x: p.x, y, z: p.z, yaw: p.yaw, loose: false, hitAt: -1 }
      out.push(state); this.byCollider.set(collider.handle, prop); this.byBody.set(body.handle, prop)
      const k = key(p.x, p.z), cell = this.grid.get(k)
      if (cell) cell.push(prop); else this.grid.set(k, [prop])
    }
    runtime.props = out
  }

  /** Creating contacts wakes bodies up; called once the world has seen them. */
  settle() { for (const p of this.byBody.values()) if (p.def.anchor === 0) p.body.sleep() }

  /** Break fixings the vehicle is about to run into this step. */
  strike(v: SimVehicle, dt: number, time: number) {
    const speed = Math.hypot(v.v0.x, v.v0.z)
    if (speed < 0.8) return
    const d = v.state.spec.dims, b = v.basis, reach = dt * 1.6
    const half = d.width / 2 + 0.03, mid = d.wheelbase / 2 + d.frontOverhang - d.length / 2, hl = d.length / 2 + 0.03, far = hl + 2
    const cx = v.curP.x + b.fx * mid, cz = v.curP.z + b.fz * mid
    const i0 = Math.floor((cx - far) / CELL), i1 = Math.floor((cx + far) / CELL), j0 = Math.floor((cz - far) / CELL), j1 = Math.floor((cz + far) / CELL)
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const cell = this.grid.get(i * 4096 + j)
      if (!cell) continue
      for (let n = 0; n < cell.length; n++) {
        const p = cell[n]
        if (p.loose) continue
        const dx = p.x - cx, dz = p.z - cz
        if (dx * dx + dz * dz > far * far || Math.abs(p.y - v.curP.y) > 2.5) continue
        // where the prop will be in the car's frame by the end of the step
        const r = p.def.cyl ? p.def.cyl[0] : 0.5, ex = dx - v.v0.x * reach, ez = dz - v.v0.z * reach
        const px = Math.max(0, Math.abs(ex * b.lx + ez * b.lz) - half), pz = Math.max(0, Math.abs(ex * b.fx + ez * b.fz) - hl)
        if (px * px + pz * pz > r * r) continue
        // speed of the bodywork here, counted fully when it heads for the prop and partly when it brushes past
        const vx = v.v0.x + v.w0.y * dz, vz = v.v0.z - v.w0.y * dx, at = Math.hypot(vx, vz) || 1, l = Math.hypot(dx, dz) || 1
        const close = at * (0.35 + 0.65 * Math.max(0, (vx * dx + vz * dz) / (l * at))), J = p.def.anchor
        // A fixing fails when stopping the car would take more impulse than it can give.
        if (close * v.mass.mass * 0.6 < J) continue
        p.loose = true
        if (J > 0) {
          p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true)
          p.body.enableCcd(true)
          const nx = v.v0.x / speed, nz = v.v0.z / speed
          V.x = -nx * J; V.y = 0; V.z = -nz * J; P.x = p.x; P.y = v.com.y; P.z = p.z
          v.body.applyImpulseAtPoint(V, P, true)
          events.emit('collision', { vehicleId: v.state.id, other: 'prop', otherId: String(p.state.id), otherMaterial: MATERIAL[p.state.kind], x: p.x, y: v.com.y, z: p.z, nx: -nx, ny: 0, nz: -nz, impulse: J, closing: close, tangential: 0, tx: 0, ty: 0, tz: 0, energy: (J * close) / 2 })
        }
        p.hitAt = time
        events.emit('prop:hit', { id: p.state.id, kind: p.state.kind, x: p.x, y: p.y + 0.4, z: p.z, impulse: J + p.def.mass * close })
      }
    }
  }

  /** Props hit again later still make a noise. */
  touched(p: Prop, impulse: number, time: number, x: number, y: number, z: number) {
    if (impulse < p.def.mass * 0.8 || time - p.hitAt < 0.25) return
    p.hitAt = time
    events.emit('prop:hit', { id: p.state.id, kind: p.state.kind, x, y, z, impulse })
  }

  /** Only bodies that are awake can have moved. */
  after() { this.world.forEachActiveRigidBody(this.publish) }
  private readonly publish = (body: RAPIER.RigidBody) => {
    const p = this.byBody.get(body.handle)
    if (!p) return
    const s = p.state
    body.translation(T); body.rotation(Q)
    if (!s.moved && Math.abs(T.x - p.x) + Math.abs(T.z - p.z) + Math.abs(T.y - p.y) < 0.02 && Math.abs(Q.x) + Math.abs(Q.z) < 0.01) return
    s.moved = true
    s.x = T.x; s.y = T.y; s.z = T.z; s.qx = Q.x; s.qy = Q.y; s.qz = Q.z; s.qw = Q.w
  }

  reset() {
    for (const p of this.byBody.values()) {
      if (!p.loose && !p.state.moved && p.body.isSleeping()) continue
      const w = Math.cos(p.yaw / 2), y = Math.sin(p.yaw / 2), s = p.state
      if (p.def.anchor > 0) p.body.setBodyType(RAPIER.RigidBodyType.Fixed, false)
      p.body.setTranslation({ x: p.x, y: p.y, z: p.z }, false); p.body.setRotation({ x: 0, y, z: 0, w }, false)
      if (p.def.anchor === 0) { p.body.setLinvel({ x: 0, y: 0, z: 0 }, false); p.body.setAngvel({ x: 0, y: 0, z: 0 }, false); p.body.sleep() }
      p.loose = false; p.hitAt = -1
      s.moved = false; s.x = p.x; s.y = p.y; s.z = p.z; s.qx = s.qz = 0; s.qy = y; s.qw = w
    }
  }
}
const key = (x: number, z: number) => Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)
