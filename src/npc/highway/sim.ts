/**
 * Civilian traffic on the ring road. Decides speed and steering point for every 'simple' vehicle; physics moves the bodies.
 * Headless: talks to the simulation only through PhysicsApi, so tests drive it with a small fake.
 *
 * Everything is measured the way a carriageway runs: `q` is metres ahead of the player's car along its traffic, `p` metres to the
 * right of the median. So both carriageways share all of the code. Each frame the cars are entered in order into one row per lane;
 * whoever wants to know what is in front or behind looks along a row of a dozen.
 *
 * Only the stretch around the player is populated. Each lane is a stream with a random spacing that is fed at the end where
 * cars come in: ahead of a player who is faster than the lane, behind one who is slower.
 */
import { TRAFFIC_CARS } from '@/cars/specs'
import type { CollisionEvent } from '@/core/events'
import { clamp, damp, mulberry32 } from '@/core/rng'
import type { TrafficCarId, VehicleState } from '@/core/types'
import type { PhysicsApi } from '@/physics/api'
import { LANES, deltaH, highwayAt, highwayHere, highwayPoint, highwayPos, highwayYaw, onHighway } from '@/world/highway/layout'

export type DriverMode = 'drive' | 'stunned' | 'wreck'
/** Anything that takes up road: a car of ours or the player's. */
interface Body {
  q: number; p: number
  /** speed along its carriageway */
  v: number
  /** distances from the origin to the bumpers as it lies on the road, and the strip it covers */
  front: number; rear: number; lo: number; hi: number
  driver: HighwayDriver | null
}
export interface HighwayDriver extends Body {
  id: string; carId: TrafficCarId; paint: string; car: VehicleState
  /** 1 drives with the player, -1 is oncoming */
  dir: 1 | -1
  halfW: number; nose: number; tail: number
  /** lane it is in or moving into, and the one it is leaving, -1 when none; 0 is the fast lane, 3 the hard shoulder */
  lane: number; from: number
  /** lane it is indicating for, -1 when none */
  goal: number
  /** where it steers between the lanes, and how fast that moves */
  aim: number; drift: number
  /** personality: top speed, acceleration, following time, seconds of indicating, seconds before it lets somebody past, and seconds of clear road worth moving right for */
  pace: number; pull: number; headway: number; signal: number; patience: number; ease: number
  /** speed factor that breaks up cars driving side by side */
  urge: number
  indicator: -1 | 0 | 1 | 2
  /** seconds: indicating, until the next change of lane, until the next look around, held up at a standstill, with the player on its bumper */
  signalT: number; rest: number; think: number; blocked: number; pressed: number
  /** the change of lane is round an obstacle: less indicating, smaller gaps */
  hurry: boolean
  hornCd: number; hornHold: number
  mode: DriverMode; modeT: number; shock: number
  /** seconds a stopped car has been out of sight */
  unseen: number
  /** scraped or worse: not to be recycled as if it were new */
  used: boolean
}
export interface HighwayHooks {
  horn: (d: HighwayDriver) => void
  /** a car that was far behind now drives somewhere else, under the same name and in the same paint */
  recycled?: (d: HighwayDriver) => void
  /** is a car at (s, lat) out of the player's sight, over a crest or round a bend? */
  hidden: (s: number, lat: number) => boolean
}

/** Lane centres, and beyond them the hard shoulder, which only somebody who is stuck uses. */
const POS = [...LANES, 13.95], SHOULDER = 3, KMH = 1 / 3.6
/** What people like to drive in each lane, m/s. */
const PACE = [[120, 140], [100, 115], [80, 95]].map(([a, b]) => [a * KMH, b * KMH] as const)
const MEAN = PACE.map(([a, b]) => (a + b) / 2)
/** Share of a carriageway's cars in each lane. */
const SHARE = [0.28, 0.36, 0.36]
const MIX: [TrafficCarId, number][][] = [
  [['sedan', 0.56], ['suv', 0.32], ['taxi', 0.12]],
  [['sedan', 0.45], ['suv', 0.25], ['taxi', 0.12], ['van', 0.18]],
  [['sedan', 0.34], ['suv', 0.17], ['taxi', 0.12], ['van', 0.25], ['bus', 0.12]],
]
/** The populated stretch, metres ahead of and behind the player: [own carriageway, oncoming]. */
export const AHEAD = 650, BEHIND = [180, 120] as const
/** Nothing ever appears nearer than this. */
export const FAR = 425
/** A place still in sight is left empty until it has come this near, in the hope of a crest or a bend. */
const LAST_CALL = 540
/** Shortest spacing at which cars are put on the road. */
const CLOSEST = 40
/** Road kept clear for the player at the start of a run, bumper to bumper. */
const CLEAR_AHEAD = 60, CLEAR_BEHIND = 30
/** Cars on each carriageway at full density. */
export const FULL = [26, 12] as const
/** Physics accelerates a simple vehicle at SPEED_GAIN × (target − speed), so this turns an acceleration into a target. */
const SPEED_GAIN = 1.6
const B_COMF = 2, B_MAX = 7.5
/** Distance kept at a standstill: in moving traffic, in a queue, and to something that blocks the lane. Enough to steer round it. */
const S0 = 2.5, S0_QUEUE = 5, S0_OBSTACLE = 12
/** Speed at which people creep past an accident, and how far before it they slow down. */
const CREEP = 16, CREEP_FROM = 120
/** Below this speed a car pulls out of a queue at full lock instead of drifting across. */
const CRAWL = 3
/** Half the strip the widest vehicle needs. */
const WIDEST = 1.6

