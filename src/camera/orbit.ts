import { Vector3 } from 'three'
import { clamp } from '@/core/rng'
import type { VehicleState } from '@/core/types'
import { surfaceHeight } from '@/world/layout'
import { aim, type Pose } from './pose'
import { AngleSpring, Spring } from './spring'

/** Turntable for the garage. Drag or the right stick turns it; left alone it drifts. */
const yaw = new AngleSpring(0.7), pitch = new Spring(0.12), dist = new Spring(6.4)
let goalYaw = 0.7, goalPitch = 0.12, goalDist = 8, idle = 99
const target = new Vector3()

export const orbitBy = (dx: number, dy: number) => { goalYaw -= dx; goalPitch = clamp(goalPitch + dy, 0.02, 0.62); idle = 0 }
export const orbitZoom = (d: number) => { goalDist = clamp(goalDist * (1 + d), 5.2, 10.5); idle = 0 }
export function resetOrbit() { goalYaw = 0.72; goalPitch = 0.1; goalDist = 8; idle = 99; yaw.reset(1.1); pitch.reset(0.16); dist.reset(9.4) }

export function orbit(out: Pose, car: VehicleState, dt: number) {
  idle += dt
  if (idle > 2.5) goalYaw += dt * 0.09 * Math.min(1, (idle - 2.5) / 2)
  yaw.step(goalYaw, 5, dt); pitch.step(goalPitch, 5, dt); dist.step(goalDist, 4, dt)
  target.copy(car.position); target.y += car.spec.dims.height * 0.38
  // every car fills the same share of the picture
  const a = yaw.x + carYaw(car), c = Math.cos(pitch.x), d = dist.x * (car.spec.dims.length / 4.25)
  out.pos.set(target.x + Math.sin(a) * c * d, target.y + Math.sin(pitch.x) * d + 0.12, target.z + Math.cos(a) * c * d)
  const floor = surfaceHeight(out.pos.x, out.pos.z) + 0.22
  if (out.pos.y < floor) out.pos.y = floor
  out.fov = 36; out.near = 0.15
  // the paint and gearbox bar covers the bottom fifth of the picture: look lower so the car stands in what is left
  target.y -= d * 0.062
  // and a touch right of it, because the specification is wider than the car list
  target.x += Math.cos(a) * d * 0.028; target.z -= Math.sin(a) * d * 0.028
  aim(out, target)
}
const f = new Vector3()
const carYaw = (car: VehicleState) => { f.set(0, 0, 1).applyQuaternion(car.quaternion); return Math.atan2(f.x, f.z) }
