/**
 * Civilian traffic brain. Decides speed and steering point for every 'simple' vehicle; physics moves the bodies.
 * Headless: talks to the simulation only through PhysicsApi, so tests drive it with a small fake.
 *
 * Longitudinal: Intelligent Driver Model against the nearest of { leader, stop line, obstacle in the corridor }.
 * Junctions: a driver commits before the stop line only when the light, conflicting paths and the space beyond
 * the junction all allow it, so the box is never blocked and flow cannot lock up.
 */
import { clamp, damp, mulberry32 } from '@/core/rng'
import { signalColor } from '@/core/signals'
import type { CollisionEvent } from '@/core/events'
import type { TrafficCarId, VehicleState } from '@/core/types'
import type { PhysicsApi } from '@/physics/api'
import { TRAFFIC_CARS } from '@/cars/specs'
import { INTERSECTIONS } from '@/world/layout'
import { newSample, projectedLat } from '../path'
import type { Walkers } from '../walkers'
import { LANES, LANE_OFFSET, type Connector, type Lane, type Seg } from './lanes'

export type DriverMode = 'drive' | 'stunned' | 'wreck'
export interface Driver {
  id: string; carId: TrafficCarId; car: VehicleState
  /** distances from the vehicle origin to the bumpers, half width */
  front: number; rear: number; halfW: number
  seg: Seg; s: number
  next: Connector | null
  /** lane being left during a lane change; still occupied */
  ghost: Lane | null
  /** offset from the lane centre, positive right, and where it is heading */
  off: number; offGoal: number
  /** measured offset; trails `off` by the car's own response */
  lat: number
  v: number; vCmd: number; acc: number
  committed: boolean; boxCleared: boolean
  mode: DriverMode; modeT: number
  /** personality */
  pace: number; headway: number
  /** 0..1 how bad the last crash was */
  shock: number
  indicator: -1 | 0 | 1 | 2
  /** seconds: standing still, waiting at the head of a queue, blocked by an obstacle, since last lane change */
  still: number; waitHead: number; blocked: number; sinceChange: number
  hornCd: number; hornHold: number; fright: number; detourT: number
  lastFrontPastLine: boolean
}
interface Obstacle { x: number; z: number; yaw: number; hl: number; hw: number; vx: number; vz: number; walker: boolean; driver: Driver | null; player: boolean }
export interface TrafficView {
  /** where the action is: player position, or camera when there is none */
  x: number; z: number
  /** true when a point could be on screen; used to spawn and recycle out of sight */
  visible: (x: number, z: number) => boolean
}
export interface TrafficHooks {
  horn: (d: Driver) => void
  /** called when a front bumper crosses a stop line, with the light shown at that moment */
  crossed?: (d: Driver, c: Connector, color: string) => void
}

/** Physics accelerates a simple vehicle at SPEED_GAIN × (target − speed), so this turns an acceleration into a target. */
const SPEED_GAIN = 1.6
const A_MAX = 1.9, B_COMF = 2.6, S0 = 2.3
const SPAWN_MIN = 80, SPAWN_MAX = 260, KEEP = 310
export const MAX_TRAFFIC = 44
const MIX: [TrafficCarId, number][] = [['sedan', 0.44], ['suv', 0.21], ['taxi', 0.17], ['van', 0.13], ['bus', 0.05]]
const smp = newSample()
/** Time to cover `dist` from speed `v`, accelerating gently up to `vMax`. */
const travelTime = (dist: number, v: number, vMax: number, a = 1.8) => {
  if (dist <= 0) return 0
  v = Math.min(Math.max(v, 0), vMax)
  const dv = (vMax * vMax - v * v) / (2 * a)
  return dist < dv ? (Math.sqrt(v * v + 2 * a * dist) - v) / a : (vMax - v) / a + (dist - dv) / vMax
}
const hit = { v: 0, o: null as Obstacle | null }

export class TrafficSim {
  readonly drivers: Driver[] = []
  private readonly rng: () => number
  private serial = 0
  private readonly cars = new Map<Seg, Driver[]>()
  private readonly touched: Seg[] = []
  private readonly holders: Driver[][] = INTERSECTIONS.map(() => [])
  private readonly inbound = new Map<Lane, number>()
  private readonly obstacles: Obstacle[] = []
  private obstacleCount = 0
  private spawnT = 0
  private filled = false
  private lastX = 0
  private lastZ = 0
  time = 0

  constructor(private readonly phys: PhysicsApi, private readonly vehicles: ReadonlyMap<string, VehicleState>, private readonly hooks: TrafficHooks, seed = 11) { this.rng = mulberry32(seed) }

  clear() { for (const d of this.drivers) if (this.vehicles.has(d.id)) this.phys.despawnVehicle(d.id); this.drivers.length = 0; this.filled = false }
  /** Forget everything without touching physics (it was reset under us). */
  forget() { this.drivers.length = 0; this.filled = false }
  byId(id: string) { for (const d of this.drivers) if (d.id === id) return d; return undefined }

