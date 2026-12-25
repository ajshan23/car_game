import type RAPIER from '@dimforge/rapier3d-compat'
import { events } from '@/core/events'
import { clamp, smoothstep } from '@/core/rng'
import type { CarSpec, Env, SurfaceSample, VehicleState } from '@/core/types'
import { LAKE, SEA_LEVEL, SEA_Z } from '@/world/layout'
import type { Pose, SpawnOptions } from './api'
import { Abs, StabilityControl, TractionControl } from './assists'
import { createChassis, type MassProps } from './chassis'
import { Powertrain } from './powertrain'
import { Basis, createState, quat, vec } from './state'
import { SURFACES, aquaplane, roughness, waterDepth, type SurfaceGrip } from './surfaces'
import { tuningFor } from './tuning'
import { Tyre, tempGrip } from './tyre'

export type SurfaceFn = (x: number, z: number, out: SurfaceSample) => SurfaceSample

/** Substeps per fixed step: wheels, tyre carcass and driveline are far stiffer than the chassis. */
const SUB = 6
const G = 9.81, AIR = 1.2
/** Static tyre squash, m; sets the radial stiffness from the static load. */
const SQUASH = 0.011
const UNSPRUNG = 40
const STATIC_CAMBER = -0.022, CAMBER_GAIN = 0.3
/** Suspension speed where the dampers blow off, m/s, and what is left of their slope above it. */
const KNEE = 0.35, BLOWOFF = 0.45

const T = vec(), V = vec(), W = vec(), Q = quat(), FORCE = vec(), TORQUE = vec()

/** Everything both simulation tiers expose to the world around them. */
export interface SimVehicle {
  readonly state: VehicleState
  readonly body: RAPIER.RigidBody
  readonly collider: RAPIER.Collider
  readonly mass: MassProps
  readonly basis: Basis
  /** velocities before the solver ran, for closing speeds */
  readonly v0: { x: number; y: number; z: number }
  readonly w0: { x: number; y: number; z: number }
  readonly com: { x: number; y: number; z: number }
  /** pose after the previous and the latest step, for interpolation */
  readonly prevP: { x: number; y: number; z: number }
  readonly prevQ: { x: number; y: number; z: number; w: number }
  readonly curP: { x: number; y: number; z: number }
  readonly curQ: { x: number; y: number; z: number; w: number }
  held: boolean
  place(pose: Pose, speed: number): void
  repair(): void
  before(dt: number, env: Env, time: number): void
  after(dt: number): void
  /** velocity change (m/s) a contact just caused */
  struck(dv: number): void
}

export class FullVehicle implements SimVehicle {
  readonly state: VehicleState
  readonly spec: CarSpec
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
  readonly engine: Powertrain
  /** share of drag and downforce left in another car's wake, 1 = clean air */
  wake = 1

  private readonly tyres = [new Tyre(), new Tyre(), new Tyre(), new Tyre()]
  private readonly abs = new Abs()
  private readonly tc = new TractionControl()
  private readonly tcFront = [new TractionControl(), new TractionControl()]
  private readonly esc = new StabilityControl()
  private readonly ground: SurfaceSample[] = Array.from({ length: 4 }, () => ({ height: 0, nx: 0, ny: 1, nz: 0, type: 'asphalt', roadDist: 0 }))
  private readonly env: SurfaceSample = { height: 0, nx: 0, ny: 1, nz: 0, type: 'asphalt', roadDist: 0 }
  private readonly grip: SurfaceGrip[] = [SURFACES.asphalt, SURFACES.asphalt, SURFACES.asphalt, SURFACES.asphalt]