/** The cars in one lane, nearest to the start of the road first. */
class Row {
  readonly at: Body[] = []
  n = 0
  add(b: Body) { let i = this.n++; while (i > 0 && this.at[i - 1].q > b.q) { this.at[i] = this.at[i - 1]; i-- } this.at[i] = b }
}
const smp = highwayPoint(), here = highwayHere(), xz = { x: 0, z: 0 }
const sideOf = (dir: 1 | -1) => (dir > 0 ? 0 : 1)
/** Writes how a car lies on the road into its body. */
function lay(b: Body, car: VehicleState, dir: number, nose: number, tail: number, halfW: number) {
  const q = car.quaternion, fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y), c = (fx * smp.tx + fz * smp.tz) * dir, s = Math.abs(fx * smp.tz - fz * smp.tx), w = halfW * s
  b.front = Math.max(c * nose, -c * tail) + w; b.rear = Math.max(c * tail, -c * nose) + w
  const across = Math.abs(c) * halfW + s * Math.max(nose, tail)
  b.lo = b.p - across; b.hi = b.p + across
}

export class HighwaySim {
  readonly drivers: HighwayDriver[] = []
  /** cars in order along each carriageway */
  private readonly order: [HighwayDriver[], HighwayDriver[]] = [[], []]
  private readonly rows = [0, 1].map(() => POS.map(() => new Row()))
  /** where something stands in the way, per carriageway */
  private readonly stops = [new Float64Array(64), new Float64Array(64)]
  private readonly stopCount = [0, 0]
  /**
   * Per stream, three lanes with the player and three against: spacing to its next car as a factor of the mean, and where its
   * outermost cars are, or would be by now if they are gone.
   */
  private readonly spacing = new Float64Array(6)
  private readonly last = new Float64Array(6)
  private readonly first = new Float64Array(6)
  private readonly me: Body = { q: 0, p: 0, v: 0, front: 2, rear: 2, lo: 0, hi: 0, driver: null }
  /** the strip the player's body really covers; `me` also has the one it is about to */
  private myLo = 0
  private myHi = 0
  private mySide = 0
  /** the player's place and speed along the ring, and that speed smoothed: which end of a lane is fed must not flicker */
  private s = 0
  private speed = 0
  private flow = 0
  private readonly want = [0, 0]
  private readonly rng: () => number
  private serial = 0
  private turn = 0
  private filled = false

  constructor(private readonly phys: PhysicsApi, private readonly hooks: HighwayHooks, seed = 11) { this.rng = mulberry32(seed); for (let i = 0; i < 6; i++) this.spacing[i] = this.space() }

  clear() { for (const d of this.drivers) this.phys.despawnVehicle(d.id); this.forget() }
  /** Forget everything without touching physics (it was reset under us). */
  forget() { this.drivers.length = this.order[0].length = this.order[1].length = 0; this.filled = false }
  byId(id: string) { for (const d of this.drivers) if (d.id === id) return d; return undefined }

  /** @param density 1 is a full road: 26 cars with the player and 12 against */
  update(dt: number, player: VehicleState, density: number, wetness = 0) {
    if (dt <= 0) return
    onHighway(player.position.x, player.position.z, here)
    const s = here.s, lat = here.lat
    // moved a long way in one frame: that is another place, with other people
    if (this.filled && Math.abs(deltaH(this.s, s)) > 120) this.clear()
    highwayAt(s, smp)
    this.s = s; this.speed = player.velocity.x * smp.tx + player.velocity.z * smp.tz
    this.want[0] = density * FULL[0]; this.want[1] = density * FULL[1]
    this.locatePlayer(player, lat)
    if (!this.filled) { this.flow = this.speed; this.fill() }
    this.flow = damp(this.flow, this.speed, 1.5, dt)
    this.locate(dt)
    this.enter()
    const grip = 1 - 0.35 * wetness
    for (const d of this.drivers) if (d.mode === 'drive') this.drive(d, dt, grip); else this.recover(d, dt)
    this.stream(dt)
  }