  update(dt: number, time: number, target: number, view: TrafficView, player: VehicleState | undefined, walkers: Walkers | null, wetness = 0) {
    if (dt <= 0) return
    this.time = time
    for (let i = this.drivers.length - 1; i >= 0; i--) if (!this.vehicles.has(this.drivers[i].id)) this.drivers.splice(i, 1)
    this.population(dt, target, view)
    this.locate(dt)
    this.gatherObstacles(player, walkers)
    const grip = 1 - 0.35 * wetness
    for (const d of this.drivers) {
      // shoved out of its lane without a real crash: stop, gather your wits, find the way back
      if (d.mode === 'drive' && !d.ghost && Math.abs(d.lat - d.off) > 2.4) { d.mode = 'stunned'; d.modeT = 2; d.shock = 0; d.vCmd = 0 }
      if (d.mode === 'drive') this.drive(d, dt, player, grip)
      else this.recover(d, dt)
    }
  }

  /* ───────── population ───────── */
  private population(dt: number, target: number, view: TrafficView) {
    const want = Math.min(MAX_TRAFFIC, Math.round(target))
    // the player was moved somewhere else: fill the new neighbourhood at once
    if (Math.hypot(view.x - this.lastX, view.z - this.lastZ) > 90 && this.filled) {
      for (let i = this.drivers.length - 1; i >= 0; i--) { const d = this.drivers[i], p = d.car.position; if (Math.hypot(p.x - view.x, p.z - view.z) > KEEP) { this.phys.despawnVehicle(d.id); this.drivers.splice(i, 1) } }
      this.filled = false
    }
    this.lastX = view.x; this.lastZ = view.z
    if (!this.filled) {
      this.filled = true
      for (let i = 0; i < want * 6 && this.drivers.length < want; i++) this.trySpawn(view, 28, true)
    }
    this.spawnT -= dt
    if (this.spawnT > 0) return
    this.spawnT = 0.25
    for (let i = this.drivers.length - 1; i >= 0; i--) {
      const d = this.drivers[i], p = d.car.position, dist = Math.hypot(p.x - view.x, p.z - view.z)
      const surplus = this.drivers.length > want
      const dead = d.mode === 'wreck' && d.modeT > 12
      if (!(dist > KEEP || (dist > 60 && (dead || d.still > 90)) || (surplus && dist > 90))) continue
      if (view.visible(p.x, p.z)) continue
      this.phys.despawnVehicle(d.id); this.drivers.splice(i, 1)
      break
    }
    if (this.drivers.length < want) for (let i = 0; i < 4; i++) if (this.trySpawn(view, SPAWN_MIN, false)) break
  }

  private trySpawn(view: TrafficView, minDist: number, evenIfSeen: boolean): boolean {
    const lane = LANES[(this.rng() * LANES.length) | 0]
    const s = 8 + this.rng() * (lane.len - 55)
    if (s < 8) return false
    lane.path.at(s, smp)
    const dist = Math.hypot(smp.x - view.x, smp.z - view.z)
    if (dist < minDist || dist > SPAWN_MAX) return false
    // Long parkway lanes would soak up everyone: thin them out by length actually near the player.
    if (lane.parkway && this.rng() < 0.45) return false
    for (const d of this.drivers) { const p = d.car.position; if ((p.x - smp.x) ** 2 + (p.z - smp.z) ** 2 < 17 * 17) return false }
    for (const v of this.vehicles.values()) if ((v.position.x - smp.x) ** 2 + (v.position.z - smp.z) ** 2 < 17 * 17) return false
    if (!evenIfSeen && view.visible(smp.x, smp.z)) return false
    let r = this.rng(), carId: TrafficCarId = 'sedan'
    for (const [id, w] of MIX) { carId = id; if ((r -= w) <= 0) break }
    if (carId === 'bus' && (lane.parkway || this.drivers.some((d) => d.carId === 'bus' && this.drivers.length < 20))) carId = 'suv'
    this.add(lane, s, carId)
    return true
  }

