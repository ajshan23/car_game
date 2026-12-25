import { clamp } from '@/core/rng'
import { PEAK_KAPPA } from './tyre'

/**
 * Slip controllers run in two loops, like the real ones: `begin` once per step works out the available grip and the
 * integral trim, `cap` runs at the substep rate against live wheel speed. A free wheel reacts within a few
 * milliseconds, so a loop closed only at 120 Hz would hunt.
 */

/** Anti-lock brakes, one channel per wheel. A small dither keeps searching for the peak: the pulsing of a real pedal. */
export class Abs {
  private readonly trim = new Float64Array(4)
  private readonly grip = new Float64Array(4)
  private readonly target = new Float64Array(4)
  private t = 0
  active = false
  step(dt: number) { this.t += dt; this.active = false }
  /** @param demand pedal torque, @param rim rolling speed of the wheel, @param grip torque the tyre can take from the road */
  begin(i: number, dt: number, demand: number, speed: number, rim: number, grip: number, slipScale: number) {
    const v = Math.abs(speed)
    this.target[i] = PEAK_KAPPA * slipScale * 0.92 * (1 + 0.1 * Math.sin(this.t * 80 + i * 1.7))
    // below walking pace the wheels may lock: that is what lets the car stop
    this.grip[i] = demand > 0 && v > 1.4 ? grip : 0
    if (this.grip[i] === 0) { this.trim[i] *= 1 - Math.min(1, dt * 8); return }
    if (this.cap(i, speed, rim) < demand) {
      const e = clamp(1 - (v - rim * Math.sign(speed)) / v / this.target[i], -3, 1)
      this.trim[i] = clamp(this.trim[i] + e * dt * 2.2, -0.4, 0.25)
      this.active = true
    } else this.trim[i] *= 1 - Math.min(1, dt * 3)
  }
  cap(i: number, speed: number, rim: number): number {
    if (this.grip[i] === 0) return Infinity
    const v = Math.max(1, Math.abs(speed)), e = clamp(1 - (v - rim * Math.sign(speed)) / v / this.target[i], -3, 1)
    return this.grip[i] * clamp(1 + 0.3 * e + this.trim[i], 0.03, 1.4)
  }
}

/** Traction control: caps drive torque so the fastest driven wheel sits at the peak of the slip curve. */
export class TractionControl {
  private trim = 0
  private grip = 0
  private target = 0.1
  private loose = 0
  active = false
  reset() { this.trim = this.grip = 0; this.active = false }
  /** @param grip torque the driven tyres can put down now, at the wheels, @param drift 0..1 leaves the throttle to the driver, who needs spinning wheels to stay sideways */
  begin(dt: number, demand: number, speed: number, rim: number, grip: number, slipScale: number, drift = 0) {
    this.active = false
    this.target = PEAK_KAPPA * slipScale * 0.97
    this.loose = drift
    this.grip = demand > 0 ? grip : 0
    if (this.grip === 0) { this.trim *= 1 - Math.min(1, dt * 4); return }
    if (this.cap(speed, rim) < demand) {
      const e = this.error(speed, rim)
      // give torque back quickly once the wheels hook up, take it away gently
      this.trim = clamp(this.trim + e * dt * (e > 0.4 ? 5 : 1.6), -0.35, 0.25)
      this.active = e < 0.4
    } else this.trim *= 1 - Math.min(1, dt * 2)
  }
  private error(speed: number, rim: number) { const v = Math.abs(speed); return clamp(1 - (rim - v) / Math.max(v, 2.5) / this.target, -4, 1) }
  /** ceiling on drive torque at the wheels */
  cap(speed: number, rim: number): number {
    return this.grip === 0 || this.loose > 0.95 ? Infinity : (this.grip * clamp(1 + 0.25 * this.error(speed, rim) + this.trim, 0.04, 1.45)) / (1 - this.loose)
  }
}

/** Stability control: compares yaw rate with what the steering asks for and brakes one wheel to close the gap. */
export class StabilityControl {
  readonly brake = new Float64Array(4)
  /** 0..1 factor on drive torque */
  throttle = 1
  active = false
  /** 0..1 how far the driver is being left to it: pulling the handbrake at speed is asking for a slide */
  drift = 0
  private meant = 0
  /** yaw rate the driver is asking for, delayed by what a sound car needs to answer */
  private want = 0
  reset() { this.brake.fill(0); this.throttle = 1; this.active = false; this.want = this.drift = this.meant = 0 }
  /** The slide counts as wanted from the handbrake until the car is straight again or the driver has been off the throttle for a while. */
  private intent(dt: number, speed: number, slide: number, handbrake: number, throttle: number) {
    if (handbrake > 0.3 && speed > 6) this.meant = 1.1
    else if (this.meant > 0) this.meant = slide > 0.12 && throttle > 0.1 && speed > 4 ? Math.max(this.meant, 0.45) : this.meant - dt
    this.drift += ((this.meant > 0 ? 1 : 0) - this.drift) * Math.min(1, dt * (this.meant > 0 ? 20 : 3.5))
  }
  update(dt: number, on: boolean, speed: number, sideSpeed: number, yawRate: number, steer: number, wheelbase: number, mu: number, handbrake: number, throttle: number) {
    this.brake.fill(0); this.throttle = 1; this.active = false
    this.intent(dt, speed, Math.abs(Math.atan2(sideSpeed, Math.max(1, speed))), handbrake, throttle)
    if (!on || speed < 7) { this.want = yawRate; return }
    const limit = (0.95 * mu * 9.81) / speed
    this.want += (clamp((speed * steer) / (wheelbase + 0.0022 * speed * speed), -limit, limit) - this.want) * Math.min(1, dt / 0.14)
    const want = this.want
    const err = yawRate - want, beta = Math.atan2(sideSpeed, speed)
    const turning = Math.sign(yawRate) || 1
    // oversteer: rotating faster than asked, or sliding with the tail out
    let over = Math.max(0, err * turning - 0.09) + Math.max(0, Math.abs(beta) - 0.1) * 1.5 * (Math.sign(-beta) === turning ? 1 : 0)
    // in a wanted slide it only keeps the tail from overtaking the nose
    if (this.drift > 0.01) over = over * (1 - this.drift) + this.drift * Math.max(0, Math.abs(beta) - 0.66) * 1.2 * (Math.sign(-beta) === turning ? 1 : 0)
    const under = Math.max(0, Math.abs(want) - Math.abs(yawRate) - 0.14) * (1 - this.drift)
    if (over > 0) {
      this.brake[yawRate > 0 ? 1 : 0] = Math.min(3200, over * 11000)
      this.throttle = clamp(1 - over * 2.4, 0.1, 1); this.active = true
    } else if (under > 0) {
      this.brake[want > 0 ? 2 : 3] = Math.min(1100, under * 3200)
      this.throttle = clamp(1 - under * 0.8, 0.45, 1); this.active = under > 0.05
    }
  }
}