  /** The player was put back on the road: nobody may be standing there, or be about to arrive. */
  makeRoom(player: VehicleState) {
    onHighway(player.position.x, player.position.z, here)
    const { s, lat } = here
    for (let i = this.drivers.length - 1; i >= 0; i--) {
      const d = this.drivers[i], p = d.car.position
      onHighway(p.x, p.z, here)
      const x = deltaH(s, here.s)
      // also whoever is only just on the way into this lane
      if (x < 20 && x > -90 && (Math.abs(here.lat - lat) < 3 || Math.abs(d.dir * POS[d.lane] - lat) < 3)) this.remove(i)
    }
  }

  /* ───────── where is everybody ───────── */
  private locatePlayer(player: VehicleState, lat: number) {
    const b = this.me, dir = lat < 0 ? -1 : 1, { dims } = player.spec, nose = dims.wheelbase / 2 + dims.frontOverhang
    b.p = lat * dir; b.v = this.speed * dir
    lay(b, player, dir, nose, dims.length - nose, dims.width / 2)
    this.mySide = sideOf(dir); this.myLo = b.lo; this.myHi = b.hi
    // drivers look at where the car is going, not only at where it is
    const ahead = clamp((player.velocity.z * smp.tx - player.velocity.x * smp.tz) * dir * 0.6, -1.8, 1.8)
    if (ahead < 0) b.lo += ahead; else b.hi += ahead
  }
  private locate(dt: number) {
    for (const d of this.drivers) {
      const p = d.car.position, u = d.car.velocity
      onHighway(p.x, p.z, here)
      d.q = d.dir * deltaH(this.s, here.s); d.p = d.dir * here.lat
      // whoever keeps to a lane lies straight in it, so only the others are measured
      if (d.mode === 'drive' && d.from < 0 && d.car.speed > 5) { d.v = d.car.speed; d.front = d.nose; d.rear = d.tail; d.lo = d.p - d.halfW; d.hi = d.p + d.halfW } else {
        highwayAt(here.s, smp)
        d.v = (u.x * smp.tx + u.z * smp.tz) * d.dir
        lay(d, d.car, d.dir, d.nose, d.tail, d.halfW)
      }
      d.hornCd -= dt
      if (d.hornHold > 0 && (d.hornHold -= dt) <= 0) this.phys.setControls(d.id, { horn: false })
    }
    for (const a of this.order) for (let i = 1; i < a.length; i++) { const x = a[i]; let j = i - 1; while (j >= 0 && a[j].q > x.q) { a[j + 1] = a[j]; j-- } a[j + 1] = x }
  }
  /** Fills the rows and notes where something stands. */
  private enter() {
    this.stopCount[0] = this.stopCount[1] = 0
    for (let side = 0; side < 2; side++) {
      const rows = this.rows[side]
      for (const r of rows) r.n = 0
      for (const d of this.order[side]) {
        const driving = d.mode === 'drive'
        for (let k = 0; k < POS.length; k++) if ((driving && d.lane === k) || (d.hi > POS[k] - WIDEST && d.lo < POS[k] + WIDEST)) rows[k].add(d)
        if (!driving && d.v < 5) this.stop(side, d.q)
      }
      if (side !== this.mySide) continue
      for (let k = 0; k < POS.length; k++) if (this.me.hi > POS[k] - WIDEST && this.me.lo < POS[k] + WIDEST) rows[k].add(this.me)
      if (Math.abs(this.me.v) < 5 && this.me.p < 13) this.stop(side, 0)
    }
  }
  private stop(side: number, q: number) { if (this.stopCount[side] < this.stops[side].length) this.stops[side][this.stopCount[side]++] = q }

  /** Whether a body listed in lane k is really in the way there: that lane is the driver's own, or what sticks into it leaves no room. */
  private inWay(b: Body, d: HighwayDriver, k: number) { return (b.driver?.mode === 'drive' && b.driver.lane === k) || (b.hi > POS[k] - d.halfW - 0.3 && b.lo < POS[k] + d.halfW + 0.3) }
  private ahead(d: HighwayDriver, k: number): Body | null {
    const r = this.rows[sideOf(d.dir)][k]
    for (let i = 0; i < r.n; i++) { const b = r.at[i]; if (b !== d && b.q >= d.q && this.inWay(b, d, k)) return b }
    return null
  }
  private behind(d: HighwayDriver, k: number): Body | null {
    const r = this.rows[sideOf(d.dir)][k]
    for (let i = r.n - 1; i >= 0; i--) { const b = r.at[i]; if (b !== d && b.q < d.q && this.inWay(b, d, k)) return b }
    return null
  }