  add(lane: Lane, s: number, carId: TrafficCarId, speed?: number): Driver {
    const spec = TRAFFIC_CARS[carId], { length, wheelbase, frontOverhang, width } = spec.dims
    lane.path.at(s, smp)
    const v = speed ?? lane.vmax[Math.min(lane.path.n - 1, Math.round(s / lane.path.step))] * 0.75
    const id = `traffic-${this.serial++}`
    const paint = spec.paints[(this.rng() * spec.paints.length) | 0].color
    const car = this.phys.spawnVehicle({ id, carId, kind: 'traffic', fidelity: 'simple', paint, x: smp.x, z: smp.z, yaw: Math.atan2(smp.tx, smp.tz), speed: v })
    const front = wheelbase / 2 + frontOverhang
    const d: Driver = {
      id, carId, car, front, rear: length - front, halfW: width / 2, seg: lane, s, next: null, ghost: null, off: 0, offGoal: 0, lat: 0, v, vCmd: v, acc: 0,
      committed: false, boxCleared: false, mode: 'drive', modeT: 0, pace: 0.88 + this.rng() * 0.2, headway: 1.05 + this.rng() * 0.6, shock: 0,
      indicator: 0, still: 0, waitHead: 0, blocked: 0, sinceChange: this.rng() * 10, hornCd: 0, hornHold: 0, fright: 0, detourT: 0, lastFrontPastLine: false,
    }
    d.next = this.pickNext(d, lane)
    this.drivers.push(d)
    return d
  }

  private pickNext(d: Driver, lane: Lane, avoid: Connector | null = null): Connector | null {
    let total = 0
    const w = (c: Connector) => {
      if (c === avoid) return 0.001
      let x = c.turn === 'S' ? 1 : c.turn === 'R' ? 0.5 : 0.38
      if (d.carId === 'bus' && c.turn !== 'S') x *= c.turn === 'R' ? 0.02 : 0.3
      if (c.to.parkway) x *= 0.5
      for (const o of this.drivers) if (o.mode !== 'drive' && (o.seg === c.to || o.seg === c.to.sibling)) x *= 0.15
      return x
    }
    for (const c of lane.next) total += w(c)
    let r = this.rng() * total
    for (const c of lane.next) if ((r -= w(c)) <= 0) return c
    return lane.next[lane.next.length - 1] ?? null
  }

  /* ───────── where is everybody ───────── */
  private locate(dt: number) {
    for (const seg of this.touched) this.cars.get(seg)!.length = 0
    this.touched.length = 0
    for (const h of this.holders) h.length = 0
    this.inbound.clear()
    for (const d of this.drivers) {
      d.v = d.car.speed
      const p = d.car.position
      d.s = d.seg.path.project(p.x, p.z, d.s - 4, d.s + 8 + Math.abs(d.v) * dt * 2); d.lat = projectedLat()
      if (d.mode === 'drive' && d.s > d.seg.len) {
        if (d.seg.kind === 'lane') {
          if (d.next) { d.s -= d.seg.len; d.seg = d.next; d.ghost = null; d.waitHead = 0 }
        } else {
          const c = d.seg as Connector
          d.s -= c.len; d.seg = c.to; d.next = this.pickNext(d, c.to); d.committed = false; d.boxCleared = false; d.lastFrontPastLine = false
        }
      }
      this.enter(d.seg, d)
      if (d.ghost) this.enter(d.ghost, d)
      // A committed or turning driver holds the junction until the tail is clear of it.
      if (d.seg.kind === 'turn') this.hold(d, d.seg as Connector)
      else if (d.committed && d.next) this.hold(d, d.next)
      else if (d.s - d.rear < 0) { const n = (d.seg as Lane).from; this.holders[n].push(d) }
      d.still = Math.abs(d.v) < 0.4 ? d.still + dt : 0
      d.hornCd -= dt; d.sinceChange += dt; d.fright = Math.max(0, d.fright - dt)
      if (d.hornHold > 0 && (d.hornHold -= dt) <= 0) this.phys.setControls(d.id, { horn: false })
    }
    for (const seg of this.touched) { const a = this.cars.get(seg)!; for (let i = 1; i < a.length; i++) { const x = a[i]; let j = i - 1; while (j >= 0 && a[j].s > x.s) { a[j + 1] = a[j]; j-- } a[j + 1] = x } }
  }
  private enter(seg: Seg, d: Driver) {
    let a = this.cars.get(seg)
    if (!a) this.cars.set(seg, (a = []))
    if (!a.length) this.touched.push(seg)
    a.push(d)
  }
  private hold(d: Driver, c: Connector) { this.holders[c.node].push(d); this.inbound.set(c.to, (this.inbound.get(c.to) ?? 0) + d.front + d.rear + 2.5) }
  /** The connector a driver occupies or has reserved. */
  private conn = (d: Driver): Connector | null => (d.seg.kind === 'turn' ? (d.seg as Connector) : d.committed ? d.next : null)

