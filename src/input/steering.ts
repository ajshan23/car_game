import { clamp, lerp, smoothstep } from '@/core/rng'
import type { VehicleState } from '@/core/types'

/** Front slip angle a full key press asks for at speed: just past the peak of the tyre, so nothing is left on the table. */
const FULL_SLIP = 0.155
/** Opposite lock fed in with yaw rate, which is what stops a slide from growing into a spin. */
const YAW_DAMPING = 0.7

/**
 * Turns "left / right" into a steering angle a person with a wheel would choose.
 *
 * A hands-off front axle trails behind the car like a caster: it points where the car is going, not where it is
 * pointing. The key press is added on top as a slip angle. So releasing the key in a slide leaves opposite lock on and
 * the drift can be held or caught, a full press at 200 km/h asks for exactly the grip there is, and at parking speed
 * it is simply full lock.
 */
export class SteeringFilter {
  /** the part of the wheel angle the player asked for, rad */
  private asked = 0
  reset() { this.asked = 0 }

  /** @param input −1 right .. 1 left, @param analog true for a stick, which needs no slew, @returns −1..1 of full lock */
  update(v: VehicleState, input: number, analog: boolean, dt: number): number {
    const lock = v.spec.steering.maxAngle, speed = Math.abs(v.speed), fast = smoothstep(5, 14, speed)
    let trail = 0
    if (v.speed > 1.5 && !v.airborne) {
      const q = v.quaternion, side = 2 * ((0.5 - q.y * q.y - q.z * q.z) * v.velocity.x + (q.x * q.y + q.z * q.w) * v.velocity.y + (q.x * q.z - q.y * q.w) * v.velocity.z)
      trail = Math.atan2(side - v.angularVelocity.y * v.spec.dims.wheelbase * 0.5 * YAW_DAMPING, v.speed) * fast * (analog ? 0.85 : 1)
    }
    // the tighter the bend, the more of the angle goes into simply following it
    const reach = lerp(lock, Math.min(lock, FULL_SLIP + 24 / (speed * speed + 1)), fast)
    let want = clamp(input, -1, 1) * reach
    // nobody keeps winding on lock with the car already well sideways
    if (want * trail < 0) want *= 1 - 0.8 * smoothstep(0.3, 0.62, Math.abs(trail))
    if (analog) this.asked += (want - this.asked) * Math.min(1, dt * 22)
    else {
      // unwinding, or steering across the centre, is quicker than winding on
      const back = Math.abs(want) < Math.abs(this.asked) || want * this.asked < 0
      const rate = (back ? lerp(3.4, 1.5, fast) : lerp(1.9, 0.62, fast)) * dt
      this.asked += clamp(want - this.asked, -rate, rate)
    }
    return clamp((trail + this.asked) / lock, -1, 1)
  }
}
