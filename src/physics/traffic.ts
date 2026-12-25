import type RAPIER from '@dimforge/rapier3d-compat'
import { clamp } from '@/core/rng'
import type { CarSpec, Env, SurfaceSample, VehicleState } from '@/core/types'
import type { Pose, SpawnOptions } from './api'
import { createChassis, type MassProps } from './chassis'
import { RPM } from './powertrain'
import { Basis, createState, quat, vec } from './state'
import { SURFACES } from './surfaces'
import type { SimVehicle, SurfaceFn } from './vehicle'

export type HeightFn = (x: number, z: number) => number
const G = 9.81
const T = vec(), V = vec(), W = vec(), Q = quat(), FORCE = vec(), TORQUE = vec()

/**
 * Traffic: a real rigid body on four springs, driven by one friction-limited force and yaw torque instead of a tyre
 * and driveline model. The driver is a kinematic bicycle steering at the target point. Because every control force is
 * capped by grip, a hard hit simply overwhelms the driver and the body tumbles freely.
 */
export class TrafficVehicle implements SimVehicle {
  readonly state: VehicleState
  readonly body: RAPIER.RigidBody
  readonly collider: RAPIER.Collider
  readonly mass: MassProps
  readonly basis = new Basis()
  readonly v0 = vec()
  readonly w0 = vec()
  readonly com = vec()
  readonly prevP = vec()
  readonly prevQ = quat()
  readonly curP = vec()
  readonly curQ = quat()
  held = false
  private targetSpeed = 0
  private tx = 0
  private tz = 0
  private hasTarget = false
  private steer = 0
  private accel = 0
  /** seconds the driver has lost control for */
  private loose = 0
  private frame = 0
  private readonly k = new Float64Array(4)
  private readonly c = new Float64Array(4)
  private readonly rest = new Float64Array(4)
  private readonly h = new Float64Array(4)
  private readonly sample: SurfaceSample = { height: 0, nx: 0, ny: 1, nz: 0, type: 'asphalt', roadDist: 0 }
  private mu = 0.95

  constructor(world: RAPIER.World, o: SpawnOptions, readonly spec: CarSpec, private readonly surface: SurfaceFn, private readonly height: HeightFn) {
    this.state = createState(o, spec)
    const c = createChassis(world, spec, true)
    this.body = c.body; this.collider = c.collider; this.mass = c.mass
    for (let i = 0; i < 4; i++) {
      const load = (spec.mass * G * (i < 2 ? spec.frontWeight : 1 - spec.frontWeight)) / 2
      // 9 cm of static deflection, 40 % of critical damping
      this.k[i] = load / 0.09; this.rest[i] = 0.09
      this.c[i] = 0.8 * Math.sqrt((this.k[i] * load) / G)
    }
    this.place(o, o.speed ?? 0)
  }

  setTarget(speed: number, x: number, z: number) { this.targetSpeed = speed; this.tx = x; this.tz = z; this.hasTarget = true; if (speed > 0.1 && this.body.isSleeping()) this.body.wakeUp() }

