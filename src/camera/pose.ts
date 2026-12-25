import { Euler, Matrix4, Quaternion, Vector3 } from 'three'

/** What every camera mode produces; the rig adds shake and copies it to the real camera. */
export interface Pose { pos: Vector3; quat: Quaternion; fov: number; near: number }
export const createPose = (): Pose => ({ pos: new Vector3(), quat: new Quaternion(), fov: 55, near: 0.12 })

const m = new Matrix4(), up = new Vector3(0, 1, 0), roll = new Quaternion(), zAxis = new Vector3(0, 0, 1)
export function aim(out: Pose, target: Vector3, bank = 0) {
  out.quat.setFromRotationMatrix(m.lookAt(out.pos, target, up))
  if (bank) out.quat.multiply(roll.setFromAxisAngle(zAxis, bank))
}

/** Rotation from a car's local frame (+Z forward, +X left) to a camera looking along that +Z. */
export const CAR_TO_CAMERA = new Quaternion().setFromEuler(new Euler(0, Math.PI, 0))