  /* ───────── driving ───────── */
  /** Intelligent Driver Model: the acceleration that keeps a sensible distance to what is in front. */
  private follow(d: HighwayDriver, b: Body): number {
    const gap = b.q - b.rear - d.q - d.front, s0 = Math.abs(b.v) > 1.5 ? S0 : b.driver?.mode === 'drive' ? S0_QUEUE : S0_OBSTACLE
    const want = s0 + Math.max(0, d.v * d.headway + (d.v * (d.v - b.v)) / (2 * Math.sqrt(d.pull * B_COMF)))
    return d.pull * (1 - (want / Math.max(gap, 0.1)) ** 2)
  }
  private free(d: HighwayDriver, pace: number) { return Math.max(-2, d.pull * (1 - (d.v / pace) ** 4)) }
  /** What this driver could do in lane k. */
  private prospect(d: HighwayDriver, k: number) { const b = this.ahead(d, k), a = this.free(d, d.pace); return b ? Math.min(a, this.follow(d, b)) : a }

  private drive(d: HighwayDriver, dt: number, grip: number) {
    // shoved out of its lane: take the nearest one from here
    if (Math.abs(d.p - d.aim) > (d.from >= 0 ? 4 : 2.4)) {
      this.settle(d)
      this.honk(d)
    }
    const side = sideOf(d.dir), mine = side === this.mySide, me = this.me

    // 1. the speed this driver wants here
    let pace = d.pace * d.urge * (0.75 + 0.25 * grip) * (d.pressed > 0.5 ? 1.05 : 1)
    for (let i = 0; i < this.stopCount[side]; i++) { const x = this.stops[side][i] - d.q; if (x > -10 && x < CREEP_FROM) { pace = Math.min(pace, CREEP); break } }
    if (d.lane === SHOULDER) pace = Math.min(pace, 9)
    let acc = this.free(d, pace)

    // 2. whoever is in front
    const lead = this.ahead(d, d.lane)
    if (lead) {
      const a = this.follow(d, lead)
      acc = Math.min(acc, a)
      if (lead === me && (a < -3.5 || (d.blocked > 3.5 && d.v < 1))) this.honk(d)
    }
    if (d.from >= 0) {
      // the one in the lane being left matters only if it would be reached before there is room beside it
      const old = this.ahead(d, d.from)
      if (old && old !== lead) {
        const gap = old.q - old.rear - d.q - d.front, over = this.over(d, old, d.lane < d.from)
        // one that is already beside it goes on: standing still would not make the road any wider
        if (over > 0 && gap > 0) {
          if (d.v < CRAWL) acc = Math.min(acc, gap > 0.5 || over < 0.2 ? this.free(d, 2.2) : -3)
          else if (!this.clears(d, old, d.lane < d.from)) acc = Math.min(acc, this.follow(d, old))
        }
      }
    }
    // somebody is stuck next door and wants in: let one of them go first
    for (let k = d.lane - 1; k <= d.lane + 1; k += 2) {
      const b = k >= 0 && k < POS.length ? this.ahead(d, k) : null
      if (b?.driver && b.driver.goal === d.lane && b.driver.hurry && b.q - b.rear - d.q - d.front > 6) acc = Math.min(acc, Math.max(-2.2, this.follow(d, b)))
    }
    d.blocked = lead && d.v < 3 && Math.abs(lead.v) < 3 ? d.blocked + dt : Math.max(0, d.blocked - dt * 0.5)

    // 3. the player: on the bumper, or closer beside than anybody likes
    if (mine) {
      const gap = d.q - d.rear - me.front, closing = me.v - d.v, inLane = me.hi > POS[d.lane] - 1 && me.lo < POS[d.lane] + 1
      const pushing = inLane && gap > 0 && me.v > 15 && closing > -2 && (gap < d.v * 0.9 || gap < Math.min(closing * 7, 220))
      d.pressed = pushing ? Math.min(d.pressed + dt, 9) : Math.max(0, d.pressed - dt)
      if (Math.abs(d.q) < d.front + me.front && Math.max(this.myLo - d.hi, d.lo - this.myHi) < 0.35 && Math.abs(closing) > 3) this.honk(d)
    }

    // 4. lane choice
    this.change(d, dt)

    // 5. actuation
    if (d.v < CRAWL && d.from >= 0) { d.aim = POS[d.lane]; d.drift = 0 } else {
      const reach = Math.min(d.v * 0.25, d.hurry ? 1.6 : 1.25)
      d.drift += clamp(clamp((POS[d.lane] - d.aim) * 0.9, -reach, reach) - d.drift, -1.8 * dt, 1.8 * dt)
      // the car trails the line it is steered along; never let that run away from it
      if (Math.abs(d.aim + d.drift * dt - d.p) < 1.8 || (d.aim - d.p) * d.drift < 0) d.aim += d.drift * dt
    }
    acc = clamp(acc, -B_MAX * (0.4 + 0.6 * grip), 3)
    this.steer(d, acc < 0 && d.v < 0.25 ? 0 : Math.max(0, d.v + acc / SPEED_GAIN), d.aim)
    const to = d.goal >= 0 ? d.goal - d.lane : d.from >= 0 ? d.lane - d.from : 0
    // the indicator uses the steering sign, +1 = left
    this.indicate(d, to < 0 ? 1 : to > 0 ? -1 : 0)
  }