  // constants per wheel
  private readonly hx = new Float64Array(4)
  private readonly hz = new Float64Array(4)
  private readonly radius = new Float64Array(4)
  private readonly inertia = new Float64Array(4)
  private readonly kTyre = new Float64Array(4)
  private readonly spring = new Float64Array(4)
  private readonly bump = new Float64Array(4)
  private readonly rebound = new Float64Array(4)
  private readonly droop = new Float64Array(4)
  private readonly load0 = new Float64Array(4)
  private readonly mu0 = new Float64Array(4)
  // state per wheel
  private readonly hub = new Float64Array(4)
  private readonly hubV = new Float64Array(4)
  private readonly omega = new Float64Array(4)
  private readonly load = new Float64Array(4)
  // per step scratch
  private readonly dist = new Float64Array(4)
  private readonly touch = new Uint8Array(4)
  private readonly r = new Float64Array(4)
  private readonly rcx = new Float64Array(4); private readonly rcy = new Float64Array(4); private readonly rcz = new Float64Array(4)
  private readonly rhx = new Float64Array(4); private readonly rhy = new Float64Array(4); private readonly rhz = new Float64Array(4)
  private readonly ex = new Float64Array(12)
  private readonly ey = new Float64Array(12)
  private readonly un = new Float64Array(4)
  private readonly mux = new Float64Array(4)
  private readonly muy = new Float64Array(4)
  private readonly lean = new Float64Array(4)
  private readonly brake = new Float64Array(4)
  private readonly pads = new Float64Array(4)
  private readonly direct = new Float64Array(4)
  private tcOn = false
  private escLimit = Infinity
  /** 0..1 rear tread smeared by sliding: it takes about a second of clean rolling to bite again, which is what carries a slide on after the handbrake */
  private readonly smear = new Float64Array(4)
  private readonly tt = new Float64Array(4)
  private readonly vx = new Float64Array(4)
  private readonly heat = new Float64Array(4)
  private readonly wet = new Uint8Array(4)

  private steer = 0
  private pressure = 0
  private splashT = 0
  private hold = false
  private lx = 0; private ly = 0; private lz = 0

  constructor(world: RAPIER.World, o: SpawnOptions, spec: CarSpec, private readonly surface: SurfaceFn) {
    this.spec = spec
    this.state = createState(o, spec)
    this.engine = new Powertrain(spec, this.state)
    const c = createChassis(world, spec, false)
    this.body = c.body; this.collider = c.collider; this.mass = c.mass
    const d = spec.dims, s = spec.suspension, w = spec.wheels, tune = tuningFor(spec.id)
    for (let i = 0; i < 4; i++) {
      const f = i < 2, side = i % 2 === 0 ? 1 : -1
      this.hx[i] = (side * (f ? d.trackF : d.trackR)) / 2
      this.hz[i] = ((f ? 1 : -1) * d.wheelbase) / 2
      this.radius[i] = f ? w.radiusF : w.radiusR
      this.inertia[i] = f ? w.inertiaF : w.inertiaR
      this.load0[i] = (spec.mass * G * (f ? spec.frontWeight : 1 - spec.frontWeight)) / 2
      this.kTyre[i] = this.load0[i] / SQUASH
      this.spring[i] = f ? s.springF : s.springR
      this.bump[i] = f ? s.bumpF : s.bumpR
      this.rebound[i] = f ? s.reboundF : s.reboundR
      this.droop[i] = this.radius[i] - SQUASH - this.load0[i] / this.spring[i]
      this.mu0[i] = f ? spec.tyre.muF * tune.gripF : spec.tyre.muR * tune.gripR
    }
    this.place(o, o.speed ?? 0)
  }

  get held() { return this.engine.held }
  set held(v: boolean) { this.engine.held = v }

