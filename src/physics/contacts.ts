import type RAPIER from '@dimforge/rapier3d-compat'
import { events, type CollisionEvent } from '@/core/events'
import { propMaterial, type PropField } from './props'
import { vec } from './state'
import type { Statics } from './statics'
import type { SimVehicle } from './vehicle'

/** Repeated reports of the same sliding contact are at least this far apart, s. */
const SCRAPE_INTERVAL = 1 / 24
interface Touch { last: number; impulse: number; seen: number }

/** Turns the solver's contact forces into 'collision' events, one per vehicle pair and step. */
export class ContactReporter {
  readonly vehicles = new Map<number, SimVehicle>()
  private readonly touches = new Map<number, Map<number, Touch>>()
  private time = 0
  private sweep = 0
  private readonly n = vec()
  private readonly p = vec()
  private readonly f = vec()
  // accumulators for the pair being read
  private px = 0; private py = 0; private pz = 0
  private weight = 0

  constructor(private readonly world: RAPIER.World, private readonly statics: Statics, private readonly props: PropField | null) {}

  /** whether the car the contact points are read from is the pair's first collider */
  private first = true

  /**
   * Averages contact points in the frame of the car, trusting those that press hardest along the total force. The hulls
   * sit in the collider without offsets, so shape-local and car-local are the same thing.
   */
  private readonly read = (m: RAPIER.TempContactManifold, flipped: boolean) => {
    m.normal(this.n)
    const along = Math.abs(this.n.x * this.f.x + this.n.y * this.f.y + this.n.z * this.f.z)
    if (along < 0.3) return
    for (let i = 0, count = m.numContacts(); i < count; i++) {
      const w = along * (0.001 + Math.max(0, -m.contactDist(i)))
      if (!(this.first !== flipped ? m.localContactPoint1(i, this.p) : m.localContactPoint2(i, this.p))) continue
      this.px += this.p.x * w; this.py += this.p.y * w; this.pz += this.p.z * w; this.weight += w
    }
  }

  /**
   * The event carries the solver's real force. Per-contact impulses are not used: Rapier leaves them at zero whenever a
   * pair has several manifolds, which with compound car bodies is most of the time.
   */
  private readonly onForce = (e: RAPIER.TempContactForceEvent) => {
    const h1 = e.collider1(), h2 = e.collider2(), a = this.vehicles.get(h1), b = this.vehicles.get(h2)
    if (!a && !b) return
    e.totalForce(this.f)
    const F = Math.hypot(this.f.x, this.f.y, this.f.z)
    if (F <= 0) return
    this.f.x /= F; this.f.y /= F; this.f.z /= F
    const car = (a ?? b)!
    this.first = !!a; this.px = this.py = this.pz = this.weight = 0
    this.world.narrowPhase.contactPair(h1, h2, this.world.bodies, this.read)
    if (this.weight <= 0) return
    this.J = F * this.world.timestep
    // the force acts on the second collider, so the normal into the first is its opposite
    const nx = -this.f.x, ny = -this.f.y, nz = -this.f.z
    // contacts were found at the pose the step started from
    const lx = this.px / this.weight, ly = this.py / this.weight, lz = this.pz / this.weight, q = car.prevQ, o = car.prevP
    const cx = 2 * (q.y * lz - q.z * ly), cy = 2 * (q.z * lx - q.x * lz), cz = 2 * (q.x * ly - q.y * lx)
    const x = o.x + lx + q.w * cx + q.y * cz - q.z * cy, y = o.y + ly + q.w * cy + q.z * cx - q.x * cz, z = o.z + lz + q.w * cz + q.x * cy - q.y * cx
    // relative approach velocity of 1 against 2 before the solver ran
    let vx = 0, vy = 0, vz = 0
    if (a) { const rx = x - a.com.x, ry = y - a.com.y, rz = z - a.com.z; vx += a.v0.x + a.w0.y * rz - a.w0.z * ry; vy += a.v0.y + a.w0.z * rx - a.w0.x * rz; vz += a.v0.z + a.w0.x * ry - a.w0.y * rx }
    if (b) { const rx = x - b.com.x, ry = y - b.com.y, rz = z - b.com.z; vx -= b.v0.x + b.w0.y * rz - b.w0.z * ry; vy -= b.v0.y + b.w0.z * rx - b.w0.x * rz; vz -= b.v0.z + b.w0.x * ry - b.w0.y * rx }
    const vn = vx * nx + vy * ny + vz * nz, closing = Math.max(0, -vn)
    const sx = vx - nx * vn, sy = vy - ny * vn, sz = vz - nz * vn, tangential = Math.hypot(sx, sy, sz), k = tangential > 1e-3 ? 1 / tangential : 0
    this.tx = sx * k; this.ty = sy * k; this.tz = sz * k
    // A body wedged between two others is pressed far harder than it is slowed. What bends metal is the change of motion.
    if (a) this.J = Math.min(this.J, limit(a, closing))
    if (b) this.J = Math.min(this.J, limit(b, closing))
    if (a) this.report(a, h2, b, x, y, z, nx, ny, nz, closing, tangential, 1)
    if (b) this.report(b, h1, a, x, y, z, -nx, -ny, -nz, closing, tangential, -1)
    const prop = this.props && (this.props.byCollider.get(h1) ?? this.props.byCollider.get(h2))
    if (prop) this.props!.touched(prop, this.J, this.time, x, y, z)
  }
  /** impulse of the pair being reported, N·s */
  private J = 0
  /** direction the first collider slides along the second */
  private tx = 0; private ty = 0; private tz = 0