  private gatherObstacles(player: VehicleState | undefined, walkers: Walkers | null) {
    let n = 0
    const put = (x: number, z: number, yaw: number, hl: number, hw: number, vx: number, vz: number, walker: boolean, driver: Driver | null, isPlayer: boolean) => {
      const o = this.obstacles[n] ?? (this.obstacles[n] = {} as Obstacle)
      o.x = x; o.z = z; o.yaw = yaw; o.hl = hl; o.hw = hw; o.vx = vx; o.vz = vz; o.walker = walker; o.driver = driver; o.player = isPlayer; n++
    }
    const yawOf = (v: VehicleState) => { const q = v.quaternion; return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)) }
    for (const v of this.vehicles.values()) if (v.kind !== 'traffic') put(v.position.x, v.position.z, yawOf(v), v.spec.dims.length / 2, v.spec.dims.width / 2, v.velocity.x, v.velocity.z, false, null, v === player)
    for (const d of this.drivers) if (d.mode !== 'drive' || Math.abs(d.off) > 0.9 || d.detourT > 0) put(d.car.position.x, d.car.position.z, yawOf(d.car), (d.front + d.rear) / 2, d.halfW, d.car.velocity.x, d.car.velocity.z, false, d, false)
    if (walkers) for (let i = 0; i < walkers.count; i++) if (walkers.onRoad[i]) put(walkers.x[i], walkers.z[i], 0, 0.3, 0.3, walkers.vx[i], walkers.vz[i], true, null, false)
    this.obstacleCount = n
  }

  /** Nearest obstacle in the strip the car would sweep at lateral offset `off`. Fills `hit`, returns the bumper gap or Infinity. */
  private corridor(d: Driver, off: number, look: number, everyone = false): number {
    let best = Infinity
    const p = d.car.position
    const total = everyone ? this.drivers.length : 0
    for (let i = 0; i < this.obstacleCount + total; i++) {
      let o = this.obstacles[i]
      if (i >= this.obstacleCount) {
        const q = this.drivers[i - this.obstacleCount]
        if (q === d) continue
        const y = q.car.quaternion
        o = scratch; o.x = q.car.position.x; o.z = q.car.position.z; o.yaw = Math.atan2(2 * (y.x * y.z + y.w * y.y), 1 - 2 * (y.x * y.x + y.y * y.y))
        o.hl = (q.front + q.rear) / 2; o.hw = q.halfW; o.vx = q.car.velocity.x; o.vz = q.car.velocity.z; o.walker = false; o.driver = q; o.player = false
      }
      if (o.driver === d) continue
      const dx = o.x - p.x, dz = o.z - p.z
      if (dx * dx + dz * dz > (look + 12) ** 2) continue
      let base = 0
      for (let leg = 0; leg < 3; leg++) {
        const seg = leg === 0 ? d.seg : leg === 1 ? (d.seg.kind === 'lane' ? d.next : (d.seg as Connector).to) : d.seg.kind === 'lane' ? d.next?.to : null
        if (!seg) break
        const from = leg === 0 ? d.s : 0, room = look + d.front - base
        if (room <= 0) break
        const s = seg.path.project(o.x, o.z, from, Math.min(seg.len, from + room)), lat = projectedLat()
        const inside = s >= from - 0.5 && s <= seg.len + 1
        if (inside && Math.abs(lat) < 14) {
          seg.path.at(s, smp)
          const c = Math.abs(Math.sin(o.yaw) * smp.tx + Math.cos(o.yaw) * smp.tz), sn = Math.sqrt(Math.max(0, 1 - c * c))
          const along = o.walker ? 0.3 : c * o.hl + sn * o.hw, across = o.walker ? 0.3 : sn * o.hl + c * o.hw
          const vLat = -o.vx * smp.tz + o.vz * smp.tx, vAlong = o.vx * smp.tx + o.vz * smp.tz
          // people and turning cars are judged where they will be, not only where they are
          const ahead = clamp(vLat * (o.walker ? 1.9 : 0.8), -5, 5)
          const lo = Math.min(lat, lat + ahead) - across, hi = Math.max(lat, lat + ahead) + across
          const pad = d.halfW + (o.walker ? 0.75 : 0.35), w = leg === 0 ? off : 0
          if (hi > w - pad && lo < w + pad) {
            const gap = base + (s - from) - along - d.front
            if (gap > -(d.front + d.rear) * 0.6 && gap < best) { best = gap; hit.v = vAlong; hit.o = o === scratch ? null : o }
          }
          break
        }
        base += leg === 0 ? seg.len - d.s : seg.len
      }
    }
    return best < look ? best : Infinity
  }

  /* ───────── driving ───────── */
  private idm(d: Driver, gap: number, vLead: number, s0 = S0): number {
    const g = Math.max(gap, 0.1), dv = d.v - vLead
    const want = s0 + Math.max(0, d.v * d.headway + (d.v * dv) / (2 * Math.sqrt(A_MAX * B_COMF)))
    return A_MAX * (1 - (want / g) ** 2)
  }

  private drive(d: Driver, dt: number, player: VehicleState | undefined, grip: number) {
    const seg = d.seg, lane = seg.kind === 'lane' ? (seg as Lane) : null
    const turn = lane ? d.next : (seg as Connector)
    const big = d.carId === 'bus' || d.carId === 'van'

    // 1. the speed this driver wants here
    let v0 = seg.vmax[clamp(Math.round(d.s / seg.path.step), 0, seg.path.n - 1)]
    const toEnd = seg.len - d.s
    const beyond = lane ? turn : (seg as Connector).to
    if (beyond) v0 = Math.min(v0, Math.sqrt(beyond.vmax[0] ** 2 + 2 * 1.7 * Math.max(0, toEnd)))
    v0 *= d.pace * (big ? 0.9 : 1) * (0.8 + 0.2 * grip)
    for (const o of this.drivers) if (o.mode !== 'drive' && Math.abs(o.car.position.x - d.car.position.x) + Math.abs(o.car.position.z - d.car.position.z) < 26) v0 = Math.min(v0, 5) // everybody slows down to look
    let acc = A_MAX * (big ? 0.65 : 1) * (1 - (d.v / Math.max(v0, 0.5)) ** 4)
    if (acc < -2.2) acc = -2.2

    // 2. the car in front, through the junction if need be
    const lead = this.leader(d)
    if (lead) acc = Math.min(acc, this.idm(d, lead.gap, lead.v))

    // 3. the junction
    let waiting = false
    if (lane && turn) {
      const toLine = toEnd - d.front
      const stopDist = (d.v * d.v) / (2 * 3)
      if (toLine < -0.35) d.committed = true // already over the line, whatever happened: clear the box
      const color = signalColor(turn.node, lane.axis, this.time)
      // held up after deciding to go, and the light has changed meanwhile: think again
      if (d.committed && toLine > 0.2 && color !== 'green' && color !== 'flash' && stopDist < toLine) d.committed = false
      if (!d.committed && toLine < Math.max(stopDist + 12, 22)) {
        const go = this.mayEnter(d, turn, toLine, color)
        if (go && toLine < stopDist + Math.max(2.5, d.v * 0.5)) d.committed = true
        else if (!go) {
          acc = Math.min(acc, this.idm(d, Math.max(toLine + S0 - 0.9, 0.05), 0))
          waiting = toLine < 6 && d.v < 0.6
          if (color !== 'green') d.waitHead = 0
        }
      }
      if (toLine < 0 && !d.lastFrontPastLine) { d.lastFrontPastLine = true; this.hooks.crossed?.(d, turn, color) }
      d.waitHead = waiting ? d.waitHead + dt : 0
      if (d.waitHead > 16 && lane.next.length > 1) { const alt = this.pickNext(d, lane, turn); if (alt !== turn) { d.next = alt; d.waitHead = 6 } }
    }
    if (turn && turn.waitS > 0 && !d.boxCleared && (!lane || d.committed)) {
      const at = lane ? d.s - lane.len : d.s, hold = turn.waitS - (at + d.front)
      if (this.gapForLeft(d, turn, at)) { if (hold < 5) d.boxCleared = true }
      else acc = Math.min(acc, this.idm(d, Math.max(hold + S0 - 0.3, 0.05), 0))
    }

    if (turn && (!lane || d.committed)) acc = Math.min(acc, this.yieldInBox(d, turn, lane))

    // 4. anything that is where it should not be: people, the player, wrecks
    const look = clamp(d.v * 3.2 + 12, 14, 60)
    const gap = this.corridor(d, d.off, look)
    let blockedBy: Obstacle | null = null, foot = false
    if (gap < Infinity) {
      const o = hit.o, still = Math.hypot(o?.vx ?? 0, o?.vz ?? 0) < 0.8
      acc = Math.min(acc, this.idm(d, gap, Math.max(0, hit.v), o && still && !o.walker ? 6 : o?.walker ? 3 : S0))
      if (o && still && !o.walker && gap < 22) blockedBy = o
      foot = o !== null && o.walker
    }
    d.blocked = blockedBy && d.v < 2.5 ? d.blocked + dt : Math.max(0, d.blocked - dt)
    if (blockedBy?.player && d.blocked > 3.5) this.honk(d)

    // 5. lane choice
    // nobody overtakes round a person who is crossing
    if (lane && d.detourT <= 0 && !(foot && d.still < 8)) this.considerLaneChange(d, lane, acc, blockedBy !== null, toEnd)
    if (d.blocked > 5 && d.detourT <= 0) this.tryDetour(d)
    if (d.detourT > 0 && (d.detourT -= dt) <= 0) d.offGoal = 0

    // 6. fright: a fast player on a collision course
    let swerve = 0
    if (player) {
      const f = this.threat(d, player)
      if (f !== 0) {
        d.fright = 1.4
        this.honk(d)
        if (f === 1) acc = Math.min(acc, -7.5)
        else if (f === 2) { acc = Math.min(acc, -4.5); swerve = 1.5 }
        else swerve = 0.9
      }
      if (d.fright > 0 && f === 0) acc = Math.min(acc, 0.3)
    }
    d.acc = acc

    // 7. actuation
    const goal = d.offGoal + swerve
    const rate = clamp(d.v * 0.3, 0, swerve ? 3.4 : 1.5)
    d.off += clamp(goal - d.off, -rate * dt, rate * dt)
    if (d.ghost && Math.abs(d.off) < 0.6 && Math.abs(d.lat) < 0.8) d.ghost = null
    d.vCmd = Math.max(0, d.v + clamp(acc, -7.5, 3) / SPEED_GAIN)
    if (acc < 0 && d.v < 0.25) d.vCmd = 0
    this.steer(d)
    this.signal(d, lane, turn, toEnd)
  }

  private steer(d: Driver) {
    const wb = d.car.spec.dims.wheelbase
    const ahead = d.s + clamp(3.2 + wb * 0.5 + d.v * 0.62, 4.5, 15)
    let seg: Seg = d.seg, s = ahead
    if (s > seg.len) { const n: Seg | null = seg.kind === 'lane' ? d.next : (seg as Connector).to; if (n) { s -= seg.len; seg = n; if (s > seg.len && seg.kind === 'turn') { s -= seg.len; seg = (seg as Connector).to } } }
    seg.path.at(s, smp)
    this.phys.setTarget(d.id, d.vCmd, smp.x - smp.tz * d.off, smp.z + smp.tx * d.off)
  }

  private signal(d: Driver, lane: Lane | null, turn: Connector | null, toEnd: number) {
    let ind: -1 | 0 | 1 = 0
    // positive lateral is right; the indicator uses the steering sign, +1 = left
    if (d.ghost || Math.abs(d.offGoal - d.off) > 1.2) ind = d.offGoal - d.off > 0 ? -1 : 1
    else if (turn && (!lane || toEnd < 38)) ind = turn.turn === 'L' ? 1 : turn.turn === 'R' ? -1 : 0
    if (ind !== d.indicator) { d.indicator = ind; this.phys.setControls(d.id, { indicator: ind }) }
  }

  private honk(d: Driver) {
    if (d.hornCd > 0) return
    d.hornCd = 2.5 + this.rng() * 4; d.hornHold = 0.5 + this.rng() * 0.5
    this.phys.setControls(d.id, { horn: true })
    this.hooks.horn(d)
  }

  private readonly leadOut = { gap: 0, v: 0 }
  private leader(d: Driver): { gap: number; v: number } | null {
    const out = this.leadOut
    const list = this.cars.get(d.seg)!
    let best: Driver | null = null, bs = Infinity
    for (const o of list) if (o !== d && o.s > d.s && o.s < bs && !(o.ghost === d.seg && Math.abs(o.lat) < 1.3)) { best = o; bs = o.s }
    if (best) { out.gap = bs - best.rear - d.s - d.front; out.v = best.v; return out }
    let base = d.seg.len - d.s, seg: Seg | null = d.seg.kind === 'lane' ? d.next : (d.seg as Connector).to
    // a car that left our lane on another connector still has its tail in our way until the paths part
    if (d.seg.kind === 'lane') for (const o of this.holders[(d.seg as Lane).to]) {
      if (o === d || o.seg.kind !== 'turn' || (o.seg as Connector).from !== d.seg || o.seg === d.next || !d.next) continue
      const c = d.next.conflicts.find((q) => q.with === o.seg)
      if (c && o.s - o.rear < c.o1) { const g = base + o.s - o.rear - d.front; if (!best || g < out.gap) { best = o; out.gap = g; out.v = o.v } }
    }
    for (let leg = 0; leg < 2 && seg && base < 70; leg++) {
      const l = this.cars.get(seg)
      if (l?.length) { const o = l[0], g = base + o.s - o.rear - d.front; if (!best || g < out.gap) { best = o; out.gap = g; out.v = o.v } break }
      base += seg.len
      seg = seg.kind === 'turn' ? (seg as Connector).to : null
    }
    return best ? out : null
  }

  private mayEnter(d: Driver, c: Connector, toLine: number, color: string): boolean {
    if (color === 'red') return false
    if (color === 'amber' && (d.v * d.v) / (2 * 3.2) < toLine) return false
    // room beyond the junction, counting those already on their way to it
    const out = this.cars.get(c.to)
    if (out?.length) {
      const last = out[0], rear = last.s - last.rear + (last.v > 4 ? 9 : 0)
      if (rear - (this.inbound.get(c.to) ?? 0) < d.front + d.rear + 2) return false
    }
    const eta = toLine / Math.max(d.v, 3)
    for (const h of this.holders[c.node]) {
      if (h === d) continue
      const hc = this.conn(h)
      if (!hc || hc === c) continue
      const k = c.conflicts.find((q) => q.with === hc)
      if (!k || k.shared) continue
      const hs = h.seg.kind === 'turn' ? h.s : h.s - h.seg.len
      if (hs - h.rear > k.o1) continue // its tail is already past our crossing point
      if (c.waitS > 0 && k.s0 >= c.waitS) continue // sorted out from the waiting place in the middle
      const clears = (k.o1 - hs + h.rear) / Math.max(h.v, 1.5)
      if (h.v > 2.5 && clears < eta + k.s0 / Math.max(d.v, 4) - 0.8) continue
      return false
    }
    // one left turner at a time in the middle, and never one that would be caught there by a jam
    if (c.waitS > 0) for (const h of this.holders[c.node]) if (h !== d && h.seg === c && !h.boxCleared) return false
    return true
  }

  /** Safety net: never drive into the side of someone already across our path, whoever had priority. */
  private yieldInBox(d: Driver, c: Connector, lane: Lane | null): number {
    if (d.still > 7) return Infinity
    const front = (lane ? d.s - lane.len : d.s) + d.front
    let acc = Infinity
    for (const h of this.holders[c.node]) {
      if (h === d || h.seg.kind !== 'turn') continue
      const k = c.conflicts.find((q) => q.with === h.seg)
      if (!k || k.shared || front > k.s0 + 1 || h.s + h.front < k.o0 || h.s - h.rear > k.o1) continue
      if (h.v > 2 && (k.o1 - h.s + h.rear) / h.v < (k.s0 - front) / Math.max(d.v, 1) - 0.3) continue
      acc = Math.min(acc, this.idm(d, Math.max(k.s0 - front + 1.2, 0.05), 0))
    }
    return acc
  }

  /** Is there a big enough hole in the oncoming traffic to finish a left turn? */
  private gapForLeft(d: Driver, c: Connector, at: number): boolean {
    for (const k of c.conflicts) {
      if (k.shared) continue
      const need = travelTime(k.s1 + d.rear - at, d.v, 6 * d.pace, d.carId === 'bus' || d.carId === 'van' ? 1.1 : 1.7) + 0.7
      for (const h of this.holders[c.node]) {
        if (h === d || this.conn(h) !== k.with) continue
        const hs = h.seg.kind === 'turn' ? h.s : h.s - h.seg.len
        if (hs - h.rear < k.o1) return false
      }
      if (k.with.from.axis !== c.from.axis) continue
      const color = signalColor(c.node, k.with.from.axis, this.time)
      const l = this.cars.get(k.with.from)
      if (!l) continue
      for (let i = l.length - 1; i >= 0; i--) {
        const o = l[i]
        if (o.next !== k.with || o.mode !== 'drive') continue
        const dist = o.seg.len - o.s - o.front
        if (color !== 'green' && !o.committed) break
        if (travelTime(dist + k.o0, o.v, 13.4, 2) < need) return false
      }
    }
    return true
  }

  private considerLaneChange(d: Driver, lane: Lane, acc: number, obstructed: boolean, toEnd: number) {
    if (d.ghost || d.committed || lane.len < 40) return
    const urgent = obstructed || d.blocked > 0.5
    if (d.sinceChange < (urgent ? 1.5 : 7) || d.v < 0.3 && !urgent) return
    if (d.s < 6 || toEnd - d.front < (urgent ? 9 : 28)) return
    const other = lane.sibling
    const pushy = d.fright > 0 && lane.idx === 0
    if (!urgent && !pushy && !(acc < 0.35 && d.v > 2)) return
    if (d.carId === 'bus' && !urgent) return
    const p = d.car.position, s = other.path.project(p.x, p.z, d.s - 25, d.s + 25)
    const list = this.cars.get(other)
    let ahead = Infinity, vAhead = 0
    if (list) for (const o of list) {
      if (o === d) continue
      if (o.s >= s) { const g = o.s - o.rear - s - d.front; if (g < ahead) { ahead = g; vAhead = o.v } }
      else { const g = s - d.rear - o.s - o.front; if (g < 3 + Math.max(0, o.v * 0.9 + (o.v - d.v) * 1.6)) return }
    }
    if (ahead < 4 + d.v * 0.7) return
    const gain = Math.min(A_MAX * (1 - (d.v / 13) ** 4), ahead < 90 ? this.idm(d, ahead, vAhead) : 9)
    if (!urgent && !pushy && gain < acc + 0.45 + (other.idx === 0 ? 0 : 0.15)) return
    const shift = LANE_OFFSET[lane.idx] - LANE_OFFSET[other.idx]
    const prevOff = d.off
    const myS = d.s
    d.seg = other; d.s = s
    if (this.corridor(d, 0, 16) < 14) { d.seg = lane; d.s = myS; return }
    d.ghost = lane; d.off = prevOff + shift; d.offGoal = 0; d.sinceChange = 0; d.waitHead = 0
    d.next = this.pickNext(d, other)
  }

  /** Both lanes blocked: creep round on whatever tarmac is free, across the centre line if nobody is coming. */
  private tryDetour(d: Driver) {
    const lane = d.seg.kind === 'lane' ? (d.seg as Lane) : null
    const base = lane ? LANE_OFFSET[lane.idx] : 0
    for (const lateral of lane ? [LANE_OFFSET[0], LANE_OFFSET[1], 3.5, -1.75, -5.25] : [2.6, -2.6, 4.2, -4.2]) {
      const off = lateral - base
      if (Math.abs(off - d.off) < 0.8) continue
      const oncoming = lane !== null && lateral < 0
      if (this.corridor(d, off, oncoming ? 58 : 24, true) < Infinity) continue
      d.offGoal = off; d.detourT = oncoming ? 8 : 6; d.blocked = 0
      return
    }
    d.blocked = 3
  }

  /** 0 none, 1 brake, 2 head-on: brake and swerve right, 3 rammed from behind soon: move over. */
  private threat(d: Driver, p: VehicleState): 0 | 1 | 2 | 3 {
    const dx = p.position.x - d.car.position.x, dz = p.position.z - d.car.position.z
    const r2 = dx * dx + dz * dz
    if (r2 > 70 * 70 || p.speed * p.speed < 36) return 0
    d.seg.path.at(d.s, smp)
    const fx = smp.tx, fz = smp.tz
    const vx = p.velocity.x, vz = p.velocity.z
    const along = vx * fx + vz * fz, sp = Math.hypot(vx, vz), align = along / sp
    const ahead = dx * fx + dz * fz, side = -dx * fz + dz * fx
    if (align > 0.8 && ahead < 0) return along - d.v > 7 && -ahead / (along - d.v) < 2.6 && Math.abs(side) < 2.4 ? 3 : 0
    for (let t = 0.3; t < 2.3; t += 0.4) {
      const mx = d.v * t * fx, mz = d.v * t * fz
      const ex = dx + vx * t - mx, ez = dz + vz * t - mz
      if (ex * ex + ez * ez < 3.1 * 3.1) return align < -0.7 ? 2 : ahead > -2 ? 1 : 0
    }
    return 0
  }

  /* ───────── after a crash ───────── */
  onCollision(e: CollisionEvent) {
    for (const id of [e.vehicleId, e.otherId]) {
      const d = id ? this.byId(id) : undefined
      if (!d || e.other === 'ground' || e.other === 'prop') continue
      if (e.closing > 2.2 || e.energy > 4000) {
        if (d.mode === 'drive') { d.mode = 'stunned'; d.modeT = 0 }
        d.shock = clamp(e.closing / 14, 0.15, 1)
        d.vCmd = 0
        d.hornCd = Math.min(d.hornCd, 0.8)
      } else this.honk(d)
    }
  }

  private recover(d: Driver, dt: number) {
    d.modeT += dt
    d.vCmd = damp(d.vCmd, 0, 6, dt)
    const p = d.car.position, fx = this.forward(d.car)
    this.phys.setTarget(d.id, 0, p.x + fx.x * 6, p.z + fx.z * 6)
    if (d.indicator !== 2) { d.indicator = 2; this.phys.setControls(d.id, { indicator: 2 }) }
    if (d.modeT > 1.2 && d.modeT < 4) this.honk(d)
    if (d.mode === 'wreck') return
    const dmg = d.car.damage
    const wrecked = d.car.upsideDown || dmg.onFire || dmg.engine < 0.35 || dmg.wheelOff.some(Boolean)
    if (wrecked && d.modeT > 2) { d.mode = 'wreck'; return }
    if (d.modeT < 4 + d.shock * 14 || Math.abs(d.v) > 0.5) return
    // Shaken but drivable: rejoin the nearest lane pointing roughly our way.
    let best: Lane | null = null, bd = 6, bs = 0, bl = 0
    for (const l of LANES) {
      const s = l.path.project(p.x, p.z), lat = projectedLat()
      if (s < 2 || s > l.len - 8 || Math.abs(lat) > bd) continue
      l.path.at(s, smp)
      if (smp.tx * fx.x + smp.tz * fx.z < 0.45) continue
      best = l; bd = Math.abs(lat); bs = s; bl = lat
    }
    if (!best && d.seg.kind === 'turn' && Math.abs(d.off) < 3) { d.mode = 'drive'; return }
    if (!best) { d.mode = 'wreck'; return }
    d.mode = 'drive'; d.seg = best; d.s = bs; d.off = bl; d.offGoal = 0; d.ghost = null; d.committed = false; d.boxCleared = false; d.lastFrontPastLine = false
    d.next = this.pickNext(d, best); d.vCmd = 0; d.blocked = 0; d.still = 0
  }
  private readonly fwd = { x: 0, z: 1 }
  private forward(v: VehicleState) { const q = v.quaternion; this.fwd.x = 2 * (q.x * q.z + q.w * q.y); this.fwd.z = 1 - 2 * (q.x * q.x + q.y * q.y); return this.fwd }
}
const scratch = {} as Obstacle