  place(pose: Pose, speed: number) {
    const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw), a = this.spec.dims.wheelbase / 2
    const f = this.height(pose.x + s * a, pose.z + c * a), r = this.height(pose.x - s * a, pose.z - c * a)
    const pitch = -Math.atan2(f - r, 2 * a), cy = Math.cos(pose.yaw / 2), sy = Math.sin(pose.yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2)
    Q.x = cy * sp; Q.y = sy * cp; Q.z = -sy * sp; Q.w = cy * cp
    T.x = pose.x; T.y = Math.max((f + r) / 2, pose.y ?? -Infinity); T.z = pose.z
    this.basis.set(Q)
    V.x = this.basis.fx * speed; V.y = this.basis.fy * speed; V.z = this.basis.fz * speed; W.x = W.y = W.z = 0
    this.body.setTranslation(T, true); this.body.setRotation(Q, true); this.body.setLinvel(V, true); this.body.setAngvel(W, true)
    this.body.resetForces(true); this.body.resetTorques(true)
    this.targetSpeed = speed; this.hasTarget = false; this.steer = 0; this.loose = 0; this.accel = 0
    copy(this.prevP, T); copy(this.curP, T); copyQ(this.prevQ, Q); copyQ(this.curQ, Q)
    this.publish()
  }
  repair() { this.loose = 0 }
  struck(dv: number) { if (dv > 2.2) this.loose = Math.max(this.loose, 1.5 + Math.min(4, dv * 0.5)) }

  before(dt: number, env: Env) {
    const parked = this.targetSpeed < 0.05
    if (parked && this.body.isSleeping()) { this.v0.x = this.v0.y = this.v0.z = this.w0.x = this.w0.y = this.w0.z = 0; return }
    const s = this.state, b = this.basis, m = this.mass, d = s.damage, spec = this.spec
    this.body.translation(T); this.body.rotation(Q); this.body.linvel(V); this.body.angvel(W)
    b.set(Q); copy(this.v0, V); copy(this.w0, W)
    const ox = b.ux * m.comY + b.fx * m.comZ, oy = b.uy * m.comY + b.fy * m.comZ, oz = b.uz * m.comY + b.fz * m.comZ
    this.com.x = T.x + ox; this.com.y = T.y + oy; this.com.z = T.z + oz
    this.loose = Math.max(0, this.loose - dt)
    if ((this.frame++ & 7) === 0) { this.surface(T.x, T.z, this.sample); const g = SURFACES[this.sample.type]; this.mu = spec.tyre.muF * g.mu * (1 + (g.wet - 1) * env.wetness) }

    // four springs keep the body at the ride height the road asks for
    let fx = 0, fy = 0, fz = 0, tx = 0, ty = 0, tz = 0, load = 0
    const hw = spec.dims.trackF / 2, wb2 = spec.dims.wheelbase / 2, L = spec.dims.wheelbase
    for (let i = 0; i < 4; i++) {
      const lx = i % 2 === 0 ? hw : -hw, lz = i < 2 ? wb2 : -wb2
      const rx = b.lx * lx + b.fx * lz, ry = b.ly * lx + b.fy * lz, rz = b.lz * lx + b.fz * lz
      const gh = this.height(T.x + rx, T.z + rz), gap = T.y + ry - gh
      const comp = this.rest[i] - gap, w = s.wheels[i]
      w.cx = T.x + rx; w.cy = gh; w.cz = T.z + rz
      if (comp <= 0 || b.uy < 0.3) { w.onGround = false; w.load = 0; continue }
      const cx = rx - ox, cy = ry - oy, cz = rz - oz
      const vy = V.y + W.z * cx - W.x * cz
      const soft = Math.min(comp, 0.2), f = Math.max(0, this.k[i] * soft * (1 + soft * 4) - this.c[i] * vy)
      w.onGround = true; w.load = f; w.compression = comp
      load += f; fy += f
      tx -= cz * f; tz += cx * f
    }

    const speed = V.x * b.fx + V.y * b.fy + V.z * b.fz, side = V.x * b.lx + V.y * b.ly + V.z * b.lz, yaw = W.x * b.ux + W.y * b.uy + W.z * b.uz
    if (load > 0) {
      const max = this.mu * load, inDrive = this.loose <= 0 && !this.held && d.engine > 0.05 && b.uy > 0.5
      // the driver: bicycle steering towards the target, comfortable acceleration, firm braking
      let want = 0
      if (inDrive && this.hasTarget) {
        const dx = this.tx - T.x, dz = this.tz - T.z, ahead = dx * b.fx + dz * b.fz, left = dx * b.lx + dz * b.lz, dd = dx * dx + dz * dz
        if (dd > 1) want = clamp(Math.atan2(2 * L * left, dd) * (ahead > 0 || speed < 1 ? 1 : 1.5), -spec.steering.maxAngle, spec.steering.maxAngle)
        const rate = 1.4 * dt
        this.steer += clamp(want - this.steer, -rate, rate)
        const err = this.targetSpeed - speed
        const pull = (2.9 * (1 - 0.7 * clamp(speed / 38, 0, 1)) * 1500) / Math.max(1500, m.mass * 0.75) * (0.4 + 0.6 * d.engine)
        const a = clamp(err * 1.6, -7.5, pull)
        this.accel += clamp(a - this.accel, -40 * dt, 9 * dt)
      } else this.accel = this.held || this.loose > 0 || !this.hasTarget ? -Math.sign(speed) * Math.min(7, Math.abs(speed) / dt) : 0
      const stop = Math.abs(speed) < 0.12 && (this.targetSpeed < 0.05 || !inDrive)
      // static friction: at rest, cancel whatever would make it creep, gravity along the slope included
      const slopeF = G * b.fy * m.mass, slopeL = G * b.ly * m.mass
      let along = stop ? slopeF - (speed * m.mass) / (dt * 4) : this.accel * m.mass + slopeF
      let across = slopeL - (side * m.mass) / (dt * 5)
      const f = Math.hypot(along, across)
      if (f > max) { along *= max / f; across *= max / f }
      fx += b.fx * along + b.lx * across; fy += b.fy * along + b.ly * across; fz += b.fz * along + b.lz * across
      // lean the body with the forces, as if they acted at the road
      const arm = m.comY * 0.55, ax = b.fx * along + b.lx * across, ay = b.fy * along + b.ly * across, az = b.fz * along + b.lz * across
      tx += -(b.uy * az - b.uz * ay) * arm; ty += -(b.uz * ax - b.ux * az) * arm; tz += -(b.ux * ay - b.uy * ax) * arm
      const grip = max * L * 0.42, wantYaw = inDrive || stop ? clamp((speed * Math.tan(this.steer)) / L, -(this.mu * G) / Math.max(4, Math.abs(speed)), (this.mu * G) / Math.max(4, Math.abs(speed))) : yaw * 0.985
      const torque = clamp(((wantYaw - yaw) * m.iy) / (dt * 5), -grip, grip)
      tx += b.ux * torque; ty += b.uy * torque; tz += b.uz * torque
    }
    const air = 0.6 * spec.aero.cdA * Math.hypot(V.x, V.y, V.z)
    FORCE.x = fx - V.x * air; FORCE.y = fy - V.y * air; FORCE.z = fz - V.z * air; TORQUE.x = tx; TORQUE.y = ty; TORQUE.z = tz
    this.body.resetForces(false); this.body.resetTorques(false)
    const wake = !(parked && Math.abs(speed) < 0.02 && load > 0)
    this.body.addForce(FORCE, wake); this.body.addTorque(TORQUE, wake)
  }

  after(dt: number) {
    copy(this.prevP, this.curP); copyQ(this.prevQ, this.curQ)
    if (this.body.isSleeping()) { const s = this.state; if (s.speed !== 0) { s.speed = 0; s.velocity.set(0, 0, 0); s.angularVelocity.set(0, 0, 0) } return }
    this.body.translation(this.curP); this.body.rotation(this.curQ); this.body.linvel(V); this.body.angvel(W)
    this.basis.set(this.curQ)
    this.publish()
    const s = this.state, b = this.basis, spec = this.spec, v = s.speed
    s.longG = this.accel / G; s.latG = (v * W.y) / G
    s.steerAngle = this.steer; s.airborne = !(s.wheels[0].onGround || s.wheels[1].onGround || s.wheels[2].onGround || s.wheels[3].onGround); s.upsideDown = b.uy < 0.25
    for (let i = 0; i < 4; i++) {
      const w = s.wheels[i], r = i < 2 ? spec.wheels.radiusF : spec.wheels.radiusR
      w.omega = v / r; w.spin = (w.spin + w.omega * dt) % (Math.PI * 2); w.steer = i < 2 ? this.steer : 0
      w.hubY = r + (w.onGround ? clamp(w.compression - this.rest[i], -0.08, 0.08) : -0.08); w.surface = this.sample.type
      const slide = V.x * b.lx + V.z * b.lz
      w.slip = w.onGround ? Math.min(3, Math.abs(slide) / Math.max(2, Math.abs(v) * 0.14) + (this.loose > 0 && Math.abs(v) > 2 ? 1.4 : 0)) : 0
    }
    // an engine note to go with it
    const box = spec.gearbox, top = spec.engine.redline * 0.5
    let g = Math.max(1, s.gear)
    const rpm = (k: number) => (Math.abs(v) / spec.wheels.radiusR) * box.ratios[k - 1] * box.final * RPM
    if (g < box.ratios.length && rpm(g) > top) g++
    else if (g > 1 && rpm(g) < top * 0.45) g--
    s.gear = g; s.engineOn = s.damage.engine > 0.02
    s.rpm = s.engineOn ? Math.max(spec.engine.idle, Math.min(spec.engine.limiter, rpm(g) + Math.max(0, this.accel) * 260)) : 0
    s.engineLoad = clamp(this.accel / 3, -0.3, 1)
    s.controls.throttle = clamp(this.accel / 3, 0, 1); s.controls.brake = this.accel < -0.6 || (Math.abs(v) < 0.3 && this.targetSpeed < 0.1) ? clamp(-this.accel / 7, 0.2, 1) : 0
    s.controls.steer = this.steer / spec.steering.maxAngle
  }

  private publish() {
    const s = this.state, b = this.basis
    s.position.set(this.curP.x, this.curP.y, this.curP.z); s.quaternion.set(this.curQ.x, this.curQ.y, this.curQ.z, this.curQ.w)
    s.velocity.set(V.x, V.y, V.z); s.angularVelocity.set(W.x, W.y, W.z)
    s.speed = V.x * b.fx + V.y * b.fy + V.z * b.fz
  }
}
const copy = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => { a.x = b.x; a.y = b.y; a.z = b.z }
const copyQ = (a: { x: number; y: number; z: number; w: number }, b: { x: number; y: number; z: number; w: number }) => { a.x = b.x; a.y = b.y; a.z = b.z; a.w = b.w }
