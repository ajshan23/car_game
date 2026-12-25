import { wrapAngle } from '@/core/rng'

/**
 * Critically damped spring, integrated in closed form so the result does not depend on the frame rate.
 * `targetVel` feeds the target's own motion forward, which removes the lag behind a moving target.
 */
export class Spring {
  v = 0
  constructor(public x = 0) {}
  reset(x: number) { this.x = x; this.v = 0; return this }
  step(target: number, omega: number, dt: number, targetVel = 0) {
    if (dt <= 0) return this.x
    const goal = target, rel = this.x - (goal - targetVel * dt), relV = this.v - targetVel
    const j = relV + rel * omega, e = Math.exp(-omega * dt)
    this.x = goal + (rel + j * dt) * e
    this.v = targetVel + (relV - j * omega * dt) * e
    return this.x
  }
}

/** The same spring on a circle: always takes the short way round. */
export class AngleSpring extends Spring {
  override step(target: number, omega: number, dt: number, targetVel = 0) {
    return super.step(this.x + wrapAngle(target - this.x), omega, dt, targetVel)
  }
}
