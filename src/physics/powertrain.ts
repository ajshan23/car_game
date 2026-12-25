import { events } from '@/core/events'
import { clamp, lerp, smoothstep } from '@/core/rng'
import type { CarSpec, VehicleState } from '@/core/types'
import { tuningFor, type Tuning } from './tuning'

export const RPM = 30 / Math.PI
/** gearbox + final drive losses */
const EFFICIENCY = 0.93
/** crank torque left at zero boost, as a fraction of the full-boost curve */
const OFF_BOOST = 0.55

/** Engine, clutch, gearbox and final drive. Decisions run once per step, integration once per substep. */
export class Powertrain {
  /** crank speed, rad/s */
  we = 0
  boost = 0
  on = true
  gear = 1
  /** clutch torque capacity right now, Nm */
  capacity = 0
  /** torque flowing through the clutch, Nm */
  clutchTorque = 0
  /** net crank torque last substep */
  engineTorque = 0
  limiter = false
  /** signed overall ratio, 0 in neutral */
  G = 0
  /** electric torque per front wheel */
  frontMotor = 0
  /** torque ceiling from traction and stability control, Nm at the crank */
  torqueLimit = Infinity
  /** set while a hold keeps the car on its grid box */
  held = false

  private readonly rpms: Float64Array
  private readonly nms: Float64Array
  private readonly tune: Tuning
  /** throttle plate position after its lag */
  private plate = 0
  private locked = false
  private shiftT = 0
  private shiftLen = 0
  private target = 1
  private shiftFrom = 1
  private swapped = true
  private shiftCap = 0
  private dwell = 0
  private limitT = 0
  private grindT = 0
  private crank = 0
  /** crank speed the slipping clutch is held at during a launch, 0 otherwise */
  private launch = 0
  private load = 0
  private bang = 0
  private prevThrottle = 0

  constructor(private readonly spec: CarSpec, private readonly s: VehicleState) {
    this.rpms = Float64Array.from(spec.engine.torque, (p) => p[0])
    this.nms = Float64Array.from(spec.engine.torque, (p) => p[1])
    this.tune = tuningFor(spec.id)
    this.we = spec.engine.idle / RPM
  }

  get shifting() { return this.shiftLen > 0 ? clamp(this.shiftT / this.shiftLen, 0.001, 1) : 0 }
  get targetGear() { return this.shiftLen > 0 ? this.target : this.gear }

  /** Full-throttle torque at full boost. */
  curve(rpm: number): number {
    const r = this.rpms, t = this.nms, n = r.length
    if (rpm <= r[0]) return t[0] * clamp(rpm / r[0], 0, 1)
    for (let i = 1; i < n; i++) if (rpm < r[i]) return lerp(t[i - 1], t[i], (rpm - r[i - 1]) / (r[i] - r[i - 1]))
    return t[n - 1]
  }
  ratio(g: number): number {
    const b = this.spec.gearbox
    return g === 0 ? 0 : g < 0 ? -b.reverse * b.final : b.ratios[Math.min(g, b.ratios.length) - 1] * b.final
  }

  /** Put the drivetrain in the state it would have at this road speed. */
  sync(wheelOmega: number, gear?: number) {
    const e = this.spec.engine, n = this.spec.gearbox.ratios.length
    let g = gear ?? 1
    if (gear === undefined && this.s.transmission !== 'manual') while (g < n && wheelOmega * this.ratio(g) * RPM > e.redline * 0.72) g++
    else if (gear === undefined) while (g < n && wheelOmega * this.ratio(g) * RPM > e.redline * 0.6) g++
    // left in gear with the pedal up, a three-pedal car would stall on the spot: park it in neutral
    if (gear === undefined && this.s.transmission === 'manual' && !this.s.assists.autoClutch && wheelOmega < 5) g = 0
    this.gear = this.target = this.shiftFrom = g
    this.shiftLen = this.shiftT = 0; this.swapped = true; this.wish = null; this.own = 0
    this.on = true; this.crank = 0; this.limiter = false
    this.G = this.ratio(g)
    this.we = Math.max(e.idle / RPM, wheelOmega * this.G)
    this.locked = wheelOmega * this.G * RPM > e.idle * 1.3
    this.boost = 0; this.plate = 0; this.torqueLimit = Infinity; this.dwell = 0.3; this.load = 0
  }

