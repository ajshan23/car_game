/**
 * A rival driver. It sees what a driver sees (its own car, the road, the other cars) and only ever outputs pedals and a
 * steering angle; the same tyre model that limits the player limits it.
 */
import { clamp, mulberry32, smoothstep } from '@/core/rng'
import type { Env, VehicleControls, VehicleState } from '@/core/types'
import type { Personality } from './drivers'
import { racingLine } from './line'
import { dampGrip, dragAccel, driveForce, gripAccel, profileSet, profileSpeed, type ProfileSet, type WaterWatch } from './profile'
import type { Progress } from './rules'
import { N, STEP, at, ck, cnx, cnz, ctx, ctz, cx, cz, deltaS, headingAt, laneLimits, wrapIndex, type TrackPos } from './track'

const wrap = (a: number) => { a = (a + Math.PI) % (Math.PI * 2); return a < 0 ? a + Math.PI : a - Math.PI }

/** What everybody can see of one car, refreshed once a frame by the session. */
export interface Car {
  v: VehicleState
  pos: TrackPos
  progress: Progress
  /** velocity along the track and towards its left */
  along: number; across: number
  /** heading relative to the track, left-positive */
  yawErr: number
  yaw: number
  front: number; back: number; halfW: number
}
export function makeCar(v: VehicleState, progress: Progress): Car {
  const d = v.spec.dims, front = d.wheelbase / 2 + d.frontOverhang
  return { v, pos: progress.pos, progress, along: 0, across: 0, yawErr: 0, yaw: 0, front, back: d.length - front, halfW: d.width / 2 }
}
export function observe(c: Car) {
  const { v, pos } = c, q = v.quaternion, i = pos.index
  c.yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y))
  c.along = v.velocity.x * ctx[i] + v.velocity.z * ctz[i]
  c.across = v.velocity.x * cnx[i] + v.velocity.z * cnz[i]
  c.yawErr = wrap(c.yaw - headingAt(pos.s))
}

/** Loose things on the road worth steering around. */
export interface Hazard { s: number; lateral: number; radius: number; active: boolean }

/** Peak friction left on a wet road. Deliberately a little pessimistic about standing water: aquaplaning gives no warning. */
export const wetGrip = (wetness: number, puddles: number) => dampGrip(wetness) - 0.1 * clamp(puddles, 0, 1)
/** How much of its healthy grip a damaged car should trust. */
export function damageGrip(v: VehicleState): number {
  const d = v.damage
  let g = 0.9 + 0.1 * clamp(d.aero, 0, 1)
  g *= 0.85 + 0.15 * clamp(d.steering, 0, 1)
  for (let i = 0; i < 4; i++) { if (d.wheelOff[i]) g *= 0.4; else if (d.blown[i]) g *= 0.6; g *= 1 - Math.min(0.12, Math.abs(d.toe[i])) }
  return clamp(g, 0.2, 1)
}

export type DriveOrder = 'hold' | 'race' | 'cooldown'
type Mode = 'drive' | 'reverse' | 'turn'

/** slip angle at which the front tyres give their peak; steering beyond it only heats them */
const ALPHA_PEAK = 0.135
/** extra space beyond touching bodywork */
const SIDE_ROOM = 0.55
const smax = (a: number, b: number, w = 0.5) => 0.5 * (a + b + Math.sqrt((a - b) ** 2 + w * w))
const smin = (a: number, b: number, w = 0.5) => 0.5 * (a + b - Math.sqrt((a - b) ** 2 + w * w))

/** Moves a lower limit towards `want`: tightening from no further away than the present target, releasing quickly. */
const slewLimit = (now: number, want: number, target: number, rate: number, release: number) =>
  want > now ? Math.max(now, Math.min(want, Math.max(now, Math.min(target - 0.1, want)) + rate)) : Math.max(want, now - release)