  place(pose: Pose, speed: number) {
    // rest the origin on the plane through the four contact points
    const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw), h = this.spec.dims.wheelbase / 2, t = this.spec.dims.trackF / 2
    const at = (lx: number, lz: number) => this.surface(pose.x + lx * c + lz * s, pose.z - lx * s + lz * c, this.env).height
    const fr = (at(t, h) + at(-t, h)) / 2, re = (at(t, -h) + at(-t, -h)) / 2, le = (at(t, h) + at(t, -h)) / 2, ri = (at(-t, h) + at(-t, -h)) / 2
    const pitch = -Math.atan2(fr - re, 2 * h), roll = Math.atan2(le - ri, 2 * t), y = (fr + re) / 2
    // yaw · pitch(X) · roll(Z)
    const cy = Math.cos(pose.yaw / 2), sy = Math.sin(pose.yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2), cr = Math.cos(roll / 2), sr = Math.sin(roll / 2)
    Q.x = cy * sp * cr + sy * cp * sr; Q.y = sy * cp * cr - cy * sp * sr; Q.z = cy * cp * sr - sy * sp * cr; Q.w = cy * cp * cr + sy * sp * sr
    T.x = pose.x; T.y = Math.max(y, pose.y ?? -Infinity); T.z = pose.z
    this.basis.set(Q)
    const b = this.basis
    V.x = b.fx * speed; V.y = b.fy * speed; V.z = b.fz * speed; W.x = W.y = W.z = 0
    this.body.setTranslation(T, true); this.body.setRotation(Q, true); this.body.setLinvel(V, true); this.body.setAngvel(W, true)
    this.body.resetForces(true); this.body.resetTorques(true)
    for (let i = 0; i < 4; i++) {
      this.hub[i] = this.radius[i] - SQUASH; this.hubV[i] = 0; this.load[i] = this.load0[i]
      this.omega[i] = speed / (this.radius[i] - SQUASH / 3); this.tyres[i].reset()
      this.state.wheels[i].tyreTemp = Math.max(this.state.wheels[i].tyreTemp, 70)
    }
    this.steer = 0; this.pressure = 0; this.tc.reset(); this.esc.reset(); this.smear.fill(0); this.tcFront[0].reset(); this.tcFront[1].reset()
    this.engine.sync(speed / this.radius[2])
    this.lx = V.x; this.ly = V.y; this.lz = V.z
    this.state.longG = this.state.latG = this.state.vertG = 0
    copy(this.prevP, T); copy(this.curP, T); copyQ(this.prevQ, Q); copyQ(this.curQ, Q)
    this.publish()
  }

  repair() {
    this.engine.shutdown = false
    const s = this.state
    s.coolantTemp = 88
    for (const w of s.wheels) { w.tyreTemp = 70; w.brakeTemp = 60 }
  }

  struck() { /* the tyre and suspension models react through the body's velocity */ }

  before(dt: number, env: Env, time: number) {
    const s = this.state, b = this.basis, m = this.mass, d = s.damage, c = s.controls, spec = this.spec
    this.body.translation(T); this.body.rotation(Q); this.body.linvel(V); this.body.angvel(W)
    b.set(Q); copy(this.v0, V); copy(this.w0, W)
    const comX = (this.com.x = T.x + b.ux * m.comY + b.fx * m.comZ), comY = (this.com.y = T.y + b.uy * m.comY + b.fy * m.comZ), comZ = (this.com.z = T.z + b.uz * m.comY + b.fz * m.comZ)
    const speed = V.x * b.fx + V.y * b.fy + V.z * b.fz, side = V.x * b.lx + V.y * b.ly + V.z * b.lz
    const yawRate = W.x * b.ux + W.y * b.uy + W.z * b.uz, aSpeed = Math.abs(speed)

    /* steering: rack rate limit, bent rack, Ackermann */
    const lock = spec.steering.maxAngle, wantSteer = clamp(c.steer, -1, 1) * lock * (0.55 + 0.45 * d.steering) + (1 - d.steering) * 0.05 * Math.sin(time * 1.3)
    this.steer += clamp(wantSteer - this.steer, -2.6 * dt, 2.6 * dt)
    const tan = Math.tan(this.steer), wb = spec.dims.wheelbase

    // far round, the tyre is dragged over fresh rubber instead of rolling on its smeared patch
    const angle = Math.abs(Math.atan2(side, Math.max(3, aSpeed))), turned = smoothstep(0.42, 0.7, angle)
    /* where is the ground under each wheel */
    let slipScale = 0, onRoad = 0
    for (let i = 0; i < 4; i++) {
      const hx = this.hx[i], hz = this.hz[i], hy = this.hub[i], g = this.ground[i]
      const px = T.x + b.lx * hx + b.ux * hy + b.fx * hz, py = T.y + b.ly * hx + b.uy * hy + b.fy * hz, pz = T.z + b.lz * hx + b.uz * hy + b.fz * hz
      this.surface(px, pz, g)
      const grip = (this.grip[i] = SURFACES[g.type])
      let h = g.height + roughness(grip, px, pz)
      const off = d.wheelOff[i], blown = d.blown[i]
      const r = (this.r[i] = off ? 0.19 : blown ? this.radius[i] - 0.055 : this.radius[i])
      if (g.roadDist > -0.45 && g.roadDist < 0.5 && !off) {
        // A tyre meets a kerb with its shoulder before the hub is over it: rest the circle on the highest point.
        for (let k = -1; k <= 1; k += 2) {
          const o = 0.62 * r * k, e = this.surface(px + b.fx * o, pz + b.fz * o, this.env).height + r * (Math.sqrt(1 - 0.62 * 0.62) - 1)
          if (e > h) h = e
        }
      }
      // keep the push of a kerb face believable for a rolling tyre
      let nx = g.nx, ny = g.ny, nz = g.nz
      const tilt = Math.hypot(nx, nz) / ny
      if (tilt > 0.4) { const k = 0.4 / tilt; nx *= k; nz *= k; const l = 1 / Math.hypot(nx, ny, nz); nx *= l; ny *= l; nz *= l }
      g.nx = nx; g.ny = ny; g.nz = nz
      const dist = (this.dist[i] = (py - h) * ny)
      const un = (this.un[i] = b.ux * nx + b.uy * ny + b.uz * nz)
      this.touch[i] = un > 0.3 ? 1 : 0
      const cx = px - nx * dist, cy = py - ny * dist, cz = pz - nz * dist
      this.rcx[i] = cx - comX; this.rcy[i] = cy - comY; this.rcz[i] = cz - comZ
      this.rhx[i] = px - comX; this.rhy[i] = py - comY; this.rhz[i] = pz - comZ
      const w = s.wheels[i]
      w.cx = cx; w.cy = cy; w.cz = cz; w.surface = g.type

      // wheel heading: Ackermann, damage and a touch of rear toe-in
      let a = i < 2 ? Math.atan(tan / (1 - (0.6 * tan * hx) / wb)) : hx > 0 ? -0.0025 : 0.0025
      a += d.toe[i]
      w.steer = a
      const ca = Math.cos(a), sa = Math.sin(a)
      let hxw = b.fx * ca + b.lx * sa, hyw = b.fy * ca + b.ly * sa, hzw = b.fz * ca + b.lz * sa
      const axisN = (b.lx * ca - b.fx * sa) * nx + (b.ly * ca - b.fy * sa) * ny + (b.lz * ca - b.fz * sa) * nz
      const into = hxw * nx + hyw * ny + hzw * nz
      hxw -= nx * into; hyw -= ny * into; hzw -= nz * into
      const l = 1 / (Math.hypot(hxw, hyw, hzw) || 1), k = i * 3
      const ex = (this.ex[k] = hxw * l), ey = (this.ex[k + 1] = hyw * l), ez = (this.ex[k + 2] = hzw * l)
      this.ey[k] = ny * ez - nz * ey; this.ey[k + 1] = nz * ex - nx * ez; this.ey[k + 2] = nx * ey - ny * ex
      const comp = hy - this.droop[i], camber = STATIC_CAMBER - CAMBER_GAIN * (comp - this.load0[i] / this.spring[i]) + d.camber[i]
      w.camber = camber
      const lean = (this.lean[i] = -axisN + (hx > 0 ? camber : -camber))

      // friction available here: rubber temperature, water, wear and tear
      const depth = g.type === 'asphalt' || g.type === 'kerb' ? waterDepth(px, pz, env.puddles) : 0, float = aquaplane(depth, aSpeed)
      this.wet[i] = depth > 0.002 ? 1 : 0
      const load = Math.max(this.load[i], 1)
      let mu = this.mu0[i] * grip.mu * (1 + (grip.wet - 1) * env.wetness) * tempGrip(w.tyreTemp) * (1 - 0.86 * float)
      mu *= clamp(1 - spec.tyre.loadSensitivity * (load / this.load0[i] - 1), 0.62, 1.1)
      if (i > 1) {
        const slid = smoothstep(1.3, 2.8, this.tyres[i].rho), k = this.smear[i]
        this.smear[i] = k + (slid - k) * Math.min(1, dt * (slid > k ? 9 : 0.9))
        mu *= 1 - 0.2 * this.smear[i] * (s.assists.stability ? this.esc.drift : 1) * (1 - turned)
      }
      if (blown) mu *= 0.42
      if (off) mu = 0.4
      this.mux[i] = mu
      // a patch leaning into the corner works better than one standing on its shoulder
      const good = lean * Math.sign(this.tyres[i].fy || 1) - 0.03
      this.muy[i] = mu * Math.max(0.8, 1 - 1.3 * good * good)
      if (this.load[i] > 0) onRoad++
      if (i >= 2) slipScale += grip.peakSlip / 2
    }

    /* driver aids and the powertrain */
    const reff2 = this.r[2] - SQUASH / 3, reff3 = this.r[3] - SQUASH / 3
    const wheelOmega = (this.omega[2] + this.omega[3]) / 2
    const rearGrip = this.budget(2) + this.budget(3), rim = Math.max(this.omega[2] * reff2, this.omega[3] * reff3)
    const slipping = Math.abs(rim - speed) > Math.max(1.5, aSpeed * 0.18)
    this.esc.update(dt, s.assists.stability && !this.held && onRoad > 2 && d.steering > 0.2, speed, side, yawRate, this.steer, wb, (this.mux[0] + this.mux[1] + this.mux[2] + this.mux[3]) / 4, clamp(c.handbrake, 0, 1), clamp(c.throttle, 0, 1))
    const thr = clamp(c.throttle, 0, 1), eng = this.engine, gearing = Math.abs(eng.G) * 0.93
    this.tcOn = s.assists.tc && eng.G !== 0
    if (this.tcOn) this.tc.begin(dt, eng.available(1) * gearing * thr, speed, eng.G > 0 ? rim : -Math.min(this.omega[2] * reff2, this.omega[3] * reff3), rearGrip, slipScale, this.esc.drift)
    else this.tc.reset()
    this.escLimit = this.esc.throttle < 1 ? eng.available(1) * thr * this.esc.throttle : Infinity
    eng.control(dt, wheelOmega, speed / this.radius[2], speed, clamp(c.brake, 0, 1), slipping)
    for (let i = 0; i < 2; i++) this.tcFront[i].begin(dt, s.assists.tc ? eng.frontMotor : 0, speed, this.omega[i] * this.r[i], this.budget(i) * 0.97, this.grip[i].peakSlip)

    /* brakes */
    this.abs.step(dt)
    const still = Math.abs(speed) < 0.35 && Math.abs(side) < 0.5
    // hill hold: a two-pedal car keeps itself still when nothing is asked of it
    this.hold = this.held || (still && s.assists.autoClutch && thr < 0.02 && s.gear !== 0)
    // hydraulics take a few hundredths of a second to build pressure
    this.pressure += (clamp(c.brake, 0, 1) - this.pressure) * Math.min(1, dt / 0.045)
    const pedal = this.pressure < 0.004 ? 0 : this.pressure
    // with stability control on, the handbrake lets go by itself once the tail is well out: it starts a slide, it does not finish it with a spin
    const hand = clamp(c.handbrake, 0, 1) * (s.assists.stability && aSpeed > 5 ? 1 - smoothstep(0.3, 0.5, angle) : 1)
    for (let i = 0; i < 4; i++) {
      const w = s.wheels[i], fade = 1 - 0.45 * smoothstep(620, 950, w.brakeTemp)
      let t = pedal * (i < 2 ? spec.brakes.frontNm : spec.brakes.rearNm) * fade
      if (d.wheelOff[i]) t = 0
      this.abs.begin(i, dt, s.assists.abs ? t : 0, speed, this.omega[i] * this.r[i], this.budget(i), this.grip[i].peakSlip)
      this.pads[i] = t
      // brake torque that bypasses the anti-lock valves
      let direct = this.esc.brake[i]
      if (i >= 2) direct = Math.max(direct, hand * spec.brakes.handbrakeNm)
      if (this.hold) direct = Math.max(direct, 2500)
      this.direct[i] = d.wheelOff[i] ? 0 : direct
    }

    /* air and water */
    const rvx = V.x - env.windX, rvy = V.y, rvz = V.z - env.windZ, air = Math.hypot(rvx, rvy, rvz)
    const ahead = rvx * b.fx + rvy * b.fy + rvz * b.fz, cross = air > 1 ? 1 - Math.abs(ahead) / air : 0
    const drag = 0.5 * AIR * spec.aero.cdA * (1.22 - 0.22 * d.aero) * (1 + 1.6 * cross) * air * this.wake
    const q = 0.5 * AIR * ahead * Math.abs(ahead) * (ahead > 0 ? 1 : 0) * (0.35 + 0.65 * d.aero) * (0.6 + 0.4 * this.wake) * clamp(b.uy * 1.5, 0, 1)
    const downF = q * spec.aero.clAF, downR = q * spec.aero.clAR, down = downF + downR
    let ax = -drag * rvx - b.ux * down, ay = -drag * rvy - b.uy * down, az = -drag * rvz - b.uz * down
    const level = T.z > SEA_Z ? SEA_LEVEL : Math.hypot((T.x - LAKE.x) / LAKE.rx, (T.z - LAKE.z) / LAKE.rz) < 1.2 ? LAKE.level : -Infinity
    const depth = level - T.y
    if (depth > 0) {
      const k = Math.min(1, depth), lift = m.mass * G * 0.75 * Math.min(1, depth / 1.3)
      ax -= V.x * m.mass * 1.6 * k; ay -= V.y * m.mass * 2.4 * k; az -= V.z * m.mass * 1.6 * k; ay += lift
      if (depth > 0.95) this.engine.drown()
    }
    // aero pitch: moment of the two downforces and of the drag line about the centre of gravity
    const mAero = (downF * (wb / 2 - m.comZ) - downR * (wb / 2 + m.comZ)), hd = spec.dims.height * 0.45 - m.comY
    // left axis × force(−U at +z) gives nose-down positive about +L
    let mx = b.lx * mAero, my = b.ly * mAero, mz = b.lz * mAero
    mx += hd * (b.uy * -drag * rvz - b.uz * -drag * rvy); my += hd * (b.uz * -drag * rvx - b.ux * -drag * rvz); mz += hd * (b.ux * -drag * rvy - b.uy * -drag * rvx)
    if (depth > 0) { const k = m.ix * 2 * Math.min(1, depth); mx -= W.x * k; my -= W.y * k; mz -= W.z * k }

    this.splash(dt, speed, depth)
    this.integrate(dt, ax, ay, az, mx, my, mz)

    /* heat */
    const amb = env.temperature
    for (let i = 0; i < 4; i++) {
      const w = s.wheels[i], roll = this.load[i] * aSpeed * 0.015
      w.tyreTemp += (this.heat[i] * 0.9 + roll) * dt / 9000 - (w.tyreTemp - amb) * dt * (0.003 + 0.00022 * aSpeed) * (1 + 3 * env.wetness)
      const power = this.brake[i] * Math.abs(this.omega[i])
      w.brakeTemp += (power * dt) / 5000 - (w.brakeTemp - amb) * dt * (0.012 + 0.0016 * aSpeed)
    }
    const watts = eng.on ? Math.abs(eng.engineTorque) * eng.we : 0
    const cool = (0.6 + aSpeed * 0.03) * (0.06 + 0.94 * d.radiator)
    s.coolantTemp += (watts / 220000 + (eng.on ? 0.35 : 0)) * dt - Math.max(0, s.coolantTemp - (eng.on ? 84 : amb)) * 0.06 * cool * dt
  }

  /** Torque wheel i can put on the road lengthways, after what cornering already uses of its friction ellipse. */
  private budget(i: number): number {
    const f = this.muy[i] * Math.max(this.load[i], 1), used = Math.min(0.94, Math.abs(this.tyres[i].fy) / f)
    return this.mux[i] * this.load[i] * this.r[i] * Math.sqrt(1 - used * used)
  }

  /** The stiff part: chassis, unsprung masses, tyres and driveline advance together in small steps. */
  private integrate(dt: number, ax: number, ay: number, az: number, mx: number, my: number, mz: number) {
    const h = dt / SUB, m = this.mass, b = this.basis, eng = this.engine, d = this.state.damage, s = this.spec.suspension
    const im = 1 / m.mass
    let vx = V.x, vy = V.y, vz = V.z, wx = W.x, wy = W.y, wz = W.z
    let ix = 0, iy = 0, iz = 0, jx = 0, jy = 0, jz = 0
    const { hub, hubV, omega, load, dist, un, r, rcx, rcy, rcz, rhx, rhy, rhz, ex, ey, mux, muy, lean, brake, pads, direct, tt, touch, tyres, heat } = this
    heat[0] = heat[1] = heat[2] = heat[3] = 0
    const travel = s.travel
    for (let n = 0; n < SUB; n++) {
      let fx = ax, fy = ay, fz = az, tx = mx, ty = my, tz = mz
      const c0 = hub[0] - this.droop[0], c1 = hub[1] - this.droop[1], c2 = hub[2] - this.droop[2], c3 = hub[3] - this.droop[3]
      const barF = s.arbF * (c0 - c1), barR = s.arbR * (c2 - c3)
      for (let i = 0; i < 4; i++) {
        const g = this.ground[i], nx = g.nx, ny = g.ny, nz = g.nz, k = i * 3
        const hvx = vx + wy * rhz[i] - wz * rhy[i], hvy = vy + wz * rhx[i] - wx * rhz[i], hvz = vz + wx * rhy[i] - wy * rhx[i]
        const close = hvx * nx + hvy * ny + hvz * nz + hubV[i] * un[i]
        dist[i] += close * h
        const pen = r[i] - dist[i]
        let fn = 0
        if (touch[i] && pen > 0) {
          const kt = d.blown[i] || d.wheelOff[i] ? this.kTyre[i] * 0.8 : this.kTyre[i]
          // past the sidewall the rim takes over, much stiffer
          fn = Math.max(0, kt * pen + (pen > 0.055 ? kt * 3 * (pen - 0.055) : 0) - 700 * close)
          fn = Math.min(fn, this.load0[i] * 9)
        }
        load[i] = fn

        // spring, digressive damper, anti-roll bar, bump stop
        const comp = hub[i] - this.droop[i], cv = hubV[i], av = Math.abs(cv)
        const dampK = cv > 0 ? this.bump[i] : this.rebound[i], eased = av > KNEE ? (KNEE + (av - KNEE) * BLOWOFF) / av : 1
        let S = this.spring[i] * comp + dampK * eased * cv + (i === 0 ? barF : i === 1 ? -barF : i === 2 ? barR : -barR)
        const stop = comp - travel * 0.72
        if (stop > 0) S += (this.spring[i] * 3 + 4.5e6 * stop) * stop + 3000 * Math.max(0, cv)
        // implicit in the damper so light wheels never ring numerically
        const acc = (fn * un[i] - S) / UNSPRUNG
        let nv = cv + (acc * h) / (1 + (dampK * eased * h) / UNSPRUNG)
        let ny2 = hub[i] + nv * h
        const lo = this.droop[i]
        if (ny2 < lo) { ny2 = lo; if (nv < 0) nv = 0; S = Math.min(S, Math.max(0, fn)) }
        hub[i] = ny2; hubV[i] = nv

        // suspension force on the chassis at the hub, and the part of the ground force the links carry directly
        const across = fn * un[i]
        const ox = nx * fn - b.ux * across, oy = ny * fn - b.uy * across, oz = nz * fn - b.uz * across
        const sx = b.ux * S, sy = b.uy * S, sz = b.uz * S
        fx += sx; fy += sy; fz += sz
        tx += rhy[i] * sz - rhz[i] * sy; ty += rhz[i] * sx - rhx[i] * sz; tz += rhx[i] * sy - rhy[i] * sx

        // tyre
        const pvx = vx + wy * rcz[i] - wz * rcy[i], pvy = vy + wz * rcx[i] - wx * rcz[i], pvz = vz + wx * rcy[i] - wy * rcx[i]
        const Vx = pvx * ex[k] + pvy * ex[k + 1] + pvz * ex[k + 2], Vy = pvx * ey[k] + pvy * ey[k + 1] + pvz * ey[k + 2]
        this.vx[i] = Vx
        const t = tyres[i], re = r[i] - Math.min(pen, 0.05) / 3
        if (d.wheelOff[i]) {
          // no tyre: the hub grinds along, friction straight against the motion
          const v = Math.hypot(Vx, Vy), f = (mux[i] * fn) / Math.max(v, 0.4)
          t.fx = -f * Vx; t.fy = -f * Vy; t.rho = v > 0.5 && fn > 0 ? 2 : 0; t.kappa = t.tanAlpha = 0
          tt[i] = -omega[i] * 2
        } else {
          t.update(h, Vx, Vx - omega[i] * re, Vy, fn, mux[i], muy[i], this.grip[i].peakSlip, lean[i], this.inertia[i] / (re * re))
          heat[i] += t.heat / SUB
          const rr = this.grip[i].roll * (d.blown[i] ? 9 : 1) * fn * r[i] * (1 + Vx * Vx * 1.6e-5)
          tt[i] = -t.fx * re - rr * clamp(omega[i] * 3, -1, 1)
        }
        const px = ox + ex[k] * t.fx + ey[k] * t.fy, py = oy + ex[k + 1] * t.fx + ey[k + 1] * t.fy, pz = oz + ex[k + 2] * t.fx + ey[k + 2] * t.fy
        fx += px; fy += py; fz += pz
        // side force acts a little behind the hub: the pneumatic trail that straightens the car
        const tr = t.rho < 1 ? 0.03 * (1 - t.rho) * Math.sign(Vx) : 0
        const ax2 = rcx[i] - ex[k] * tr, ay2 = rcy[i] - ex[k + 1] * tr, az2 = rcz[i] - ex[k + 2] * tr
        tx += ay2 * pz - az2 * py; ty += az2 * px - ax2 * pz; tz += ax2 * py - ay2 * px
      }

      // driveline, with the slip controllers looking at live wheel speeds
      const v = vx * b.fx + vy * b.fy + vz * b.fz
      for (let i = 0; i < 4; i++) brake[i] = Math.max(direct[i], Math.min(pads[i], this.abs.cap(i, v, omega[i] * r[i])))
      const rim2 = omega[2] * (r[2] - SQUASH / 3), rim3 = omega[3] * (r[3] - SQUASH / 3)
      eng.torqueLimit = this.tcOn ? Math.min(this.escLimit, this.tc.cap(v, eng.G > 0 ? Math.max(rim2, rim3) : -Math.min(rim2, rim3)) / (Math.abs(eng.G) * 0.93)) : this.escLimit
      const m0 = Math.min(eng.frontMotor, this.tcFront[0].cap(v, omega[0] * r[0])), m1 = Math.min(eng.frontMotor, this.tcFront[1].cap(v, omega[1] * r[1]))
      const I2 = this.inertia[2], I3 = this.inertia[3]
      const b2 = brake[2] * clamp(omega[2] * 2, -1, 1), b3 = brake[3] * clamp(omega[3] * 2, -1, 1)
      const axle = eng.substep(h, omega[2] + omega[3], tt[2] + tt[3] - b2 - b3, I2)
      omega[0] += ((m0 + tt[0]) * h) / this.inertia[0]
      omega[1] += ((m1 + tt[1]) * h) / this.inertia[1]
      omega[2] += ((axle / 2 + tt[2]) * h) / I2
      omega[3] += ((axle / 2 + tt[3]) * h) / I3
      // limited slip: clutch packs drag the two sides together, harder with torque through the ramps
      const diff = this.spec.diff, pack = diff.preload + (axle > 0 ? diff.power : diff.coast) * Math.abs(axle)
      const share = clamp(((omega[2] - omega[3]) * I2) / 2, (-pack * h) / 2, (pack * h) / 2)
      omega[2] -= share / I2; omega[3] += share / I3
      for (let i = 0; i < 4; i++) {
        const stopping = (brake[i] * h) / this.inertia[i]
        omega[i] = Math.abs(omega[i]) <= stopping ? 0 : omega[i] - Math.sign(omega[i]) * stopping
      }

      // chassis
      vx += fx * im * h; vy += (fy * im - G) * h; vz += fz * im * h
      const lt = (tx * b.lx + ty * b.ly + tz * b.lz) / m.ix, ut = (tx * b.ux + ty * b.uy + tz * b.uz) / m.iy, ft = (tx * b.fx + ty * b.fy + tz * b.fz) / m.iz
      wx += (b.lx * lt + b.ux * ut + b.fx * ft) * h; wy += (b.ly * lt + b.uy * ut + b.fy * ft) * h; wz += (b.lz * lt + b.uz * ut + b.fz * ft) * h
      ix += fx; iy += fy; iz += fz; jx += tx; jy += ty; jz += tz
    }
    FORCE.x = ix / SUB; FORCE.y = iy / SUB; FORCE.z = iz / SUB; TORQUE.x = jx / SUB; TORQUE.y = jy / SUB; TORQUE.z = jz / SUB
    this.body.resetForces(false); this.body.resetTorques(false)
    this.body.addForce(FORCE, true); this.body.addTorque(TORQUE, true)
  }

  private splash(dt: number, speed: number, depth: number) {
    this.splashT -= dt
    if (this.splashT > 0 || Math.abs(speed) < 6) return
    for (let i = 0; i < 4; i++) if ((this.wet[i] || this.ground[i].type === 'water') && this.load[i] > 0) {
      const w = this.state.wheels[i]
      this.splashT = depth > 0 ? 0.25 : 0.12
      events.emit('splash', { x: w.cx, y: w.cy, z: w.cz, speed: Math.abs(speed) })
      return
    }
  }

  after(dt: number) {
    copy(this.prevP, this.curP); copyQ(this.prevQ, this.curQ)
    this.body.translation(this.curP); this.body.rotation(this.curQ); this.body.linvel(V); this.body.angvel(W)
    this.basis.set(this.curQ)
    const s = this.state, b = this.basis, k = 1 - Math.exp(-dt / 0.03), g = 1 / (dt * G)
    const ax = (V.x - this.lx) * g, ay = (V.y - this.ly) * g, az = (V.z - this.lz) * g
    this.lx = V.x; this.ly = V.y; this.lz = V.z
    s.longG += (ax * b.fx + ay * b.fy + az * b.fz - s.longG) * k
    s.latG += (ax * b.lx + ay * b.ly + az * b.lz - s.latG) * k
    s.vertG += (ax * b.ux + ay * b.uy + az * b.uz - s.vertG) * k
    this.publish()
    let air = true
    for (let i = 0; i < 4; i++) {
      const w = s.wheels[i], t = this.tyres[i]
      w.hubY = this.hub[i]; w.compression = this.hub[i] - this.droop[i]
      w.omega = this.omega[i]; w.spin = (w.spin + this.omega[i] * dt) % (Math.PI * 2)
      w.load = this.load[i]; w.onGround = this.load[i] > 0
      w.slipRatio = t.kappa; w.slipAngle = Math.atan(t.tanAlpha); w.slip = t.rho
      if (w.onGround) air = false
    }
    s.airborne = air; s.upsideDown = b.uy < 0.25; s.steerAngle = this.steer
    s.absActive = this.abs.active; s.tcActive = this.tc.active || this.esc.active
    this.engine.report((this.omega[2] + this.omega[3]) / 2)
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