  /** Turn the starter motor. */
  crankOver() { if (!this.on && this.s.damage.engine > 0.02 && this.crank <= 0) this.crank = 0.55 }
  cut() { this.on = false; this.crank = 0 }
  /** Restart without the key, as stop-start systems do. The event tells audio. */
  private restart() { this.crankOver(); events.emit('ignition', { vehicleId: this.s.id, on: true }) }
  private stall() { if (this.on) { this.cut(); events.emit('stall', { vehicleId: this.s.id }) } }
  /** Water in the intake: dead until reset or the key. */
  drown() { if (this.on) { this.stall(); this.shutdown = true } }

  private grind() { if (this.grindT <= 0) { this.grindT = 0.28; events.emit('grind', { vehicleId: this.s.id }) } }
  /** gear the paddles have asked for but the box has not reached yet, and how much longer it is worth waiting for, s */
  private wish: number | null = null
  private patience = 0
  /** an automatic leaves the driver's own choice alone for this long, s */
  private own = 0
  private reject(to: number) { events.emit('shift', { vehicleId: this.s.id, from: this.gear, to, missed: true }) }

  /** Highest gear that still works: damage takes them from the top down, never the first two. */
  private get topGear() {
    const n = this.spec.gearbox.ratios.length, h = this.s.damage.gearbox
    return h < 0.75 ? Math.min(n, Math.max(2, Math.ceil(n * (0.25 + h)))) : n
  }

  /** Ask for a gear. Returns false when the box refuses. */
  private request(to: number, wheelOmega: number, pedal: number, speed: number): boolean {
    const n = this.spec.gearbox.ratios.length, e = this.spec.engine, s = this.s
    if (to < -1 || to > n || to === this.gear || this.shiftLen > 0) return false
    if (to > this.topGear) { this.grind(); this.reject(to); return false }
    if (to === -1 && speed > 2.5) { if (s.transmission === 'manual') this.grind(); this.reject(to); return false }
    if (to > 0 && speed < -2.5) { this.reject(to); return false }
    const inputRpm = Math.abs(wheelOmega * this.ratio(to)) * RPM
    const driverClutch = s.transmission === 'manual' && !s.assists.autoClutch
    if (this.tooFast(to, wheelOmega)) { this.reject(to); return false }
    if (driverClutch && to !== 0 && pedal < 0.55 && Math.abs(speed) + this.we > 5) {
      // Without the clutch the dogs only mesh if the revs already match and the driveline is unloaded.
      const slip = Math.abs(this.we * RPM - inputRpm)
      if (slip > 350 || Math.abs(this.clutchTorque) > 160) { this.grind(); this.reject(to); return false }
    }
    this.target = to; this.shiftFrom = this.gear; this.swapped = false; this.shiftT = 0
    const manual = s.transmission === 'manual'
    // a hand on an H-pattern lever is far slower than two hydraulic clutches; a sick gearbox is slower still
    this.shiftLen = (manual ? 0.24 : this.spec.gearbox.shiftTime) * (1 + (1 - s.damage.gearbox) * 2)
    if (to === 0) this.shiftLen = 0.05
    this.shiftCap = Math.max(220, Math.abs(this.clutchTorque), this.engineTorque)
    if (to > this.gear && this.gear > 0 && s.controls.throttle > 0.9 && this.we * RPM > e.redline * 0.85) { this.bang = 0.03 }
    events.emit('shift', { vehicleId: s.id, from: this.gear, to, missed: false })
    return true
  }

  /** A lower gear that would throw the engine past its limiter. Only a lever and a clutch let a driver do that. */
  private tooFast(to: number, wheelOmega: number) { return this.s.transmission !== 'manual' && to > 0 && to < this.gear && Math.abs(wheelOmega * this.ratio(to)) * RPM > this.spec.engine.limiter * 1.01 }

  /**
   * Paddle presses add up: three quick pulls while braking mean three gears, and one that comes a moment too early is carried
   * out as soon as the car is slow enough for it. After a second and a half without a chance it is refused.
   */
  private paddles(dt: number, press: number, manual: boolean, wheelOmega: number, pedal: number, speed: number) {
    if (press !== 0) {
      const from = this.wish ?? this.targetGear
      let to = from + press
      // paddles skip neutral: R ↔ 1
      if (!manual && to === 0) to = from > 0 ? -1 : 1
      this.wish = to; this.patience = 1.5; this.own = 5
    }
    if (this.wish === null || this.shiftLen > 0) return
    if (this.wish === this.gear) { this.wish = null; return }
    const next = this.gear > 0 && this.wish > 0 ? this.gear + Math.sign(this.wish - this.gear) : this.wish
    if (this.tooFast(next, wheelOmega) && (this.patience -= dt) > 0) return
    if (!this.request(next, wheelOmega, pedal, speed)) this.wish = null
    else this.patience = 1.5
  }