  private steer(d: HighwayDriver, speed: number, p: number) {
    highwayPos(this.s + d.dir * (d.q + clamp(3.6 + d.v, 4, 44)), d.dir * p, xz)
    this.phys.setTarget(d.id, speed, xz.x, xz.z)
  }
  private indicate(d: HighwayDriver, i: -1 | 0 | 1 | 2) { if (i !== d.indicator) { d.indicator = i; this.phys.setControls(d.id, { indicator: i }) } }
  private honk(d: HighwayDriver) {
    if (d.hornCd > 0) return
    d.hornCd = 2.5 + this.rng() * 4; d.hornHold = 0.5 + this.rng() * 0.5
    this.phys.setControls(d.id, { horn: true })
    this.hooks.horn(d)
  }

  /* ───────── changing lanes ───────── */
  /** How far this car still has to move over to have room beside `b`, which is in the lane it leaves. */
  private over(d: HighwayDriver, b: Body, left: boolean) { return left ? d.hi + 0.25 - b.lo : b.hi + 0.25 - d.lo }
  /** Will it have done so before it gets there? At a crawl that takes 1.6 m forward for every metre sideways. */
  private clears(d: HighwayDriver, b: Body, left: boolean): boolean {
    const over = this.over(d, b, left)
    return over <= 0 || b.q - b.rear - d.q - d.front - (d.v < CRAWL ? over * 1.6 : (Math.max(0, d.v - b.v) * over) / Math.min(d.v * 0.22, 1.2)) > 0.6
  }
  private change(d: HighwayDriver, dt: number) {
    if (d.from >= 0) {
      if (Math.abs(POS[d.lane] - d.aim) < 0.3 && Math.abs(POS[d.lane] - d.p) < 0.6) { d.from = -1; d.rest = d.hurry ? 1 : 4 + this.rng() * 5; d.hurry = false; return }
      // barely moving over yet, and the player comes flying up that lane: back
      const closing = this.me.v - d.v
      if (Math.abs(d.aim - POS[d.from]) < 1.1 && closing > 4 && this.behind(d, d.lane) === this.me && d.q - d.rear - this.me.front < closing * 2.2) { d.lane = d.from; d.from = -1; d.rest = 3; this.honk(d) }
      return
    }
    if (d.goal >= 0) {
      d.signalT += dt
      // entered in the new row at once, so nobody else goes for the same gap in this frame
      if (d.signalT > (d.hurry ? 0.5 : d.pressed > 0 ? 0.7 : d.signal) && this.room(d, d.goal)) { d.from = d.lane; d.lane = d.goal; d.goal = -1; this.rows[sideOf(d.dir)][d.lane].add(d) }
      else if (d.signalT > 6) { d.goal = -1; d.rest = 1 + this.rng() * 3 }
      return
    }
    d.rest -= dt; d.think -= dt
    if (d.think > 0) return
    d.think = 0.2 + this.rng() * 0.1
    // side by side at the same speed they would close the road: the left one gets on with it, the right one eases off
    d.urge = damp(d.urge, 1 + (this.beside(d, d.lane + 1) ? 0.13 : 0) - (this.beside(d, d.lane - 1) ? 0.1 : 0), 2, 0.25)
    const lead = this.ahead(d, d.lane), stuck = lead !== null && lead.v < 6 && this.follow(d, lead) < 0.3
    if (d.rest > 0 && !stuck && d.pressed < d.patience) return
    const goal = this.choose(d, stuck)
    if (goal >= 0) { d.goal = goal; d.signalT = 0; d.hurry = stuck }
  }
  private beside(d: HighwayDriver, k: number): boolean {
    if (k < 0 || k >= LANES.length) return false
    const r = this.rows[sideOf(d.dir)][k]
    for (let i = 0; i < r.n; i++) { const b = r.at[i]; if (b !== d && b.driver && Math.abs(b.q - d.q) < 12 && Math.abs(b.v - d.v) < 3) return true }
    return false
  }

