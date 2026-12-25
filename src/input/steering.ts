import { clamp, lerp, smoothstep } from '@/core/rng'
import type { VehicleState } from '@/core/types'

/**
 * Front slip angle a full key press asks for at speed: short of the tyre's peak, where nearly all the grip is there but the car
 * still answers. In a slide the driver may ask for more, to keep the nose pointing in.
 */
const FULL_SLIP = 0.112, SLIDE_SLIP = 0.16
/** Opposite lock fed in with yaw rate, which is what stops a slide from growing into a spin; more of it the further round the car is. */
const YAW_DAMPING = 0.7, SLIDE_DAMPING = 1.5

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
      const round = smoothstep(0.2, 0.55, Math.abs(side) / v.speed) * (side * v.angularVelocity.y < 0 ? 1 : 0)
      trail = Math.atan2(side - v.angularVelocity.y * v.spec.dims.wheelbase * 0.5 * lerp(YAW_DAMPING, SLIDE_DAMPING, round), v.speed) * fast * (analog ? 0.85 : 1)
    }
    // the tighter the bend, the more of the angle goes into simply following it
    const slide = smoothstep(0.13, 0.26, Math.abs(trail)), quick = smoothstep(16, 55, speed)
    const reach = lerp(lock, Math.min(lock, lerp(FULL_SLIP, SLIDE_SLIP, slide) + 24 / (speed * speed + 1)), fast)
    let want = clamp(input, -1, 1) * reach
    // nobody keeps winding on lock with the car already well sideways
    if (want * trail < 0) want *= 1 - 0.8 * smoothstep(0.3, 0.62, Math.abs(trail))
    if (analog) this.asked += (want - this.asked) * Math.min(1, dt * 22)
    else {
      // unwinding, or steering across the centre, is quicker than winding on
      const back = Math.abs(want) < Math.abs(this.asked) || want * this.asked < 0
      // at speed both are slow enough for the body to follow, or it would still be turning when the wheels are straight;
      // a slide needs quick hands
      const rate = lerp(back ? lerp(3.4, lerp(0.95, 0.42, quick), fast) : lerp(1.9, lerp(0.6, 0.3, quick), fast), back ? 1.7 : 0.8, slide * fast) * dt
      this.asked += clamp(want - this.asked, -rate, rate)
    }
    return clamp((trail + this.asked) / lock, -1, 1)
  }
}
