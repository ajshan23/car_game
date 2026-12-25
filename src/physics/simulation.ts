import RAPIER from '@dimforge/rapier3d-compat'
import type { Vector3 } from 'three'
import { CARS } from '@/cars/specs'
import { events } from '@/core/events'
import { FIXED_DT } from '@/core/loop'
import { runtime } from '@/core/runtime'
import type { SurfaceSample, VehicleControls, VehicleState } from '@/core/types'
import { createDamage } from '@/damage/state'
import { sampleSurface, surfaceHeight } from '@/world/layout'
import { PROPS } from '@/world/placements'
import type { PhysicsApi, Pose, RayHit, SpawnOptions } from './api'
import { ContactReporter } from './contacts'
import { MEMBER } from './groups'
import { PropField } from './props'
import { buildFlat, buildHighway, buildStatics, type Statics } from './statics'
import { TrafficVehicle } from './traffic'
import { FullVehicle, type SimVehicle, type SurfaceFn } from './vehicle'

const flatSurface: SurfaceFn = (_x, _z, o: SurfaceSample) => { o.height = 0; o.nx = 0; o.ny = 1; o.nz = 0; o.type = 'asphalt'; o.roadDist = -10; return o }

export interface SimulationOptions {
  /** 'city' is the game's map; 'flat' is an endless plane for proving-ground measurements */
  ground?: 'city' | 'flat'
}

export class Simulation implements PhysicsApi {
  ready = false
  /** seconds simulated */
  time = 0
  world!: RAPIER.World
  private readonly sims = new Map<string, SimVehicle>()
  private readonly list: SimVehicle[] = []
  private queue!: RAPIER.EventQueue
  private statics!: Statics
  private props: PropField | null = null
  private highway = false
  private contacts!: ContactReporter
  private starting: Promise<void> | null = null
  private readonly surface: SurfaceFn
  private readonly height: (x: number, z: number) => number
  private ray!: RAPIER.Ray

  constructor(private readonly opt: SimulationOptions = {}) {
    const flat = opt.ground === 'flat'
    this.surface = flat ? flatSurface : sampleSurface
    this.height = flat ? () => 0 : surfaceHeight
  }

