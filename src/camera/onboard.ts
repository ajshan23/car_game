import { Quaternion, Euler, Vector3 } from 'three'
import { loadModel } from '@/core/assets'
import { clamp, smoothstep } from '@/core/rng'
import type { CarId, VehicleState } from '@/core/types'
import { CAR_TO_CAMERA, type Pose } from './pose'
import { AngleSpring, Spring } from './spring'

interface Anchors { cockpit: Vector3; hood: Vector3 }
const anchors = new Map<CarId, Anchors>()

/** Camera positions authored in the car model. Until the file is in, a position worked out from the dimensions is used. */
export function anchorsOf(car: VehicleState): Anchors {
  let a = anchors.get(car.carId)
  if (!a) {
    const d = car.spec.dims, made: Anchors = { cockpit: new Vector3(d.width * 0.17, d.height * 0.86, 0.02), hood: new Vector3(0, d.height * 0.8, d.wheelbase * 0.5) }
    anchors.set(car.carId, (a = made))
    void loadModel(`/models/${car.carId}.glb`).then((g) => {
      const c = g.scene.getObjectByName('Cam_Cockpit'), h = g.scene.getObjectByName('Cam_Hood')
      g.scene.updateMatrixWorld(true)
      if (c) c.getWorldPosition(made.cockpit)
      if (h) h.getWorldPosition(made.hood)
    }).catch(() => undefined)
  }
  return a
}

const headX = new Spring(), headY = new Spring(), headZ = new Spring(), turn = new AngleSpring(), nod = new Spring(), lean = new Spring(), fov = new Spring(60)
const steady = new Quaternion(), q = new Quaternion(), e = new Euler(0, 0, 0, 'YXZ'), local = new Vector3()

export function snapOnboard(car: VehicleState, cockpit: boolean) {
  for (const s of [headX, headY, headZ, turn, nod, lean]) s.reset(0)
  steady.copy(car.quaternion); fov.reset(cockpit ? 55 : 58)
}

export function onboard(out: Pose, car: VehicleState, cockpit: boolean, lookBack: boolean, dt: number) {
  const a = anchorsOf(car), speed = Math.abs(car.speed)
  // The neck takes out part of the fast pitch and roll, so the horizon is calmer than the dashboard.
  steady.slerp(car.quaternion, 1 - Math.exp(-13 * dt))
  const calm = cockpit ? 0.45 : 0.25
  const lat = clamp(car.latG, -2.5, 2.5), long = clamp(car.longG, -2.5, 2.5)
  if (cockpit) {
    // The head is thrown against the acceleration.
    headX.step(-lat * 0.014, 9, dt); headZ.step(-long * 0.02, 9, dt); headY.step(-Math.abs(long) * 0.004 - clamp(car.velocity.y, -3, 3) * 0.004, 12, dt)
    turn.step(clamp(car.steerAngle * 0.42 + car.angularVelocity.y * 0.09, -0.26, 0.26) * smoothstep(1, 10, speed), 5, dt)
    nod.step(long * 0.009, 8, dt); lean.step(-lat * 0.012, 7, dt)
    local.copy(a.cockpit); local.x += headX.x; local.y += headY.x; local.z += headZ.x
  } else {
    nod.step(0, 8, dt); lean.step(0, 8, dt); turn.step(0, 8, dt)
    local.copy(a.hood)
  }
  fov.step(cockpit ? 55 + 8 * smoothstep(20, 90, speed) : 58 + 13 * smoothstep(20, 90, speed), 4, dt)
  q.copy(car.quaternion).slerp(steady, calm)
  e.set(nod.x - (cockpit ? 0.02 : 0.035), turn.x, lean.x)
  if (lookBack) {
    // From the tail, looking out behind: the cabin would block the view.
    local.set(0, car.spec.dims.height * 0.82, -car.spec.dims.length * 0.5 + 0.1)
    out.pos.copy(local).applyQuaternion(car.quaternion).add(car.position)
    out.quat.copy(q)
    out.near = 0.1
  } else {
    out.pos.copy(local).applyQuaternion(car.quaternion).add(car.position)
    out.quat.copy(q).multiply(CAR_TO_CAMERA).multiply(q.setFromEuler(e))
    out.near = cockpit ? 0.05 : 0.08
  }
  out.fov = fov.x
}