  private choose(d: HighwayDriver, stuck: boolean): number {
    const { lane } = d, big = d.carId === 'van' || d.carId === 'bus', now = this.prospect(d, lane)
    if (lane === SHOULDER) return this.prospect(d, 2) > d.pull * 0.4 ? 2 : -1
    const right = lane + 1 < LANES.length ? lane + 1 : -1, left = lane > (big && !stuck ? 1 : 0) ? lane - 1 : -1
    // let the one who is pushing past, unless it is too late to be of use
    const gap = d.q - d.rear - this.me.front, late = gap < (this.me.v - d.v) * 1.4
    if (right >= 0 && d.pressed > d.patience + lane * 2 && !late && this.prospect(d, right) > -2.5) return right
    const viaLeft = left >= 0 ? this.prospect(d, left) - now : -9, viaRight = right >= 0 ? this.prospect(d, right) - now : -9
    if (stuck) {
      // the tail of a bus that turns out of a queue would sweep the next lane
      if (d.carId === 'bus' && d.v < CRAWL) return -1
      if (Math.max(viaLeft, viaRight) > 0.2) return viaLeft > viaRight + 0.1 ? left : right
      // every lane is closed: creep past on the hard shoulder
      return right < 0 && d.blocked > 3 && this.prospect(d, SHOULDER) > now + 0.2 ? SHOULDER : -1
    }
    if (viaLeft > 0.3) return left
    // keep right, if it is worth it: nobody pulls in behind something that has to be overtaken again at once
    if (right < 0 || viaRight <= -0.1) return -1
    const b = this.ahead(d, right)
    return !b || b.v >= d.pace - 0.5 || b.q - b.rear - d.q - d.front - d.v * d.headway > d.ease * (d.pace - b.v) ? right : -1
  }

  /** A gap in lane k for this car, with regard to how fast the others come up behind. */
  private room(d: HighwayDriver, k: number): boolean {
    const a = this.ahead(d, k), b = this.behind(d, k), old = this.ahead(d, d.lane)
    // squeezing out at a crawl only works from a car that stands straight
    if ((d.v < CRAWL && d.hi - d.lo > d.halfW * 2 + 0.5) || (old && !this.clears(d, old, k < d.lane))) return false
    if (a && (a.q - a.rear - d.q - d.front < 4 + d.v * 0.35 || this.follow(d, a) < (d.hurry || d.pressed > 0 ? -3 : -1.5))) return false
    if (!b) return true
    const gap = d.q - d.rear - b.q - b.front, closing = Math.max(0, b.v - d.v)
    // the player is far quicker than anybody else, and is given six seconds
    if (b === this.me) return gap > 6 + b.v * 0.2 + closing * 6
    return gap > 4 + Math.max(0, b.v) * 0.35 + closing * 0.8 + (closing * closing) / (d.hurry ? 7 + Math.min(4, d.blocked * 0.3) : 4)
  }