  /** Gear the automatic wants. */
  private autoGear(throttle: number, brake: number, wheelOmega: number, slipping: boolean): number {
    const e = this.spec.engine, n = this.topGear, g = this.gear
    const at = (k: number) => wheelOmega * this.ratio(k) * RPM
    const L = this.load
    if (g < 1) return g
    const rpm = at(g)
    if (g < n) {
      if (this.limitT > 0.12 || rpm > e.redline * 0.985) return g + 1
      const up = lerp(e.redline * 0.36, e.redline * 0.97, L * L * 0.55 + L * 0.45)
      // hold the gear while the wheels spin or the car is braking for a corner
      if (rpm > up && !slipping && brake < 0.05) {
        // flat out, only change up once the next gear really pulls harder
        if (L < 0.85 || this.curve(at(g + 1)) * this.ratio(g + 1) > this.curve(rpm) * this.ratio(g)) return g + 1
      }
    }
    if (g > 1) {
      const below = at(g - 1)
      const down = brake > 0.25 ? e.redline * 0.62 : lerp(e.redline * 0.2, e.redline * 0.78, L * L)
      if (rpm < e.idle * 1.35) return g - 1
      if (below < down && !(L > 0.85 && this.curve(below) * this.ratio(g - 1) <= this.curve(rpm) * this.ratio(g))) return g - 1
    }
    return g
  }

