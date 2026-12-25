import { Quaternion, Vector3 } from 'three'
import type { CarSpec, VehicleState, WheelState } from '@/core/types'
import { createDamage } from '@/damage/state'
import type { SpawnOptions } from './api'

const wheel = (hubY: number): WheelState => ({
  compression: 0, hubY, steer: 0, camber: 0, spin: 0, omega: 0, load: 0, slipRatio: 0, slipAngle: 0, slip: 0,
  onGround: true, surface: 'asphalt', cx: 0, cy: 0, cz: 0, tyreTemp: 70, brakeTemp: 60,
})

export const createState = (o: SpawnOptions, spec: CarSpec): VehicleState => ({
  id: o.id, carId: o.carId, kind: o.kind, spec, paint: o.paint ?? spec.paints[0].color,
  position: new Vector3(), quaternion: new Quaternion(), velocity: new Vector3(), angularVelocity: new Vector3(),
  speed: 0, longG: 0, latG: 0, vertG: 0,
  controls: { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0, shift: 0, gearRequest: null, horn: false, headlights: false, indicator: 0 },
  transmission: o.transmission ?? 'auto',
  assists: { abs: true, tc: true, stability: true, autoClutch: true, ...o.assists },
  rpm: spec.engine.idle, gear: 1, shifting: 0, clutchLock: 0, engineOn: true, engineLoad: 0, boost: 0, limiter: false,
  absActive: false, tcActive: false, coolantTemp: 88, steerAngle: 0,
  wheels: [wheel(spec.wheels.radiusF), wheel(spec.wheels.radiusF), wheel(spec.wheels.radiusR), wheel(spec.wheels.radiusR)],
  damage: createDamage(), airborne: false, upsideDown: false, fidelity: o.fidelity ?? 'full',
})

/** Mutable numbers of a rigid body, copied out of the WASM world once per step. */
export interface Pose3 { x: number; y: number; z: number; w: number }
export const vec = () => ({ x: 0, y: 0, z: 0 })
export const quat = () => ({ x: 0, y: 0, z: 0, w: 1 })

/** Body basis in world space. Reused, never allocated in the loop. */
export class Basis {
  lx = 1; ly = 0; lz = 0
  ux = 0; uy = 1; uz = 0
  fx = 0; fy = 0; fz = 1
  set(q: Pose3) {
    const { x, y, z, w } = q
    this.lx = 1 - 2 * (y * y + z * z); this.ly = 2 * (x * y + z * w); this.lz = 2 * (x * z - y * w)
    this.ux = 2 * (x * y - z * w); this.uy = 1 - 2 * (x * x + z * z); this.uz = 2 * (y * z + x * w)
    this.fx = 2 * (x * z + y * w); this.fy = 2 * (y * z - x * w); this.fz = 1 - 2 * (x * x + y * y)
  }
}
