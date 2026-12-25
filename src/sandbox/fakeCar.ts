import { Quaternion, Vector3 } from 'three'
import { SUPERCARS } from '@/cars/specs'
import { runtime } from '@/core/runtime'
import type { SuperCarId, VehicleKind, VehicleState, WheelState } from '@/core/types'
import { createDamage } from '@/damage/state'
import { circuitAt, terrainHeight } from '@/world/layout'

/** An invented vehicle for benches that must run without the physics. */
const wheel = (t: number, y: number): WheelState => ({ compression: 0.05, hubY: y, steer: 0, camber: 0, spin: 0, omega: 100, load: 4000, slipRatio: 0, slipAngle: 0, slip: 0.4, onGround: true, surface: 'asphalt', cx: 0, cy: 0, cz: 0, tyreTemp: t, brakeTemp: 300 })
const up = new Vector3(0, 1, 0), pitch = new Quaternion(), x = new Vector3(1, 0, 0)

export function fakeCar(id: string, carId: SuperCarId, kind: VehicleKind, paint: string): VehicleState {
  const spec = SUPERCARS[carId], f = spec.wheels.radiusF, r = spec.wheels.radiusR
  const v: VehicleState = {
    id, carId, kind, spec, paint, position: new Vector3(), quaternion: new Quaternion(), velocity: new Vector3(), angularVelocity: new Vector3(),
    speed: 0, longG: 0, latG: 0, vertG: 0, controls: { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0, shift: 0, gearRequest: null, horn: false, headlights: true, indicator: 0 },
    transmission: 'sequential', assists: { abs: true, tc: true, stability: true, autoClutch: true }, rpm: 7000, gear: 4, shifting: 0, clutchLock: 1, engineOn: true, engineLoad: 1, boost: 0.82, limiter: false,
    absActive: false, tcActive: false, coolantTemp: 92, steerAngle: 0, wheels: [wheel(88, f), wheel(96, f), wheel(92, r), wheel(112, r)], damage: createDamage(), airborne: false, upsideDown: false, fidelity: 'full',
  }
  runtime.vehicles.set(id, v)
  return v
}
/** Puts it on the circuit at arc length s, moving at `speed`, `lane` metres left of the middle. */
export function rideCircuit(v: VehicleState, s: number, speed: number, lane = 0) {
  const p = circuitAt(s), px = p.x + p.tz * lane, pz = p.z - p.tx * lane, y = terrainHeight(px, pz), grade = Math.atan2(terrainHeight(px + p.tx, pz + p.tz) - terrainHeight(px - p.tx, pz - p.tz), 2)
  v.position.set(px, y, pz)
  v.quaternion.setFromAxisAngle(up, Math.atan2(p.tx, p.tz)).multiply(pitch.setFromAxisAngle(x, -grade))
  v.velocity.set(p.tx * speed * Math.cos(grade), speed * Math.sin(grade), p.tz * speed * Math.cos(grade))
  v.speed = speed; v.angularVelocity.set(0, -p.k * speed, 0); v.latG = (-p.k * speed * speed) / 9.81; v.steerAngle = -p.k * v.spec.dims.wheelbase
}