  /** Once per fixed step: driver requests, shifting, clutch and engine management. `wheelOmega` is the mean driven-wheel speed. */
  control(dt: number, wheelOmega: number, roadOmega: number, speed: number, brake: number, slipping: boolean) {
    const s = this.s, c = s.controls, e = this.spec.engine, box = this.spec.gearbox, d = s.damage
    const throttle = clamp(c.throttle, 0, 1), pedal = clamp(c.clutch, 0, 1)
    const manual = s.transmission === 'manual', driverClutch = manual && !s.assists.autoClutch
    this.grindT -= dt; this.dwell -= dt; this.bang -= dt
    this.load += (throttle - this.load) * Math.min(1, dt * (throttle > this.load ? 9 : 1.6))
    this.limitT = this.limiter ? this.limitT + dt : 0

    // gears
    this.own -= dt
    this.paddles(dt, c.shift, manual, roadOmega, pedal, speed); c.shift = 0
    if (c.gearRequest !== null) { this.wish = null; this.request(c.gearRequest, roadOmega, pedal, speed); c.gearRequest = null }
    if (s.transmission === 'auto' && this.shiftLen === 0 && this.dwell <= 0 && !this.held) {
      let g = this.autoGear(throttle, brake, Math.max(0, slipping ? roadOmega : wheelOmega), slipping)
      // the driver picked this gear: step in only at the limiter or before the engine labours
      if (this.own > 0 && this.gear > 0 && !(this.limitT > 0.12 && g > this.gear) && this.we * RPM > e.idle * 1.35) g = this.gear
      if (g !== this.gear) { this.dwell = g > this.gear ? 0.32 : 0.18; this.request(g, roadOmega, 1, speed) }
    }
    if (this.shiftLen > 0) {
      this.shiftT += dt
      if (!this.swapped && this.shiftT >= this.shiftLen * (manual ? 0.55 : 0.3)) { this.swapped = true; this.gear = this.target; this.G = this.ratio(this.gear) }
      const synced = Math.abs(this.we - Math.max(wheelOmega * this.G, e.idle / RPM)) * RPM < 160
      if (this.swapped && this.shiftT >= this.shiftLen && (synced || this.gear === 0 || driverClutch || this.shiftT > this.shiftLen + 0.18)) { this.shiftLen = this.shiftT = 0; this.locked = synced && !driverClutch }
    }

    // clutch
    this.launch = 0
    const max = box.clutchMaxNm * (0.55 + 0.45 * d.gearbox), wg = wheelOmega * this.G, idle = e.idle / RPM
    const moving = this.shiftLen > 0
    if (this.held || this.gear === 0 || (moving && !this.swapped && (manual || this.target < this.gear))) { this.capacity = 0; this.locked = false }
    else if (driverClutch) {
      // the bite sits in the middle of the pedal travel and comes in gently
      const bite = 1 - smoothstep(0.18, 0.78, pedal)
      this.capacity = moving && !this.swapped ? 0 : max * bite * (0.35 + 0.65 * bite)
    } else {
      const usable = pedal > 0.5 || (c.handbrake > 0.4 && Math.abs(speed) > 1) ? 0 : 1
      if (this.locked && (wg < idle * 1.12 || !usable)) this.locked = false
      if (!usable) this.capacity = 0
      else if (moving) this.capacity = this.target > this.shiftFrom ? Math.min(max, this.shiftCap) : Math.min(max, 60 + 500 * smoothstep(0.75, 0.98, this.we / Math.max(1, wg)))
      else if (this.locked) this.capacity = max
      else {
        // Launch: hold the crank at its target speed and let the clutch carry whatever torque that leaves.
        const target = (this.launch = lerp(e.idle * 1.35, Math.max(e.idle * 1.6, this.tune.launchRpm), Math.min(1, throttle * 1.15)) / RPM)
        this.capacity = throttle < 0.02 && wg < idle * 1.2 ? 0 : clamp(this.available(throttle) + (this.we - target) * 9, 0, max)
        if (wg > idle * 1.15 && Math.abs(this.we - wg) < 12) this.locked = true
      }
    }

    // over-revving through the wheels: the money shift
    if (this.gear !== 0 && this.we * RPM > e.limiter * 1.07) this.grind()

    // engine running state
    if (this.on) {
      if (d.engine <= 0.02) this.stall()
      else if (driverClutch && this.capacity > max * 0.15 && this.we < idle * 0.5) this.stall()
      else if (this.we < idle * 0.3) this.stall()
    } else if (this.crank > 0) {
      this.crank -= dt
      this.we = Math.max(this.we, 26)
      if (this.crank <= 0) { this.on = true; this.we = Math.max(this.we, idle * 0.9) }
    } else if (d.engine > 0.02 && (!driverClutch || pedal > 0.9) && !this.shutdown) this.restart()

    // plate and turbo
    this.plate += (throttle - this.plate) * Math.min(1, dt / 0.035)
    const rpm = this.we * RPM
    const boostTarget = e.turboLag > 0 ? this.plate * smoothstep(1100, 3000, rpm) : this.plate
    const tau = e.turboLag > 0 ? (boostTarget > this.boost ? e.turboLag * lerp(1.7, 0.6, clamp(rpm / 5000, 0, 1)) : 0.18) : 0.02
    this.boost += (boostTarget - this.boost) * Math.min(1, dt / tau)
    if (this.held && throttle > 0.5) this.boost = Math.max(this.boost, 0.6 * throttle)

    if (rpm > e.limiter) this.limiter = true
    else if (rpm < e.limiter - 130) this.limiter = false

    // unburnt fuel lights up in the exhaust on a hot upshift or a sudden lift
    if (this.on && rpm > e.redline * 0.62 && this.prevThrottle > 0.7 && throttle < 0.15) this.bang = 0.08
    if (this.bang > 0 && this.bang <= dt) events.emit('backfire', { vehicleId: s.id })
    this.prevThrottle += (throttle - this.prevThrottle) * Math.min(1, dt * 12)

    // electric axle
    const h = this.spec.hybrid
    if (h && this.on && !this.held) {
      const v = Math.max(3, Math.abs(speed)), fade = 1 - smoothstep(60, 84, Math.abs(speed))
      const drive = this.gear === -1 ? -0.5 : 1
      const axle = Math.min(h.frontPeakNm * this.tune.eReduction, (h.peakKW * 1000 * this.spec.wheels.radiusF) / v)
      const regen = throttle < 0.02 && speed > 4 ? -Math.min(500, speed * 30) : 0
      this.frontMotor = ((throttle * axle * drive + regen) / 2) * fade * (0.3 + 0.7 * d.engine)
    } else this.frontMotor = 0
  }
  /** set by the ignition key so the automatic restart leaves a parked car alone */
  shutdown = false