  init(): Promise<void> {
    return (this.starting ??= RAPIER.init().then(() => {
      const w = (this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 }))
      w.timestep = FIXED_DT
      // After every step Rapier walks all bodies and colliders looking for pieces of torn soft bodies. There are none
      // here, and with 7,000 street props and trees that walk costs fifty times more than the simulation itself.
      w.mapNewSoftBodies = () => {}
      w.integrationParameters.numSolverIterations = 4
      this.queue = new RAPIER.EventQueue(true)
      this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })
      const flat = this.opt.ground === 'flat'
      this.statics = flat ? buildFlat(w) : buildStatics(w)
      this.props = flat ? null : new PropField(w, PROPS, surfaceHeight)
      this.contacts = new ContactReporter(w, this.statics, this.props)
      events.on('ignition', (e) => {
        const v = this.sims.get(e.vehicleId)
        if (!(v instanceof FullVehicle) || v.engine.on === e.on) return
        v.engine.shutdown = !e.on
        if (e.on) v.engine.crankOver(); else v.engine.cut()
      })
      // rays query the broad phase, which only learns about colliders during a step
      w.step(this.queue)
      this.props?.settle()
      this.ready = true
    }))
  }

  reset() {
    if (!this.ready) return
    for (const id of [...this.sims.keys()]) this.despawnVehicle(id)
    this.props?.reset()
    this.statics.setRaceBarriers(false)
  }

  spawnVehicle(o: SpawnOptions): VehicleState {
    if (!this.ready) throw new Error('physics.spawnVehicle called before init() finished')
    if (this.sims.has(o.id)) this.despawnVehicle(o.id)
    const spec = CARS[o.carId]
    const v: SimVehicle = o.fidelity === 'simple' ? new TrafficVehicle(this.world, o, spec, this.surface, this.height) : new FullVehicle(this.world, o, spec, this.surface)
    this.sims.set(o.id, v); this.list.push(v)
    this.contacts.vehicles.set(v.collider.handle, v)
    runtime.vehicles.set(o.id, v.state)
    return v.state
  }

  despawnVehicle(id: string) {
    const v = this.sims.get(id)
    if (!v) return
    this.contacts.forget(v.collider.handle)
    this.world.removeRigidBody(v.body)
    this.sims.delete(id); this.list.splice(this.list.indexOf(v), 1)
    if (runtime.vehicles.get(id) === v.state) runtime.vehicles.delete(id)
  }

  teleport(id: string, pose: Pose, speed = 0) { this.sims.get(id)?.place(pose, speed) }

  repair(id: string) {
    const v = this.sims.get(id)
    if (!v) return
    Object.assign(v.state.damage, createDamage())
    v.repair()
    events.emit('vehicle:repair', { vehicleId: id })
  }

  setControls(id: string, c: Partial<VehicleControls>) {
    const v = this.sims.get(id)
    if (!v) return
    const t = v.state.controls
    if (c.throttle !== undefined) t.throttle = c.throttle
    if (c.brake !== undefined) t.brake = c.brake
    if (c.steer !== undefined) t.steer = c.steer
    if (c.handbrake !== undefined) t.handbrake = c.handbrake
    if (c.clutch !== undefined) t.clutch = c.clutch
    if (c.horn !== undefined) t.horn = c.horn
    if (c.headlights !== undefined) t.headlights = c.headlights
    if (c.indicator !== undefined) t.indicator = c.indicator
    // one-shot requests stay pending until a fixed step has consumed them; "nothing" never cancels one
    if (c.shift) t.shift = c.shift
    if (c.gearRequest !== undefined && c.gearRequest !== null) t.gearRequest = c.gearRequest
  }

  setTarget(id: string, speed: number, x: number, z: number) { const v = this.sims.get(id); if (v instanceof TrafficVehicle) v.setTarget(speed, x, z) }
  setRaceBarriers(active: boolean) { if (this.ready) this.statics.setRaceBarriers(active) }
  buildHighway() { if (this.ready && !this.highway) { this.highway = true; buildHighway(this.world, this.statics.info); this.world.step(this.queue) } }
  setHold(id: string, held: boolean) { const v = this.sims.get(id); if (v) v.held = held }

  step(dt: number) {
    if (!this.ready) return
    const { list, world } = this, env = runtime.env
    this.time += dt
    if (Math.abs(world.timestep - dt) > 1e-9) world.timestep = dt
    this.slipstream()
    for (let i = 0; i < list.length; i++) list[i].before(dt, env, this.time)
    if (this.props) for (let i = 0; i < list.length; i++) this.props.strike(list[i], dt, this.time)
    world.step(this.queue)
    for (let i = 0; i < list.length; i++) list[i].after(dt)
    this.contacts.process(this.queue, this.time)
    this.props?.after()
  }

  /** A car within ~40 m of another's tail meets less air. */
  private slipstream() {
    const { list } = this
    for (let i = 0; i < list.length; i++) {
      const v = list[i]
      if (!(v instanceof FullVehicle)) continue
      let wake = 1
      if (v.state.speed > 20) for (let j = 0; j < list.length; j++) {
        const o = list[j]
        if (o === v || o.state.speed < 15) continue
        const dx = o.curP.x - v.curP.x, dz = o.curP.z - v.curP.z, b = v.basis, ahead = dx * b.fx + dz * b.fz
        if (ahead < 3 || ahead > 40) continue
        const off = Math.abs(dx * b.lx + dz * b.lz) / (1.2 + ahead * 0.06)
        if (off < 1) wake = Math.min(wake, 1 - 0.38 * (1 - off) * (1 - ahead / 40) * (o.basis.fx * b.fx + o.basis.fz * b.fz > 0.8 ? 1 : 0))
      }
      v.wake += (wake - v.wake) * 0.03
    }
  }

  interpolate(alpha: number) {
    const { list } = this
    for (let i = 0; i < list.length; i++) {
      const v = list[i], a = v.prevP, b = v.curP, p = v.prevQ, q = v.curQ, s = v.state
      s.position.set(a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha, a.z + (b.z - a.z) * alpha)
      // neighbouring steps are a fraction of a degree apart, so a normalised lerp is as good as a slerp
      const k = p.x * q.x + p.y * q.y + p.z * q.z + p.w * q.w < 0 ? -1 : 1
      s.quaternion.set(p.x + (q.x * k - p.x) * alpha, p.y + (q.y * k - p.y) * alpha, p.z + (q.z * k - p.z) * alpha, p.w + (q.w * k - p.w) * alpha).normalize()
    }
  }

  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, ignoreId?: string): RayHit | null {
    if (!this.ready) return null
    const r = this.ray, l = Math.hypot(dx, dy, dz) || 1
    r.origin.x = ox; r.origin.y = oy; r.origin.z = oz; r.dir.x = dx / l; r.dir.y = dy / l; r.dir.z = dz / l
    const h = this.world.castRayAndGetNormal(r, max, true, undefined, MEMBER.ray, undefined, ignoreId ? this.sims.get(ignoreId)?.body : undefined)
    if (!h) return null
    const d = h.timeOfImpact, v = this.contacts.vehicles.get(h.collider.handle)
    return { distance: d, x: ox + r.dir.x * d, y: oy + r.dir.y * d, z: oz + r.dir.z * d, nx: h.normal.x, ny: h.normal.y, nz: h.normal.z, vehicleId: v?.state.id }
  }

  applyImpulse(id: string, ix: number, iy: number, iz: number, at?: Vector3) {
    const v = this.sims.get(id)
    if (!v) return
    if (at) v.body.applyImpulseAtPoint({ x: ix, y: iy, z: iz }, at, true)
    else v.body.applyImpulse({ x: ix, y: iy, z: iz }, true)
    v.struck(Math.hypot(ix, iy, iz) / v.mass.mass)
  }
}
