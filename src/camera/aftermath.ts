import { Quaternion, Vector3 } from 'three'
import { clamp, smoothstep } from '@/core/rng'
import type { VehicleState } from '@/core/types'
import { physics } from '@/physics/index'
import { surfaceHeight } from '@/world/layout'
import { aim, type Pose } from './pose'
import { Spring } from './spring'
import { reducedMotion } from './view'

/**
 * After the last crash on the highway: the view lets go of the car's tail, climbs over the traffic that is still going by and walks
 * slowly round the wreck. High enough for a bus to pass below it, low enough to stay under a bridge.
 */
const AWAY = 9.2, UP = 4.3, WALK = 0.11, LETTING_GO = 1.6
let angle = 0, age = 0
const away = new Spring(AWAY), up = new Spring(UP), fov = new Spring(46), clear = new Spring(1), level = new Spring()
const start = new Quaternion(), target = new Vector3(), f = new Vector3()

/** Goes on from the view there was. Returns false when that sat in the car or stood far off: then it has to be a cut. */
export function snapAftermath(from: Pose, car: VehicleState): boolean {
  const x = from.pos.x - car.position.x, z = from.pos.z - car.position.z, d = Math.hypot(x, z), glide = d > 3 && d < 14
  f.set(0, 0, 1).applyQuaternion(car.quaternion)
  angle = glide ? Math.atan2(x, z) : Math.atan2(-f.x, -f.z) + 0.6
  age = glide ? 0 : LETTING_GO
  away.reset(glide ? d : AWAY); up.reset(glide ? from.pos.y - car.position.y : UP); fov.reset(glide ? from.fov : 46)
  clear.reset(1); level.reset(car.position.y); start.copy(from.quat)
  return glide
}

/** Returns how much of the car's shaking still reaches the camera, 0..1. */
export function aftermath(out: Pose, car: VehicleState, dt: number): number {
  age += dt
  const free = smoothstep(0, LETTING_GO, age)
  if (!reducedMotion()) angle += WALK * free * dt
  away.step(AWAY, 1.6, dt); up.step(UP, 1.6, dt); fov.step(46, 1.6, dt)
  // the origin of a tumbling car leaps about; the wreck as a whole does not
  level.step(car.position.y, 6, dt, car.velocity.y)
  const { x, z } = car.position, y = level.x + 1.7, dx = Math.sin(angle) * away.x, dy = level.x + up.x - y, dz = Math.cos(angle) * away.x, l = Math.hypot(dx, dy, dz)
  // only a pier or the side of a cutting can be in the way up here
  const hit = physics.ready ? physics.raycast(x, y, z, dx / l, dy / l, dz / l, l + 0.4, car.id) : null
  const blocked = hit !== null && hit.distance > 0.05 && !hit.vehicleId && hit.ny < 0.8
  clear.step(blocked ? clamp((hit.distance - 0.4) / l, 0.25, 1) : 1, blocked ? 14 : 2, dt)
  const c = Math.min(1, clear.x)
  out.pos.set(x + dx * c, y + dy * c, z + dz * c)
  out.pos.y = Math.max(out.pos.y, surfaceHeight(out.pos.x, out.pos.z) + 0.5)
  out.fov = fov.x; out.near = 0.15
  aim(out, target.set(x, level.x + 0.6, z))
  if (free < 1) out.quat.slerp(start, 1 - free)
  return 1 - free
}