  /** Torque the driver is asking for at the current speed, before traction control. */
  available(throttle: number): number {
    const e = this.spec.engine, rpm = this.we * RPM, d = this.s.damage
    const charge = e.turboLag > 0 ? OFF_BOOST + (1 - OFF_BOOST) * this.boost : 1
    // an overheated engine protects itself
    const limp = 1 - 0.6 * smoothstep(118, 136, this.s.coolantTemp)
    let t = this.curve(rpm) * charge * throttle * (0.3 + 0.7 * d.engine) * limp
    if (this.spec.hybrid) t += this.spec.hybrid.rearPeakNm * throttle * (1 - smoothstep(60, 84, Math.abs(this.s.speed)))
    return t
  }

  /**
   * One substep. `tyreTorque` is the sum of road and brake torque on the two driven wheels, `inertia` of one wheel.
   * Returns torque delivered to the axle.
   */
  substep(dt: number, wheelSum: number, tyreTorque: number, inertia: number): number {
    const e = this.spec.engine, idle = e.idle / RPM, rpm = this.we * RPM
    let te = 0
    // while launching, the clutch is what traction control really controls
    const capacity = this.launch > 0 ? Math.min(this.capacity, this.torqueLimit) : this.capacity
    const drag = e.braking * (0.35 + 0.65 * Math.min(1.3, rpm / e.redline))
    if (this.on) {
      // a half-open plate chokes an engine at high revs but hardly at low ones
      let thr = Math.min(1, this.plate * (1 + 0.6 * Math.max(0, 1 - rpm / e.redline)))
      const up = this.shiftLen > 0 && this.target > this.shiftFrom && this.shiftFrom > 0
      const down = this.shiftLen > 0 && this.target > 0 && this.target < this.shiftFrom
      if (this.shiftLen > 0 && this.s.transmission === 'manual' && !up && !down) thr = Math.min(thr, 0.2)
      if (up) thr = 0
      else if (down) {
        // rev-match blip: throttle by error, so it arrives at the new speed without overshooting
        const want = (wheelSum / 2) * this.ratio(this.target)
        thr = clamp((want - this.we) / 18, 0, 1)
      }
      if (this.held && !this.limiter) thr = Math.min(thr, clamp((lerp(idle, this.tune.launchRpm * 1.25 / RPM, thr) - this.we) / 40, 0, 1))
      if (this.limiter) thr = 0
      const full = this.available(1)
      const idling = clamp((idle * 1.04 - this.we) / (idle * 0.16), 0, 1) * 0.35
      thr = Math.max(thr, idling)
      te = Math.min(full * thr, Math.max(this.torqueLimit, full * idling)) - drag * (1 - thr)
      if (this.launch > 0) te = clamp(capacity + ((this.launch - this.we) * e.inertia) / 0.05, -drag, Math.max(te, full * thr))
      // a sick engine misfires
      if (this.s.damage.engine < 0.4 && Math.sin(this.we * 0.7 + this.boost * 9) > 0.55) te *= 0.3
    } else te = -drag * (this.we > 1 ? 1.6 : this.we)
    this.engineTorque = te

    let tc = 0
    if (this.G !== 0 && capacity > 0) {
      const G = this.G, invOut = (G * G * EFFICIENCY) / (2 * inertia)
      const wg = (wheelSum / 2) * G
      // torque that would make both sides turn together by the end of the substep
      const lock = ((this.we - wg) / dt + te / e.inertia - (G * tyreTorque) / (2 * inertia)) / (1 / e.inertia + invOut)
      tc = clamp(lock, -capacity, capacity)
    }
    this.clutchTorque = tc
    this.we = Math.max(0, this.we + ((te - tc) * dt) / e.inertia)
    return tc * this.G * (tc * this.G * wheelSum >= 0 ? EFFICIENCY : 1 / EFFICIENCY)
  }

  /** Gearbox speeds that decide how the state is reported. */
  report(wheelOmega: number) {
    const s = this.s, e = this.spec.engine
    s.rpm = this.we * RPM; s.gear = this.targetGear; s.shifting = this.shifting
    s.engineOn = this.on; s.boost = e.turboLag > 0 ? this.boost : 0; s.limiter = this.limiter
    const slip = Math.abs(this.we - wheelOmega * this.G)
    s.clutchLock = this.G === 0 || this.capacity <= 0 ? 0 : Math.min(1, this.capacity / (this.spec.gearbox.clutchMaxNm * 0.5)) * (1 - 0.5 * clamp(slip / 100, 0, 1))
    const peak = this.curve(s.rpm) || 1
    s.engineLoad += (clamp(this.engineTorque / peak, -1, 1) - s.engineLoad) * 0.25
  }
}
