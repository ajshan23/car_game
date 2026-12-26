import { Vector3 } from 'three'
import { events } from '@/core/events'
import { clamp, wrapAngle } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { SuperCarId, VehicleState } from '@/core/types'
import { visuals } from '@/cars/CarVisual'
import { SUPERCARS } from '@/cars/specs'
import { physics } from '@/physics/index'
import { circuitAt, projectToCircuit } from '@/world/layout'
import { HERO_POSE } from './shots'

/** The display cars: `show-hero` stands on the start straight, `show-lap` drives round so the backdrop has life. */
const HERO = 'show-hero', LAP = 'show-lap'
let lapS = 0
let revUntil = 0

export const heroCar = () => runtime.vehicles.get(HERO)
export const lapCar = () => runtime.vehicles.get(LAP)

export function stageHero(carId: SuperCarId, paint: string): VehicleState | undefined {
  if (!physics.ready) return undefined
  let v = runtime.vehicles.get(HERO)
  if (v && v.carId !== carId) { physics.despawnVehicle(HERO); v = undefined }
  if (!v) {
    v = physics.spawnVehicle({ id: HERO, carId, kind: 'rival', paint, ...HERO_POSE })
    physics.setHold(HERO, true)
    // the display car is quiet until the opening starts it
    events.emit('ignition', { vehicleId: HERO, on: false })
    physics.setControls(HERO, { steer: -0.3, handbrake: 1, headlights: true })
  }
  if (v.paint !== paint) { v.paint = paint; visuals.get(HERO)?.setPaint(paint) }
  return v
}

/** The car that drives past in the opening and behind the menu. */
export const other = (id: SuperCarId): SuperCarId => (id === 'stahl' ? 'fulgor' : 'stahl')
/** Put the moving car on the circuit at arc length s. */
export function stageLapper(s: number, speed: number) {
  if (!physics.ready) return
  const p = circuitAt(s), pose = { x: p.x + p.tz * LANE, z: p.z - p.tx * LANE, yaw: Math.atan2(p.tx, p.tz) }
  lapS = s
  if (runtime.vehicles.has(LAP)) { physics.teleport(LAP, pose, speed); return }
  const carId = other(useGame.getState().carId)
  physics.spawnVehicle({ id: LAP, carId, kind: 'rival', paint: SUPERCARS[carId].paints[carId === 'stahl' ? 1 : 3].color, transmission: 'auto', speed, ...pose })
  physics.setControls(LAP, { headlights: true })
}
export function clearStage() {
  for (const id of [HERO, LAP]) if (runtime.vehicles.has(id)) physics.despawnVehicle(id)
}
/** Another car on the same circuit left of the middle, away from the parked one. */
const LANE = 3

export function cueHeadlights(on: boolean) { if (heroCar()) physics.setControls(HERO, { headlights: on }) }
export function cueEngine(on: boolean) { if (heroCar()) events.emit('ignition', { vehicleId: HERO, on }) }
export function cueRev(now: number) { revUntil = now + 0.55 }

const f = new Vector3()
/** Phase 'ai'. Pure pursuit along the centreline with the speed the next bends allow. */
export function driveStage(now: number) {
  if (heroCar()) physics.setControls(HERO, { throttle: now < revUntil ? 0.85 : 0 })
  const v = lapCar()
  if (!v) return
  lapS = projectToCircuit(v.position.x, v.position.z, lapS).s
  const speed = Math.abs(v.speed), reach = 7 + speed * 0.42, p = circuitAt(lapS + reach)
  f.set(0, 0, 1).applyQuaternion(v.quaternion)
  const tx = p.x + p.tz * LANE - v.position.x, tz = p.z - p.tx * LANE - v.position.z
  const err = wrapAngle(Math.atan2(tx, tz) - Math.atan2(f.x, f.z))
  let limit = 58
  for (let d = 0; d < 130; d += 10) {
    const k = Math.abs(circuitAt(lapS + d).k)
    if (k > 1e-4) limit = Math.min(limit, Math.sqrt(9 / k + 2 * 5.5 * d))
  }
  const gap = limit - speed
  physics.setControls(LAP, {
    steer: clamp((Math.atan((2 * v.spec.dims.wheelbase * Math.sin(err)) / reach) / v.spec.steering.maxAngle) * 1.05, -1, 1),
    throttle: clamp(gap * 0.25, 0, 0.8), brake: gap < -1 ? clamp(-gap * 0.12, 0, 0.7) : 0, handbrake: 0,
  })
}
