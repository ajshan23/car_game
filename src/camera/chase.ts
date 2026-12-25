import { Vector3 } from 'three'
import { clamp, smoothstep, wrapAngle } from '@/core/rng'
import type { VehicleState } from '@/core/types'
import { physics } from '@/physics/index'
import { surfaceHeight } from '@/world/layout'
import { aim, type Pose } from './pose'
import { AngleSpring, Spring } from './spring'

interface Rig { distance: number; height: number; aimHeight: number; fov: number }
const NEAR_RIG: Rig = { distance: 6.15, height: 1.85, aimHeight: 1.02, fov: 52 }
const FAR_RIG: Rig = { distance: 7.9, height: 2.55, aimHeight: 1.05, fov: 50 }
const FOV_GAIN = 19

/**
 * The offset from the car is what gets smoothed, never the world position. The eye is therefore rigidly tied to
 * the interpolated pose at any speed and cannot judder against it; only heading, distance and heave have inertia.
 */
const yaw = new AngleSpring(), look = new Spring(), dist = new Spring(5), height = new Spring(1.7), aimH = new Spring(1)
const slope = new Spring(), heave = new Spring(), fov = new Spring(52), clear = new Spring(1), surge = new Spring()
let blockedFor = 0
const fwd = new Vector3(), target = new Vector3(), pivot = new Vector3(), dir = new Vector3()

/** Where the back of the car points in the horizontal plane, valid on its roof too. */
const headingOf = (car: VehicleState) => { fwd.set(0, 0, 1).applyQuaternion(car.quaternion); return Math.atan2(fwd.x, fwd.z) }

export function snapChase(car: VehicleState, far: boolean) {
  const r = far ? FAR_RIG : NEAR_RIG
  yaw.reset(headingOf(car)); look.reset(0); dist.reset(r.distance); height.reset(r.height); aimH.reset(r.aimHeight)
  slope.reset(0); heave.reset(car.position.y); fov.reset(r.fov); clear.reset(1); surge.reset(0); blockedFor = 0
}

/** `swing` rotates the camera around the car and `pull` moves it back: used by the crash moment. */
export function chase(out: Pose, car: VehicleState, far: boolean, lookBack: boolean, dt: number, swing = 0, pull = 0) {
  const r = far ? FAR_RIG : NEAR_RIG
  const speed = Math.hypot(car.velocity.x, car.velocity.z)
  const heading = headingOf(car)
  const slopeNow = Math.asin(clamp(fwd.y, -1, 1))
  // Sit partly behind the direction of travel, so a slide shows the flank and opens the view through the corner.
  const slip = speed > 1 && car.speed > -0.5 ? wrapAngle(Math.atan2(car.velocity.x, car.velocity.z) - heading) : 0
  const follow = 0.5 * smoothstep(4, 14, speed)
  const rate = car.upsideDown ? 0 : car.angularVelocity.y
  yaw.step(heading + clamp(slip, -1.1, 1.1) * follow, car.upsideDown || car.airborne ? 2.5 : 7.5, dt, clamp(rate, -2, 2) * 0.55)
  look.step(clamp(rate * 0.2, -0.24, 0.24) * smoothstep(5, 20, speed), 4.5, dt)
  slope.step(car.upsideDown || car.airborne ? 0 : clamp(slopeNow, -0.3, 0.3) * 0.75, 5, dt)
  heave.step(car.position.y, 11, dt, car.velocity.y)
  if (Math.abs(heave.x - car.position.y) > 1.2) heave.reset(car.position.y)
  surge.step(clamp(car.longG, -2, 2), 3.5, dt)
  const fast = smoothstep(12, 88, speed)
  fov.step(r.fov + FOV_GAIN * fast + surge.x * 1.1, 4, dt)
  // Widening the lens shrinks the car; moving in by most of that keeps it the same size and stretches the street.
  const lens = Math.tan((r.fov * Math.PI) / 360) / Math.tan((fov.x * Math.PI) / 360)
  dist.step(r.distance * (1 - 0.72 * (1 - lens)) + surge.x * 0.3 + pull, 5, dt)
  height.step(r.height - 0.22 * fast + pull * 0.35, 5, dt)
  aimH.step(r.aimHeight, 5, dt)

  const a = yaw.x + swing + (lookBack ? Math.PI : 0), s = lookBack ? -slope.x : slope.x
  const cs = Math.cos(s), sn = Math.sin(s), dx = Math.sin(a), dz = Math.cos(a), y = heave.x
  const d = dist.x
  dir.set(-dx * d * cs, height.x - sn * d, -dz * d * cs)
  pivot.set(car.position.x, y + 1.15, car.position.z)

  // Pull in when a wall comes between car and camera. A lamp post sweeping past for a frame or two is ignored.
  let ex = car.position.x + dir.x, ey = y + dir.y, ez = car.position.z + dir.z
  const rx = ex - pivot.x, ry = ey - pivot.y, rz = ez - pivot.z, rl = Math.hypot(rx, ry, rz)
  const hit = physics.ready ? physics.raycast(pivot.x, pivot.y, pivot.z, rx / rl, ry / rl, rz / rl, rl + 0.3, car.id) : null
  // a hit at zero distance means the car itself is inside something: nothing sensible to avoid
  const blocked = hit !== null && hit.distance > 0.05 && !hit.vehicleId && hit.ny < 0.8
  blockedFor = blocked ? blockedFor + dt : 0
  if (blocked && blockedFor > 0.07) clear.step(clamp((hit.distance - 0.35) / rl, 0.18, 1), 22, dt)
  else if (!blocked) clear.step(1, 3, dt)
  const c = Math.min(clear.x, 1)
  ex = pivot.x + rx * c; ey = pivot.y + ry * c; ez = pivot.z + rz * c
  const floor = surfaceHeight(ex, ez) + 0.45
  if (ey < floor) ey = floor
  out.pos.set(ex, ey, ez)

  const la = a + (lookBack ? 0 : look.x), ahead = 2.4 + speed * 0.045
  target.set(car.position.x + Math.sin(la) * ahead * cs, y + aimH.x + sn * ahead, car.position.z + Math.cos(la) * ahead * cs)
  out.fov = fov.x
  out.near = 0.15
  aim(out, target, clamp(-look.x * 0.09, -0.03, 0.03))
}
