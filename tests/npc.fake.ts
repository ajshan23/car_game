import { Quaternion, Vector3 } from 'three'
import { CARS } from '../src/cars/specs'
import type { PhysicsApi } from '../src/physics/api'
import { createDamage } from '../src/damage/state'
import type { VehicleState } from '../src/core/types'
import { clamp, wrapAngle } from '../src/core/rng'

/** Kinematic stand-in for the real simulation: follows setTarget with a bicycle model. */
export class FakePhysics implements PhysicsApi {
  ready = true
  vehicles = new Map<string, VehicleState>()
  yaw = new Map<string, number>()
  target = new Map<string, { v: number; x: number; z: number }>()
  async init() {}
  reset() { this.vehicles.clear() }
  spawnVehicle(o: Parameters<PhysicsApi['spawnVehicle']>[0]): VehicleState {
    const v = {
      id: o.id, carId: o.carId, kind: o.kind, spec: CARS[o.carId], paint: o.paint ?? '#fff', position: new Vector3(o.x, 0, o.z), quaternion: new Quaternion(), velocity: new Vector3(), angularVelocity: new Vector3(),
      speed: o.speed ?? 0, longG: 0, latG: 0, vertG: 0, controls: { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0, shift: 0, gearRequest: null, horn: false, headlights: false, indicator: 0 },
      damage: createDamage(), upsideDown: false, fidelity: 'simple',
    } as unknown as VehicleState
    this.vehicles.set(o.id, v); this.yaw.set(o.id, o.yaw); this.pose(v)
    return v
  }
  despawnVehicle(id: string) { this.vehicles.delete(id); this.yaw.delete(id); this.target.delete(id) }
  teleport() {} repair() {} setRaceBarriers() {} setHold() {} interpolate() {} applyImpulse() {} buildHighway() {}
  raycast() { return null }
  setControls(id: string, c: object) { Object.assign(this.vehicles.get(id)!.controls, c) }
  setTarget(id: string, v: number, x: number, z: number) { const t = this.target.get(id); if (t) { t.v = v; t.x = x; t.z = z } else this.target.set(id, { v, x, z }) }
  pose(v: VehicleState) { const y = this.yaw.get(v.id)!; v.quaternion.set(0, Math.sin(y / 2), 0, Math.cos(y / 2)); v.velocity.set(Math.sin(y) * v.speed, 0, Math.cos(y) * v.speed) }
  step(dt: number) {
    for (const v of this.vehicles.values()) {
      const t = this.target.get(v.id)
      if (!t) continue
      let y = this.yaw.get(v.id)!
      const a = clamp((t.v - v.speed) * 1.6, -7.5, 2.9)
      v.speed += a * dt; v.longG = a / 9.81
      if (t.v === 0 && Math.abs(v.speed) < 0.1) v.speed = 0
      const dx = t.x - v.position.x, dz = t.z - v.position.z
      const e = wrapAngle(Math.atan2(dx, dz) - y), l = Math.hypot(dx, dz)
      const k = clamp((2 * Math.sin(e)) / Math.max(l, 1), -0.19, 0.19)
      y += v.speed * k * dt
      this.yaw.set(v.id, y); this.pose(v); v.angularVelocity.y = v.speed * k
      v.position.x += v.velocity.x * dt; v.position.z += v.velocity.z * dt
    }
  }
}

const corners = (x: number, z: number, yaw: number, hl: number, hw: number) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [x + Math.sin(yaw) * a * hl + Math.cos(yaw) * b * hw, z + Math.cos(yaw) * a * hl - Math.sin(yaw) * b * hw])
/** Separating-axis overlap of two cars, shrunk a little so a brush of mirrors does not count. */
export function overlap(p: FakePhysics, a: VehicleState, b: VehicleState, shrink = 0.1): boolean {
  if ((a.position.x - b.position.x) ** 2 + (a.position.z - b.position.z) ** 2 > 150) return false
  const box = (v: VehicleState) => {
    const y = p.yaw.get(v.id)!, d = v.spec.dims, c = (d.wheelbase / 2 + d.frontOverhang) - d.length / 2
    return { c: corners(v.position.x + Math.sin(y) * c, v.position.z + Math.cos(y) * c, y, d.length / 2 - shrink, d.width / 2 - shrink), y }
  }
  const A = box(a), B = box(b)
  for (const y of [A.y, A.y + Math.PI / 2, B.y, B.y + Math.PI / 2]) {
    const nx = Math.sin(y), nz = Math.cos(y)
    const pr = (c: number[][]) => { const v = c.map((q) => q[0] * nx + q[1] * nz); return [Math.min(...v), Math.max(...v)] }
    const [a0, a1] = pr(A.c), [b0, b1] = pr(B.c)
    if (a1 < b0 || b1 < a0) return false
  }
  return true
}