export class AiDriver {
  readonly out: Partial<VehicleControls> = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0, headlights: false }
  readonly line = racingLine()
  readonly set: ProfileSet
  /** speed the driver is aiming for, m/s */
  target = 0
  mode: Mode = 'drive'
  /** the session puts the car back on the road when this is raised */
  wantsReset = false
  /** share of the available grip the driver is willing to use on top of `pace`; the session trims it by a few percent */
  effort = 1

  private readonly rnd: () => number
  private goDelay = 0
  private time = 0
  private noise = 0
  private slipCut = 1
  private steer = 0
  /** lateral corridor imposed by traffic, slewed so the path never jumps */
  private lo = -20; private hi = 20
  /** side being covered (+1 left), the lane that covers it, and whether this straight's one move has been spent */
  private cover = 0; private coverLane = 0; private covered = false; private unthreatened = 0
  /** 1 on the grid, fading to 0: off the start everybody keeps to their own side before filtering onto the line */
  private lane = 1; private readonly gridLat: number
  private wide = 0; private late = 0; private pressure = 0
  /** the side chosen for each car being passed, so a decision once made is stuck to */
  private readonly plans = new Map<string, { side: number; age: number; seen: number }>()
  private readonly queue: Car[] = []
  private modeAge = 0; private reverseGear = false; private rearBlocked = false; private blocked = 0; private stuck = 0; private bestMetres = -1e9; private sinceProgress = 0
  private readonly minLat: Float64Array; private readonly maxLat: Float64Array

  constructor(readonly me: Car, readonly who: Personality, seed: number, private readonly water: WaterWatch | null = null) {
    this.set = profileSet(this.line, me.v.spec)
    this.rnd = mulberry32(seed)
    const { lo, hi } = laneLimits(me.halfW + 0.45)
    this.minLat = lo; this.maxLat = hi
    this.gridLat = me.pos.lateral
    this.goDelay = who.reaction * (0.85 + 0.3 * this.rnd())
  }

  /** After a respawn: forget the corridor, the pass and the recovery. */
  forget() {
    this.mode = 'drive'; this.wantsReset = false; this.modeAge = this.blocked = this.stuck = this.sinceProgress = 0
    this.lo = -20; this.hi = 20; this.plans.clear(); this.steer = 0; this.slipCut = 1; this.cover = 0
    this.bestMetres = this.me.progress.metres
  }

  /** Lateral position the car wants at point i: the racing line squeezed into the free corridor. */
  private lat(i: number): number {
    const base = this.line.e[i] * (1 - this.lane) + this.gridLat * this.lane + this.wide
    return clamp(smin(smax(base, this.lo), this.hi), this.minLat[i], this.maxLat[i])
  }

  update(dt: number, cars: readonly Car[], hazards: readonly Hazard[], env: Env, order: DriveOrder) {
    if (dt <= 0) return this.out
    this.time += dt
    const o = this.out, v = this.me.v
    o.handbrake = 0; o.clutch = 0; o.gearRequest = null
    o.headlights = env.night > 0.35 || env.rain > 0.3 || env.fog > 0.55
    if (order === 'hold') {
      // blipping the throttle on the grid, each at their own rhythm
      const f = Math.sin(this.time * (3.1 + this.who.aggression * 2) + this.goDelay * 40)
      o.throttle = f > 0.35 ? 0.45 * this.who.aggression + 0.2 : 0.05; o.brake = 0; o.steer = 0
      this.bestMetres = this.me.progress.metres
      return o
    }
    // the light is green, the foot is still on the brake
    if (this.goDelay > 0) { this.goDelay -= dt; o.throttle = 0.5; o.brake = 1; o.steer = 0; return o }

    this.lane = 1 - smoothstep(70, 260, this.me.progress.metres)
    const healthy = wetGrip(env.wetness, env.puddles) * damageGrip(v)
    this.moods(dt, cars)
    // speed in a corner goes with the square root of grip, so pace enters squared
    const grip = healthy * (this.who.pace * this.effort * (1 + this.noise)) ** 2 * (1 + this.late)
    const cap = this.traffic(dt, cars, hazards, grip, order)
    this.recover(dt)
    if (this.mode === 'drive') this.drive(dt, grip, healthy, cap, order)
    return o
  }

  /* ───────── temperament ───────── */
  private moods(dt: number, cars: readonly Car[]) {
    const w = this.who, m = this.me
    // slow wander of confidence, about ±1.5 % for the least consistent
    this.noise += -this.noise * 0.25 * dt + (this.rnd() - 0.5) * 0.06 * (1 - w.consistency) * Math.sqrt(dt)
    this.noise = clamp(this.noise, -0.03, 0.015)
    let chased = false
    for (const c of cars) if (c !== m) { const gap = -deltaS(m.pos.s, c.pos.s); if (gap > 0 && gap < Math.max(6, m.along * 0.7)) chased = true }
    this.pressure = clamp(this.pressure + (chased ? dt / 12 : -dt / 6), 0, 1)
    if (this.late > 0) this.late = Math.max(0, this.late - dt * 0.02)
    this.wide *= Math.exp(-dt * 0.5)
    if (this.rnd() < dt * this.pressure * (1 - w.composure) * 0.12) {
      // an error is a braking point missed by a few metres or a wheel off the line, never a random swerve
      if (this.rnd() < 0.55) this.late = 0.07
      else this.wide = (at(ck, m.pos.s + m.along * 1.5) > 0 ? -1 : 1) * (0.6 + this.rnd() * 0.8)
    }
  }

  /* ───────── the other cars ───────── */
  /**
   * Sets the free corridor and returns the highest speed that avoids whatever is in the way.
   * Cars beside us are hard limits. Ways past the cars ahead are only taken where the hard limits leave room;
   * otherwise we stay behind.
   */
  private traffic(dt: number, cars: readonly Car[], hazards: readonly Hazard[], grip: number, order: DriveOrder): number {
    const m = this.me, v = Math.max(0, m.along), queue = this.queue
    let lo = -20, hi = 20, cap = Infinity
    const here = this.lat(wrapIndex(Math.round((m.pos.s + v * 0.35) / STEP))), now = this.lat(m.pos.index)
    const brake = gripAccel(this.set.perf, v, 0, grip) * 0.7
    let threat: Car | null = null
    queue.length = 0; this.rearBlocked = false

    for (const c of cars) {
      if (c === m) continue
      const ds = deltaS(m.pos.s, c.pos.s)
      if (ds < -40 || ds > 40 + v * 3.2 || Math.abs(c.pos.lateral) > 13) continue
      const ahead = ds - m.front - c.back, behind = -ds - c.front - m.back, reach = this.reach(c)
      const aside = c.pos.lateral - m.pos.lateral, closing = v - c.along
      if (ds < 0 && behind < 2.5 && Math.abs(aside) < reach + 0.3) this.rearBlocked = true
      // somebody about to draw level counts as being there: closing the door on them is a crash, not a defence
      const arriving = clamp(-closing * 0.9, 0, 9)
      if (ahead < 1 && behind < 1.2 + arriving && Math.abs(aside) > reach * 0.72) {
        const left = aside > 0
        let edge = c.pos.lateral + clamp(c.across * 0.35, -1.4, 1.4) + (left ? -1 : 1) * (reach + SIDE_ROOM)
        // until they are level we owe them the door we have not closed yet, not a push off the path we are on
        if (behind > 0) edge = left ? Math.max(edge, m.pos.lateral, here, now) : Math.min(edge, m.pos.lateral, here, now)
        if (left) hi = Math.min(hi, edge); else lo = Math.max(lo, edge)
      } else if (ds > 0) {
        let q = queue.length
        while (q > 0 && deltaS(m.pos.s, queue[q - 1].pos.s) > ds) { queue[q] = queue[q - 1]; q-- }
        queue[q] = c
      } else if (behind < 14 && closing < -0.4 && c.along > 8) threat = c
    }
    const hardLo = lo, hardHi = hi
    // cold tyres and a full pack: more room through the first corners
    const opening = m.progress.metres < 1000 ? 1.7 : 1
    // sides are chosen on the way into a bend or out of it; in the middle of one nobody changes their mind
    const bend = !this.straight(m.pos.index, 6 + v * 0.45, 0.0075)

    for (const c of queue) {
      const reach = this.reach(c), ahead = deltaS(m.pos.s, c.pos.s) - m.front - c.back
      const closing = v - c.along, tta = Math.max(0, ahead) / Math.max(closing, 0.1), j = c.pos.index
      const theirs = clamp(c.pos.lateral + clamp(c.across, -4, 4) * Math.min(tta, 0.9), -10, 10)
      const there = profileSpeed(this.set, j, grip), slow = c.along < Math.min(12, there * 0.5)
      const near = ahead < 7 + v * 0.55 || tta < 3.2
      let plan = this.plans.get(c.v.id)
      const planned = clamp(this.lat(j), lo, Math.max(lo, hi))
      const onPath = Math.abs(planned - theirs) < reach + 0.35 || (near && this.converging(j, theirs, reach, lo, hi, Math.max(c.along, 8) * 1.8)), onNose = Math.abs(m.pos.lateral + (m.across - c.across) * Math.min(tta, 0.6) - c.pos.lateral) < reach + 0.2
      if (!onPath && !onNose && !plan) continue
      if (!near) {
        // sit in the hole in the air until it is time to pull out, but never let it lead us past our own turn-in
        if (v > 35 && ahead < 45 && order === 'race' && Math.abs(theirs - here) < 4 && this.straight(m.pos.index, v * 2.6)) { lo = Math.max(lo, Math.min(theirs - 0.4, hi)); hi = Math.min(hi, Math.max(theirs + 0.4, lo)) }
        continue
      }
      const keen = slow || (order === 'race' && (there - c.along > 1.2 - this.who.aggression * 1.4 || closing > 1))
      if (keen || plan) {
        if (!plan) this.plans.set(c.v.id, (plan = { side: 0, age: 9, seen: 0 }))
        plan.age += dt; plan.seen = this.time
        if ((!bend || slow) && plan.age > (plan.side ? 2.2 : 0.4)) { plan.side = this.choose(c, theirs, reach, hardLo, hardHi, plan.side); plan.age = 0 }
        if (plan.side) {
          const edge = theirs + plan.side * (reach + SIDE_ROOM)
          // the door has closed: they moved over, or somebody else is there, or it would push us off our line mid-corner
          if (bend && ahead > 3 && (edge - here) * plan.side > 0.6) { plan.side = 0; plan.age = 0 }
          else if (plan.side > 0 ? edge > Math.min(hi, this.maxLat[j]) + 0.2 : edge < Math.max(lo, this.minLat[j]) - 0.2) { plan.side = 0; plan.age = 0 }
          else if (plan.side > 0) lo = Math.max(lo, Math.min(edge, hi))
          else hi = Math.min(hi, Math.max(edge, lo))
        }
      }
      // until we are clear sideways, never arrive faster than we can still slow down
      const cleared = Math.abs(clamp(planned, this.lo, Math.max(this.lo, this.hi)) - theirs) > reach + 0.15 && !this.converging(j, theirs, reach, lo, hi, Math.max(c.along, 8) * 1.6)
      if (onNose || !cleared) cap = Math.min(cap, this.follow(c, ahead, 0.8 + v * (0.12 - 0.06 * this.who.aggression) * opening + (slow ? 3 : 0), brake, grip))
    }
    this.plans.forEach(this.expire)

    for (const h of hazards) {
      if (!h.active) continue
      const ds = deltaS(m.pos.s, h.s)
      if (ds < -1 || ds > 12 + v * 2) continue
      const reach = m.halfW + h.radius + 0.25, j = wrapIndex(Math.round(h.s / STEP))
      if (Math.abs(this.lat(j) - h.lateral) > reach) continue
      const left = this.maxLat[j] - h.lateral > h.lateral - this.minLat[j]
      if (left) lo = Math.max(lo, Math.min(h.lateral + reach, hardHi)); else hi = Math.min(hi, Math.max(h.lateral - reach, hardLo))
    }

    this.defend(dt, threat, m.pos.index, order)
    if (this.cover > 0) lo = Math.max(lo, Math.min(this.coverLane, hi)); else if (this.cover < 0) hi = Math.min(hi, Math.max(this.coverLane, lo))
    if (lo > hi) lo = hi = (lo + hi) / 2
    // a new limit starts outside the path we are on (which may be crossing the road steeply), then moves over at the pace of a deliberate lane change
    const rate = clamp(1.5 + v * 0.1, 1.5, 4.5) * dt
    // the racing line itself crosses the road at up to 8 m/s: once there is room again, let go at least as fast
    const release = clamp(v * 0.24, 2.5, 11) * dt
    this.lo = slewLimit(this.lo, lo, Math.min(here, now), rate, release); this.hi = -slewLimit(-this.hi, -hi, -Math.max(here, now), rate, release)
    return Math.max(0, cap)
  }
  private readonly expire = (plan: { seen: number }, id: string) => { if (plan.seen < this.time - 0.7) this.plans.delete(id) }

  /** Do our path and theirs squeeze together further on? Everybody on the outside of a straight wants the same apex. */
  private converging(j: number, theirs: number, reach: number, lo: number, hi: number, metres: number) {
    const e = this.line.e
    for (let k = 6; k * STEP < metres; k += 6) {
      const i = wrapIndex(j + k), then = clamp(theirs + (e[i] - e[j]) * 0.8, this.minLat[i], this.maxLat[i])
      if (Math.abs(clamp(clamp(e[i], lo, Math.max(lo, hi)), this.minLat[i], this.maxLat[i]) - then) < reach + 0.1) return true
    }
    return false
  }

  /**
   * Highest speed from which we can always stay `safe` metres behind a car: it is about to brake for the next corner just
   * like us, so what counts is how slow it will be further on, not how fast it is now.
   */
  private follow(c: Car, ahead: number, safe: number, brake: number, grip: number): number {
    const u = Math.max(0, c.along), j = c.pos.index, room = ahead - safe
    let cap = room > 0 ? Math.sqrt(u * u + 2 * brake * room) : u + room * 0.8
    const form = clamp(u / Math.max(1, profileSpeed(this.set, j, grip)), 0.2, 1), reach = (u * u) / (2 * brake) + 10
    for (let k = 4; k * STEP < reach; k += 4) {
      const w = profileSpeed(this.set, wrapIndex(j + k), grip) * form
      if (w < u) cap = Math.min(cap, Math.sqrt(Math.max(0, w * w + 2 * brake * (room + k * STEP))))
    }
    return cap
  }

  /** Centre-to-centre distance at which bodywork touches; a car lying across the road is as wide as it is long. */
  private reach(c: Car) { return this.me.halfW + c.halfW + Math.min(1, Math.abs(Math.sin(c.yawErr))) * ((c.front + c.back) / 2 - c.halfW) }
  /** No bend tighter than `curve` on the line for the next `metres`. */
  private straight(i: number, metres: number, curve = 0.003) {
    for (let k = 0; k * STEP < metres; k += 4) if (Math.abs(this.line.k[wrapIndex(i + k)]) > curve) return false
    return true
  }

  /** Which side to go by: room first, then the shorter move, then the inside of what comes next. 0 = there is no way past. */
  private choose(c: Car, theirs: number, reach: number, hardLo: number, hardHi: number, now: number): number {
    let best = 0, cost = Infinity
    const j = c.pos.index, need = reach + SIDE_ROOM * (1.2 - 0.5 * this.who.aggression)
    const ahead = Math.max(12, Math.round((this.me.along * 1.6) / STEP))
    for (const side of [1, -1]) {
      let room = side > 0 ? hardHi - theirs : theirs - hardLo
      for (let k = 0; k <= ahead; k += 4) {
        // they are on a racing line too: the gap that is there now may be the piece of road they need next
        const i = wrapIndex(j + k), then = clamp(theirs + (this.line.e[i] - this.line.e[j]) * 0.8, this.minLat[i], this.maxLat[i])
        room = Math.min(room, side > 0 ? this.maxLat[i] - then : then - this.minLat[i])
      }
      if (room < need) continue
      const lane = theirs + side * need
      const e = Math.abs(lane - this.me.pos.lateral) + 0.7 * Math.abs(lane - this.line.e[wrapIndex(j + ahead)]) - 0.25 * Math.min(room - need, 4) - (now === side ? 1.5 : 0)
      if (e < cost) { cost = e; best = side }
    }
    return best
  }

  /**
   * One move per straight to cover the inside, and only before the attacker is alongside: instead of swinging right out for
   * the next corner the car stays nearer its inside. A limit, not an offset, so the racing line takes over again at turn-in.
   */
  private defend(dt: number, threat: Car | null, i: number, order: DriveOrder) {
    const cornering = Math.abs(this.line.k[i]) > 0.008
    this.unthreatened = threat ? 0 : this.unthreatened + dt
    if (this.cover) {
      const merged = this.line.e[i] * this.cover > this.coverLane * this.cover
      if ((cornering && merged) || (!cornering && this.unthreatened > 1.5) || order !== 'race') this.cover = 0
      return
    }
    if (cornering) { this.covered = false; return }
    if (!threat || this.covered || order !== 'race' || this.who.aggression <= 0.5) return
    for (let k = 15; k < 110; k += 5) {
      const q = this.line.k[wrapIndex(i + k)]
      if (Math.abs(q) < 0.012) continue
      this.cover = Math.sign(q); this.covered = true
      // from hugging the outside kerb (−6.4) towards the middle of the road
      this.coverLane = this.cover * (-6.4 + 6 * this.who.aggression)
      return
    }
  }

  /* ───────── getting going again ───────── */
  private recover(dt: number) {
    const m = this.me, v = m.v, o = this.out
    this.modeAge += dt
    if (m.progress.metres > this.bestMetres + 4) { this.bestMetres = m.progress.metres; this.sinceProgress = 0 } else this.sinceProgress += dt
    if (this.sinceProgress > 8 || (v.upsideDown && this.sinceProgress > 2.5) || (m.progress.offCourse && m.progress.offTime > 3)) { this.wantsReset = true }

    const facing = Math.abs(m.yawErr), slow = Math.abs(v.speed) < 1.2
    if (this.mode === 'drive') {
      this.stuck = slow ? this.stuck + dt : 0
      if (facing > 1.7 && Math.abs(v.speed) < 7) { this.setMode('turn'); this.reverseGear = Math.sin(m.yawErr) * m.pos.lateral > 0 }
      else if (this.stuck > 1.1) { this.setMode('reverse'); this.reverseGear = true }
      else return
    }
    if (this.mode === 'reverse' && (this.modeAge > 2.4 || (this.modeAge > 1.2 && facing < 0.35 && Math.abs(m.pos.lateral) < 6))) { this.setMode('drive'); return }
    if (this.mode === 'turn') {
      if (facing < 0.75) { this.setMode('drive'); this.sinceProgress = 0; return }
      // time spent changing direction is not time spent against a wall
      this.blocked = slow && v.gear > 0 !== this.reverseGear ? this.blocked + dt : 0
      const heading = Math.sin(m.yawErr) * (this.reverseGear ? -1 : 1), edge = (heading > 0 ? this.maxLat[m.pos.index] - m.pos.lateral : m.pos.lateral - this.minLat[m.pos.index]) - Math.abs(v.speed) * 0.4
      if (this.modeAge > 0.9 && (this.blocked > 1.3 || (edge < 0.4 && v.gear > 0 !== this.reverseGear))) { this.reverseGear = !this.reverseGear; this.modeAge = 0; this.blocked = 0 }
    }
    const back = this.reverseGear
    // nose towards the track direction: the wheel goes the other way when rolling backwards
    this.steer = clamp(-m.yawErr * 1.6, -1, 1) * (back ? -1 : 1)
    o.steer = this.steer
    this.pedalsFor(back ? -1 : 1, v)
    if (back && this.rearBlocked) { o.throttle = 0; o.brake = 1 }
  }
  private setMode(mode: Mode) { this.mode = mode; this.modeAge = 0; this.blocked = 0; this.stuck = 0 }
  private pedalsFor(dir: 1 | -1, v: VehicleState) {
    const o = this.out, rolling = v.speed * dir < -0.8
    o.brake = rolling ? 0.8 : 0
    // the box refuses to change direction while the car is still rolling
    if ((v.gear > 0 ? 1 : -1) !== dir) { o.throttle = 0; if (Math.abs(v.speed) < 2) o.gearRequest = dir }
    else o.throttle = rolling || Math.abs(v.speed) > 6 ? 0 : 0.7
  }

  /* ───────── driving ───────── */
  private drive(dt: number, grip: number, healthy: number, cap: number, order: DriveOrder) {
    const m = this.me, car = m.v, spec = car.spec, o = this.out, line = this.line
    const speed = Math.max(0.1, Math.hypot(car.velocity.x, car.velocity.z)), v = Math.max(car.speed, 0)
    const s = m.pos.s

    /* the path just ahead: position, heading and curvature from three points of the squeezed line */
    const lead = s + v * 0.09, h = Math.max(4, v * 0.14)
    const p = this.pt
    this.point(lead - h, 0); this.point(lead, 2); this.point(lead + h, 4)
    const ax = p[2] - p[0], az = p[3] - p[1], bx = p[4] - p[2], bz = p[5] - p[3]
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz)
    const kPath = Math.atan2(bx * az - bz * ax, ax * bx + az * bz) / ((la + lb) / 2)
    this.point(s, 0); this.point(s + 2, 2)
    const pathYaw = Math.atan2(p[2] - p[0], p[3] - p[1])
    const off = (car.position.x - p[0]) * Math.cos(pathYaw) - (car.position.z - p[1]) * Math.sin(pathYaw)
    const course = speed > 3 ? Math.atan2(car.velocity.x, car.velocity.z) : m.yaw
    const drift = clamp(wrap(course - pathYaw), -0.8, 0.8)

    /* how fast */
    const ahead = s + v * 0.1, i = wrapIndex(Math.floor(ahead / STEP)), f = ahead / STEP - Math.floor(ahead / STEP)
    const here = profileSpeed(this.set, i, grip), next = profileSpeed(this.set, (i + 1) % N, grip)
    let want = here + (next - here) * f
    let ff = (want * (next - here)) / line.ds[i]
    // puddles on the line ahead, and the braking they no longer allow
    const wet = this.water?.speeds(spec.id)
    if (wet) { const q = (wet[i] + (wet[(i + 1) % N] - wet[i]) * f) * this.who.pace * this.effort; if (q < want) { want = q; ff = (q * (wet[(i + 1) % N] - wet[i])) / line.ds[i] } }
    const squeezed = Math.abs(this.lat(i) - line.e[i]) > 0.35 || Math.abs(off) > 0.7
    if (squeezed) { const q = this.offLine(s, v, off, grip); if (q < want) { want = q; ff = v > q ? -gripAccel(this.set.perf, v, 0, grip) * 0.65 : 0 } }
    // past the flag: lift, never brake, there are people behind still racing
    if (order === 'cooldown') { const easy = Math.min(want * 0.62, 38); if (want > easy) { want = Math.max(easy, Math.min(want, v - 0.7)); ff = 0 } }
    if (cap < want) { want = cap; ff = 0 }
    // running wide means the fronts are done: only less speed helps
    const wideBy = -off * Math.sign(kPath)
    if (Math.abs(kPath) > 0.004 && wideBy > 0.35) { want *= 1 - 0.05 * Math.min(4, wideBy - 0.35); ff = Math.min(ff, 0) }
    // two wheels on the grass: no sudden moves, let the speed bleed off
    let loose = 0
    for (let q = 0; q < 4; q++) { const g = car.wheels[q].surface; if (g === 'grass' || g === 'gravel' || g === 'sand') loose++ }
    if (loose > 1 && v > 12) { want = Math.min(want, v - 0.9); ff = 0 }

    /* steering: curvature that brings the car back to the path, then the wheel angle that makes the tyres deliver it */
    const vv = Math.max(v, 5), omega = clamp(2.6 - v * 0.012, 1.7, 2.6)
    const e = clamp(off, -3.5, 3.5)
    let k = kPath - (omega * omega * e + 2 * 0.95 * omega * vv * Math.sin(drift)) / (vv * vv)
    const limit = gripAccel(this.set.perf, v, at(line.kv, s), healthy) * 1.04
    // the path back asks for more than the tyres have: come off the power now, not when the car is already sliding
    const demand = Math.abs(k * vv * vv + 9.81 * at(line.bank, s))
    if (demand > limit && v > 8) { want = Math.min(want, v * Math.max(0.9, Math.sqrt(limit / demand))); ff = Math.min(ff, 0) }
    this.target = want
    // arriving too fast, split the grip: some to turn, the rest to stop. All of it on turning just slides wide
    const over = clamp((v - want - 1.5) / 5, 0, 1), side = limit * (1 - 0.2 * over)
    k = clamp(k, -side / (vv * vv), side / (vv * vv))
    const a = spec.dims.wheelbase * (1 - spec.frontWeight), b = spec.dims.wheelbase - a
    let delta: number
    if (v < 5) delta = Math.atan(spec.dims.wheelbase * clamp(k, -0.2, 0.2))
    else {
      const cos = Math.cos(m.yaw), sin = Math.sin(m.yaw)
      const vLat = car.velocity.x * cos - car.velocity.z * sin, r = car.angularVelocity.y
      const rWant = k * v, ay = k * v * v + 9.81 * at(line.bank, s)
      // yaw inertia of a mid-engined car is close to m·a·b·0.92
      const fy = (ay * b + 0.92 * a * b * 5.5 * (rWant - r)) / spec.dims.wheelbase
      const peak = (gripAccel(this.set.perf, v, 0, healthy) * b) / spec.dims.wheelbase
      const u = clamp(fy / Math.max(1, peak), -0.985, 0.985)
      const alpha = Math.sign(u) * ALPHA_PEAK * (1 - Math.sqrt(1 - Math.abs(u)))
      delta = Math.atan2(vLat + a * r, v) + alpha
    }
    const steer = clamp(delta / spec.steering.maxAngle, -1, 1)
    this.steer += clamp(steer - this.steer, -7 * dt, 7 * dt)
    o.steer = this.steer

    /* pedals */
    const acc = clamp(ff, -14, 6) + 3.2 * (want - v)
    const dragA = dragAccel(this.set.perf, v)
    let throttle = 0, brake = 0
    if (acc > -dragA) throttle = clamp((acc + dragA) / Math.max(0.5, driveForce(this.set.perf, v) / spec.mass), 0, 1)
    else {
      const brakeA = ((spec.brakes.frontNm / spec.wheels.radiusF + spec.brakes.rearNm / spec.wheels.radiusR) * 2) / spec.mass
      // tyres busy turning have less left for stopping
      const turn = Math.min(0.96, Math.abs(k * v * v) / limit), spare = limit * Math.sqrt(1 - turn * turn)
      brake = clamp(Math.min(-acc - dragA, spare) / brakeA, 0, 1)
    }
    // feel for the rear: ease off as the driven tyres start to spin or the tail steps out
    const w = car.wheels, spin = Math.max(w[2].slipRatio, w[3].slipRatio, spec.drive === 'awd' ? Math.max(w[0].slipRatio, w[1].slipRatio) : 0)
    const tail = v > 5 ? Math.abs(Math.atan2((car.velocity.x * Math.cos(m.yaw) - car.velocity.z * Math.sin(m.yaw)) - b * car.angularVelocity.y, v)) : 0
    const ease = clamp(1 - (spin - 0.1) * 6, 0.15, 1) * clamp(1 - (tail - 0.13) * 7, 0, 1)
    this.slipCut += clamp(ease - this.slipCut, -12 * dt, 2.5 * dt)
    o.throttle = throttle * this.slipCut
    // a sliding rear needs weight and freedom to grip again: ease the brake too, unless it is already a spin
    o.brake = tail > 0.35 && v > 8 ? Math.max(brake, 0.35) : brake * clamp(1 - (tail - 0.12) * 6, 0.35, 1)
    // still in reverse after backing away from something: stop first, then first gear
    if (car.gear < 1) this.pedalsFor(1, car)
  }

  private readonly pt = new Float64Array(6)
  /** world position of the wanted path at arc length s, written to pt[at..at+1] */
  private point(s: number, o: number) {
    const f = s / STEP, j = Math.floor(f), t = f - j, i0 = wrapIndex(j), i1 = (i0 + 1) % N
    const l0 = this.lat(i0), l1 = this.lat(i1)
    const x0 = cx[i0] + cnx[i0] * l0, z0 = cz[i0] + cnz[i0] * l0
    this.pt[o] = x0 + (cx[i1] + cnx[i1] * l1 - x0) * t
    this.pt[o + 1] = z0 + (cz[i1] + cnz[i1] * l1 - z0) * t
  }

  /** Speed limit when traffic has pushed us off the racing line: corner speeds of the path actually ahead, braked for in time. */
  private offLine(s: number, v: number, off: number, grip: number): number {
    const perf = this.set.perf, brake = gripAccel(perf, v, 0, grip) * 0.75, reach = (v * v) / (2 * brake) + 24
    // the corridor has corners of its own; measured over 16 m either way they count for no more than a car would feel
    const span = 8, d = span * STEP, i0 = Math.round(s / STEP), home = Math.max(24, v * 1.4)
    let best = Infinity
    for (let i = i0; (i - i0) * STEP < reach; i += 3) {
      const j = wrapIndex(i), q = (i - i0) * STEP, e = this.homing(i, q, off, home)
      const k = Math.abs((ck[j] + (this.homing(i + span, q + d, off, home) - 2 * e + this.homing(i - span, q - d, off, home)) / (d * d)) / Math.max(0.4, 1 - ck[j] * e))
      if (k < 1e-4) continue
      const slope = 9.81 * this.line.bank[j] * Math.sign(this.line.k[j])
      let u = v
      for (let it = 0; it < 4; it++) u += 0.7 * (Math.sqrt(Math.max(4, gripAccel(perf, u, this.line.kv[j], grip) - slope) / k) - u)
      best = Math.min(best, Math.sqrt(u * u + 2 * brake * q))
    }
    return best
  }
  /** The path really driven `q` metres ahead: it starts where the car is and converges on the wanted one over `home`. */
  private homing(i: number, q: number, off: number, home: number) { return this.lat(wrapIndex(i)) + off * (1 - smoothstep(0, home, q)) }
}
