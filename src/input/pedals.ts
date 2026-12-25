import { smoothstep } from '@/core/rng'
import type { VehicleState } from '@/core/types'

export interface Pedals { throttle: number; brake: number; gearRequest: number | null }

/**
 * Two pedals, both directions. With a clutch pedal the driver picks reverse on the lever; everywhere else holding the
 * brake at a standstill goes backwards, and the accelerator then stops the car and drives on.
 */
export class PedalLogic {
  private waited = 0
  readonly out: Pedals = { throttle: 0, brake: 0, gearRequest: null }

  update(v: VehicleState, go: number, stop: number, dt: number, mayReverse: boolean): Pedals {
    const o = this.out
    o.throttle = go; o.brake = stop; o.gearRequest = null
    if (v.transmission === 'manual') return o
    const backing = v.gear === -1
    const wantsOther = backing ? go > 0.1 && stop < 0.1 && v.speed > -0.8 : mayReverse && stop > 0.1 && go < 0.1 && v.speed < 0.8
    // a short beat at rest, so a hard stop does not run straight into reverse
    this.waited = wantsOther ? this.waited + dt : 0
    if (backing) { o.throttle = stop; o.brake = go }
    if (this.waited > (backing ? 0.05 : 0.22)) { this.waited = 0; o.gearRequest = backing ? 1 : -1 }
    return o
  }
}

/** Keys are switches, pedals are not: slew towards the pressed state. */
export const slewPedal = (now: number, down: boolean, dt: number, press: number, release: number, limit = 1) =>
  down && now <= limit ? Math.min(limit, now + press * dt) : Math.max(down ? limit : 0, now - release * dt)

/**
 * How far a foot would open the throttle while the driven wheels spin. A key is on or off, a right foot feathers:
 * it lets the tail slide but does not feed 750 hp into tyres that already gave up. Standing burnouts stay possible.
 */
export function footLimit(v: VehicleState): number {
  if (Math.abs(v.speed) < 4 && Math.abs(v.angularVelocity.y) < 0.4) return 1
  const slip = Math.max(v.wheels[2].slip, v.wheels[3].slip), q = v.quaternion
  // already sideways on purpose: spinning wheels are what keeps it there
  const side = 2 * ((0.5 - q.y * q.y - q.z * q.z) * v.velocity.x + (q.x * q.y + q.z * q.w) * v.velocity.y + (q.x * q.z - q.y * q.w) * v.velocity.z)
  const slide = smoothstep(0.12, 0.3, Math.abs(side) / Math.max(6, Math.abs(v.speed)))
  return 1 - 0.8 * smoothstep(1.3 + 0.9 * slide, 2.6 + 1.2 * slide, slip)
}