  /* ───────── after a crash ───────── */
  onCollision(e: CollisionEvent) {
    if (e.other === 'ground' || e.other === 'prop' || !this.drivers.length) return
    for (let i = 0; i < 2; i++) {
      const id = i ? e.otherId : e.vehicleId, d = id ? this.byId(id) : undefined
      if (!d) continue
      d.used = true
      if (e.closing < 3.5) { if (d.mode === 'drive') this.honk(d); continue }
      if (d.mode === 'drive') { d.mode = 'stunned'; d.modeT = 0; d.unseen = 0; d.from = d.goal = -1 }
      d.shock = Math.max(d.shock, clamp(e.closing / 14, 0.15, 1))
      d.hornCd = Math.min(d.hornCd, 0.8)
    }
  }
  /** Brake to a stop with the hazards on; whoever can still drive joins in again after a while. */
  private recover(d: HighwayDriver, dt: number) {
    d.modeT += dt
    const q = d.car.quaternion, fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y)
    highwayAt(this.s + d.dir * d.q, smp)
    const straight = (fx * smp.tx + fz * smp.tz) * d.dir > 0.9, p = d.car.position
    if (straight) this.steer(d, Math.max(0, d.v - 4.5 / SPEED_GAIN - 0.2), d.p); else this.phys.setTarget(d.id, 0, p.x + fx * 6, p.z + fz * 6)
    this.indicate(d, 2)
    if ((d.think -= dt) <= 0) { d.think = 1; d.unseen = Math.abs(d.q) > 60 && this.hooks.hidden(this.s + d.dir * d.q, d.dir * d.p) ? d.unseen + 1 : 0 }
    if (d.modeT > 1.2 && d.modeT < 4) this.honk(d)
    if (d.mode === 'wreck') return
    const dmg = d.car.damage
    if (d.modeT > 2 && (d.car.upsideDown || dmg.onFire || dmg.engine < 0.35 || dmg.wheelOff.includes(true))) { d.mode = 'wreck'; return }
    if (d.modeT < 4 + d.shock * 14 || Math.abs(d.v) > 0.5) return
    if (!straight || d.p < POS[0] - 1.8 || d.p > POS[SHOULDER] + 1) { d.mode = 'wreck'; return }
    d.mode = 'drive'; d.shock = d.blocked = d.pressed = 0
    this.settle(d)
  }
  /** Carry on in the nearest lane, from wherever the car is. */
  private settle(d: HighwayDriver) {
    d.aim = clamp(d.p, POS[0] - 0.8, POS[SHOULDER]); d.drift = 0; d.from = d.goal = -1; d.rest = 2; d.hurry = false; d.lane = 0
    for (let k = 1; k < POS.length; k++) if (Math.abs(POS[k] - d.p) < Math.abs(POS[d.lane] - d.p)) d.lane = k
  }

  /* ───────── population ───────── */
  private space() { return 0.5 + this.rng() }
  /** Distance to the next car of a stream. */
  private step(side: number, k: number) { return Math.max(CLOSEST, ((LAST_CALL + BEHIND[side]) / (this.want[side] * SHARE[k])) * this.spacing[side * 3 + k]) }
  /** Speed of the cars of a stream along +s, seen from the player. */
  private drift(side: number, k: number) { return (side ? -MEAN[k] : MEAN[k]) - this.flow }

  /** Top speed for a new car, and on the player's side one that keeps it coming towards the player from the end it starts at. */
  private paceFor(side: number, k: number, id: TrafficCarId, x: number) {
    const [a, b] = PACE[k], v = (a + (b - a) * this.rng()) * (id === 'bus' ? 0.95 : 1)
    if (side || (x > 0 && this.drift(0, k) > 0)) return v
    return x > 0 ? Math.min(v, Math.max(a, this.flow - 1)) : x < -BEHIND[0] ? Math.max(v, Math.min(b, this.flow + 1)) : v
  }

  /** Everybody at once, at the start of a run: behind the curtain, so sight does not matter, but the player's car is left alone. */
  private fill() {
    this.filled = true
    for (let side = 0; side < 2; side++) for (let k = 0; k < LANES.length; k++) {
      if (this.want[side] < 0.5) continue
      const i = side * 3 + k, from = this.drift(side, k) > 0 ? -FAR : -BEHIND[side]
      let x = from + (this.rng() - 1) * this.step(side, k)
      this.first[i] = from
      for (;;) {
        this.spacing[i] = this.space(); this.last[i] = x; x += this.step(side, k)
        if (x > AHEAD) break
        const id = this.pick(k), { length } = TRAFFIC_CARS[id].dims
        if (x > -CLEAR_BEHIND - length - 3 && x < CLEAR_AHEAD + length + 3) continue
        if (!this.crowded(side) && this.vacant(side, k, x)) this.add(side ? -1 : 1, k, x, id, this.paceFor(side, k, id, x))
      }
    }
  }
  /** A slow player collects cars from both ends of a lane; this is where that stops. */
  private crowded(side: number) { return this.order[side].length >= Math.ceil(this.want[side] * 1.3) }
  private pick(k: number): TrafficCarId { let r = this.rng(), id: TrafficCarId = 'sedan'; for (const [c, w] of MIX[k]) { id = c; if ((r -= w) <= 0) break } return id }

  /** Room for a new car x metres up the ring from the player, and not the third in a line across the road. */
  private vacant(side: number, k: number, x: number): boolean {
    let abreast = 0
    for (const d of this.order[side]) {
      const away = Math.abs(d.dir * d.q - x)
      if (away < 25) abreast++
      if (away < CLOSEST - 4 && (d.lane === k || d.from === k || d.goal === k || d.mode !== 'drive')) return false
    }
    return abreast < 2
  }

  /** One lane a frame: at most one car leaves and one arrives, and the one that arrives is the one that left whenever it will do. */
  private stream(dt: number) {
    for (let i = 0; i < 6; i++) {
      const move = this.drift(i < 3 ? 0 : 1, i % 3) * dt
      this.last[i] = Math.min(AHEAD, this.last[i] + move); this.first[i] = Math.max(-FAR - 140, this.first[i] + move)
    }
    const i = (this.turn = (this.turn + 1) % 6), side = i < 3 ? 0 : 1, k = i % 3, crowded = this.crowded(side), only = crowded ? side : -1
    const lost = this.spare(null, -1, 200)
    if (lost >= 0) { this.remove(lost); return }
    if (this.want[side] < 0.5) return
    const step = this.step(side, k), away = this.drift(side, k)
    let first = Infinity, last = -Infinity
    for (const d of this.order[side]) if (d.lane === k) { const x = d.dir * d.q; first = Math.min(first, x); last = Math.max(last, x) }
    if (last >= first) { this.first[i] = first; this.last[i] = last } else { first = this.first[i]; last = this.last[i] }
    // a lane hardly faster than the player would take minutes to fill from behind, so that one is fed at both ends
    let x = Math.max(FAR, last + step)
    if (away > 4 || x > AHEAD) {
      x = Math.min(-FAR, first - step)
      if (away <= 0 || x < -FAR - 140) return
    } else if (x > LAST_CALL && !this.hooks.hidden(this.s + x, side ? -POS[k] : POS[k])) return
    if (!this.vacant(side, k, x)) return
    // rather a car that is finished here than a new one: its picture and its place in every list are already there
    let id = this.pick(k), spare = this.spare(id, only)
    for (let n = 0; n < 4 && spare < 0; n++) spare = this.spare(id = this.pick(k), only)
    const old = spare >= 0 ? this.drivers[spare] : null
    if (!old && (spare = this.spare(null, only)) < 0 && crowded) return
    if (spare >= 0) this.remove(spare)
    const d = this.add(side ? -1 : 1, k, x, id, this.paceFor(side, k, id, x), old)
    this.spacing[i] = this.space()
    if (old) this.hooks.recycled?.(d)
  }

  /**
   * The car nobody will miss: the farthest one that has left the populated stretch by at least `beyond` metres, or a wreck out of
   * sight. With an id, only one that can be used again as new; with a carriageway, only from there. -1 when there is none.
   */
  private spare(id: TrafficCarId | null, only: number, beyond = 0): number {
    let best = -1, far = 0
    for (let i = 0; i < this.drivers.length; i++) {
      const d = this.drivers[i], x = d.dir * d.q, side = sideOf(d.dir), behind = -BEHIND[side] - beyond, ahead = (this.crowded(side) ? LAST_CALL : AHEAD + 40) + beyond
      if ((id && (d.used || d.carId !== id)) || (only >= 0 && side !== only)) continue
      const gone = d.mode !== 'drive' ? x < behind || d.unseen > 15 : d.dir * d.v < this.flow ? x < behind : x > ahead
      if (gone && Math.abs(x) > far) { far = Math.abs(x); best = i }
    }
    return best
  }

  private remove(i: number) {
    const d = this.drivers[i], a = this.order[sideOf(d.dir)]
    this.phys.despawnVehicle(d.id)
    this.drivers.splice(i, 1); a.splice(a.indexOf(d), 1)
  }

  /** Puts a car on the road x metres up the ring from the player. `as` is one that was just removed and comes back as this one. */
  add(dir: 1 | -1, lane: number, x: number, carId: TrafficCarId, v: number, as: Pick<HighwayDriver, 'id' | 'paint'> | null = null): HighwayDriver {
    const spec = TRAFFIC_CARS[carId], { length, wheelbase, frontOverhang, width } = spec.dims, r = this.rng, s = this.s + x
    const id = as?.id ?? `highway-${this.serial++}`, paint = as?.paint ?? spec.paints[(r() * spec.paints.length) | 0].color
    const heavy = carId === 'bus' ? 0.4 : carId === 'van' ? 0.7 : 1, nose = wheelbase / 2 + frontOverhang
    const car = this.phys.spawnVehicle({ id, carId, kind: 'traffic', fidelity: 'simple', paint, ...highwayPos(s, dir * POS[lane], xz), yaw: highwayYaw(s, dir), speed: v })
    const d: HighwayDriver = {
      id, carId, paint, car, dir, q: dir * x, p: POS[lane], v, front: nose, rear: length - nose, lo: POS[lane] - width / 2, hi: POS[lane] + width / 2, driver: null, halfW: width / 2, nose, tail: length - nose,
      lane, from: -1, goal: -1, aim: POS[lane], drift: 0, pace: v, pull: 1.3 * heavy, headway: 0.95 + r() * 0.6, signal: 0.9 + r() * 0.8, patience: 0.4 + r() * 1.8, ease: 14 + r() * 14,
      urge: 1, indicator: 0, signalT: 0, rest: 2 + r() * 6, think: r() * 0.3, blocked: 0, pressed: 0, hurry: false, hornCd: 0, hornHold: 0, mode: 'drive', modeT: 0, shock: 0, unseen: 0, used: false,
    }
    d.driver = d
    this.drivers.push(d); this.order[sideOf(dir)].push(d)
    return d
  }
}