  private report(v: SimVehicle, other: number, hit: SimVehicle | undefined, x: number, y: number, z: number, nx: number, ny: number, nz: number, closing: number, tangential: number, sign: number) {
    const J = this.J, m = v.mass.mass, dv = J / m
    v.struck(dv)
    let mine = this.touches.get(v.collider.handle)
    if (!mine) this.touches.set(v.collider.handle, (mine = new Map()))
    let t = mine.get(other)
    if (!t) mine.set(other, (t = { last: -1, impulse: 0, seen: 0 }))
    t.seen = this.time; t.impulse += J
    const impact = closing > 0.4 && dv > 0.12, scrape = tangential > 1.5 && this.time - t.last >= SCRAPE_INTERVAL
    if (!impact && !scrape) return
    const impulse = impact ? J : t.impulse
    t.last = this.time; t.impulse = 0
    let kind: CollisionEvent['other'] = 'vehicle', material: CollisionEvent['otherMaterial'] = 'metal', id: string | undefined
    if (hit) id = hit.state.id
    else {
      const prop = this.props?.byCollider.get(other), info = this.statics.info.get(other)
      if (prop) { kind = 'prop'; id = String(prop.state.id); material = propMaterial(prop.state.kind) }
      else if (info) { kind = info.kind; material = info.material }
    }
    events.emit('collision', { vehicleId: v.state.id, other: kind, otherId: id, otherMaterial: material, x, y, z, nx, ny, nz, impulse, closing, tangential, tx: this.tx * sign, ty: this.ty * sign, tz: this.tz * sign, energy: (impulse * closing) / 2 })
  }

  process(queue: RAPIER.EventQueue, time: number) {
    this.time = time
    queue.drainContactForceEvents(this.onForce)
    // forget contacts that ended, so impulse from an old scrape never leaks into a new one
    if (time - this.sweep > 0.5) {
      this.sweep = time
      for (const m of this.touches.values()) for (const [k, t] of m) if (time - t.seen > 0.2) m.delete(k)
    }
  }
  forget(handle: number) { this.vehicles.delete(handle); this.touches.delete(handle) }
}
/** Most impulse a contact can plausibly have put into this car: what it lost, or what stopping the approach takes. */
const limit = (v: SimVehicle, closing: number) => {
  const n = v.state.velocity
  return v.mass.mass * Math.max(Math.hypot(n.x - v.v0.x, n.y - v.v0.y, n.z - v.v0.z) + 0.2, 1.2 * closing)
}
