import * as THREE from 'three'
import type { CarVisual } from '@/cars/CarVisual'
import { runtime } from '@/core/runtime'
import type { SurfaceType, VehicleState } from '@/core/types'
import type { CrashState } from './model'
import { Fx, type ParticlePool } from './particles'
import type { SkidMarks } from './skids'

const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a
const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _side = new THREE.Vector3(), _fwd = new THREE.Vector3()
const isLoose = (s: SurfaceType) => s === 'grass' || s === 'gravel' || s === 'sand'

/** Fractional emission: `rate` per second becomes whole particles without favouring any frame rate. */
export class Rate { private acc = 0; take(rate: number, dt: number, max = 6) { this.acc += rate * dt; const n = Math.min(max, Math.floor(this.acc)); this.acc = Math.min(1, this.acc - n); return n } }

export interface EmitterState { wheel: Rate[]; spray: Rate[]; steam: Rate; smoke: Rate; fire: Rate; flame: number }
export const createEmitter = (): EmitterState => ({ wheel: [0, 1, 2, 3].map(() => new Rate()), spray: [0, 1, 2, 3].map(() => new Rate()), steam: new Rate(), smoke: new Rate(), fire: new Rate(), flame: 0 })

/** Everything a moving vehicle throws up on its own: tyre smoke, marks, spray, dirt, steam, smoke, fire. */
export function emitVehicle(v: VehicleState, vis: CarVisual, crash: CrashState | undefined, e: EmitterState, soft: ParticlePool, hard: ParticlePool, skids: SkidMarks, dt: number, dist: number) {
  const env = runtime.env, wet = env.wetness, speed = Math.abs(v.speed), detail = dist < 45 ? 1 : dist < 90 ? 0.5 : 0.25, vel = v.velocity
  _fwd.set(0, 0, 1).applyQuaternion(v.quaternion)
  for (let i = 0; i < 4; i++) {
    const w = v.wheels[i], off = v.damage.wheelOff[i], half = (i < 2 ? v.spec.wheels.widthF : v.spec.wheels.widthR) * 0.46
    _side.set(1, 0, 0).applyQuaternion(v.quaternion)
    if (i < 2) _side.applyAxisAngle(_d.set(0, 1, 0), w.steer)
    _side.y = 0; _side.normalize()
    const dirt = isLoose(w.surface), radius = w.hubY || 0.34
    // speed of the rubber over the road
    const slide = w.onGround && !off ? Math.min(30, Math.max(0, w.slip - 0.92) * 9 + Math.abs(w.omega * radius - v.speed) * (w.slip > 0.9 ? 0.7 : 0)) * (speed > 0.6 || Math.abs(w.omega) > 6 ? 1 : 0) : 0
    const mark = !w.onGround || off ? 0 : dirt ? (speed > 1.5 ? 0.35 + Math.min(0.4, slide * 0.06) : 0) : w.slip > 0.88 && (speed > 1.5 || slide > 3) ? Math.min(0.72, (w.slip - 0.84) * 0.7 + slide * 0.025) * Math.min(1, w.load / 2600) : v.damage.blown[i] && speed > 1 ? 0.35 : 0
    skids.wheel(v.id, i, w.cx, w.cy, w.cz, _side.x, _side.z, half, mark, w.surface)
    if (!w.onGround || dist > 130) continue

    if (off && speed > 3) {
      // bare hub on tarmac
      for (let k = e.wheel[i].take(Math.min(220, speed * 14) * detail, dt, 8); k > 0; k--) hard.spawn(Fx.Spark, w.cx, w.cy + 0.03, w.cz, vel.x * 0.55 + rnd(2.2), 0.6 + Math.random() * 2.8, vel.z * 0.55 + rnd(2.2), 0.005, 0.003, 0.25 + Math.random() * 0.5, 9, 9, 9, 1, w.cy, 1.2, 9.8, 0.014)
      continue
    }
    if (dirt) {
      const n = e.wheel[i].take((speed * 0.9 + slide * 7) * detail, dt), green = w.surface === 'grass', sand = w.surface === 'sand'
      for (let k = n; k > 0; k--) {
        const back = slide * 0.22 + speed * 0.12
        soft.spawn(Fx.Smoke, w.cx + rnd(0.1), w.cy + 0.08, w.cz + rnd(0.1), vel.x * 0.35 - _fwd.x * back + rnd(0.6), 0.5 + Math.random() * 1.1, vel.z * 0.35 - _fwd.z * back + rnd(0.6), 0.22, 0.9 + Math.random() * 1.1, 0.9 + Math.random() * 1.3,
          green ? 0.36 : sand ? 0.58 : 0.46, green ? 0.31 : sand ? 0.48 : 0.41, green ? 0.23 : sand ? 0.34 : 0.34, (green ? 0.6 : 1) * (0.14 + Math.min(0.2, slide * 0.022)) * (1 - 0.8 * wet), w.cy, 1.6, -0.1, rnd(0.8))
        for (let c = 0; c < (slide > 2 ? 2 : 1); c++) {
          const g = Math.random(), up = 1.2 + Math.random() * (2 + slide * 0.35), thr = 0.35 + Math.random() * 0.3
          hard.spawn(Fx.Chip, w.cx, w.cy + 0.05, w.cz, vel.x * thr - _fwd.x * slide * 0.4 + rnd(1.4), up, vel.z * thr - _fwd.z * slide * 0.4 + rnd(1.4), 0.005 + g * g * 0.016, 0.005 + g * g * 0.016, 1.6 + g, green && g < 0.6 ? 0.07 : 0.16, green && g < 0.6 ? 0.14 : 0.13, green && g < 0.6 ? 0.03 : 0.1, 1, w.cy, 0.35, 9.8, rnd(14))
        }
      }
      continue
    }
    if (wet > 0.15 && speed > 5) {
      // the tyre pumps water out in a rising sheet behind it and a flat fan to the side
      for (let k = e.spray[i].take(Math.min(46, speed * 1.5) * wet * detail, dt); k > 0; k--) {
        const s = 0.3 + Math.random() * 0.4
        soft.spawn(Fx.Spray, w.cx - _fwd.x * 0.35 + _side.x * rnd(half), w.cy + 0.12 + Math.random() * 0.15, w.cz - _fwd.z * 0.35 + _side.z * rnd(half), vel.x * s + rnd(0.7), 0.7 + speed * 0.045 * Math.random() + env.puddles, vel.z * s + rnd(0.7), 0.16, 0.8 + speed * 0.03, 0.55 + Math.random() * 0.5,
          0.62, 0.66, 0.7, 0.12 + 0.12 * wet, w.cy, 1.8, 1.2, rnd(0.6))
      }
    }
    const smoke = slide * (1 - 0.85 * wet) * Math.min(1.2, w.load / 3500)
    if (smoke > 2.2) for (let k = e.wheel[i].take(Math.min(30, smoke * 2.4) * detail, dt); k > 0; k--) {
      const roll = Math.sign(w.omega * radius - v.speed) || 0
      soft.spawn(Fx.Smoke, w.cx + rnd(0.09), w.cy + 0.07, w.cz + rnd(0.09), vel.x * 0.28 - _fwd.x * roll * slide * 0.12 + rnd(0.45), 0.25 + Math.random() * 0.6, vel.z * 0.28 - _fwd.z * roll * slide * 0.12 + rnd(0.45),
        0.2, 1.3 + Math.random() * 1.2 + smoke * 0.05, 1.3 + Math.random() * 1.5, 0.62, 0.63, 0.66, Math.min(0.3, 0.05 + smoke * 0.017), w.cy, 1.5, -0.28, rnd(0.7))
    }
  }
  if (dist > 130) return

  const d = v.damage, a = vis.asset
  const front = v.spec.engine.layout === 'I4' || v.spec.engine.layout === 'I6D'
  if (d.radiator < 0.55 && v.engineOn) {
    const k = (0.55 - d.radiator) / 0.55
    for (let n = e.steam.take((6 + 22 * k) * detail, dt); n > 0; n--) {
      vis.group.localToWorld(_p.set(rnd(a.max.x * 0.45), a.max.y * 0.45, a.max.z - 0.35 - Math.random() * 0.3))
      soft.spawn(Fx.Smoke, _p.x, _p.y, _p.z, vel.x * 0.75 + rnd(0.3), 0.9 + Math.random() * 0.8, vel.z * 0.75 + rnd(0.3), 0.12, 0.8 + Math.random() * 0.7, 0.9 + Math.random() * 0.9, 0.62, 0.63, 0.65, 0.07 + 0.1 * k, _p.y - 0.6, 2.2, -0.9, rnd(1))
    }
  }
  if (d.engine < 0.45 || d.onFire) {
    const k = d.onFire ? 1 : (0.45 - d.engine) / 0.45, z = front ? a.max.z - 0.9 : a.min.z + 0.9
    for (let n = e.smoke.take((4 + 16 * k) * detail * (v.engineOn || d.onFire || d.engine <= 0 ? 1 : 0.3), dt); n > 0; n--) {
      vis.group.localToWorld(_p.set(rnd(a.max.x * 0.4), a.max.y * 0.62 + (d.onFire ? 0.5 : 0), z + rnd(0.3)))
      const dark = 0.42 - 0.38 * k
      soft.spawn(Fx.Smoke, _p.x, _p.y, _p.z, vel.x * 0.7 + rnd(0.25), 1 + Math.random() * 0.9, vel.z * 0.7 + rnd(0.25), 0.2, 1.3 + Math.random() * 1.3 * (0.6 + k), 1.8 + Math.random() * 1.8, dark, dark, dark * 1.03, d.onFire ? 0.26 : 0.14 + 0.24 * k, _p.y - 1, 1.3, -1.1, rnd(0.6))
    }
    if (d.onFire) for (let n = e.fire.take(80 * detail, dt); n > 0; n--) {
      vis.group.localToWorld(_p.set(rnd(a.max.x * 0.45), a.max.y * 0.55, z + rnd(0.45)))
      soft.spawn(Fx.Flame, _p.x, _p.y, _p.z, vel.x * 0.85 + rnd(0.3), 0.7 + Math.random() * 1.1, vel.z * 0.85 + rnd(0.3), 0.26 + Math.random() * 0.24, 0.12, 0.35 + Math.random() * 0.4, 4.6, 2.9, 1.5, 1, _p.y - 1, 1.2, -2.6, rnd(2))
    }
  }
  if (e.flame > 0) {
    e.flame -= dt
    for (const x of a.exhausts) for (let k = 0; k < 2; k++) {
      vis.group.localToWorld(_p.copy(x)); const s = 2 + Math.random() * 3
      soft.spawn(Fx.Flame, _p.x, _p.y, _p.z, vel.x - _fwd.x * s, vel.y + rnd(0.3), vel.z - _fwd.z * s, 0.07, 0.17 + Math.random() * 0.08, 0.05 + Math.random() * 0.06, 9, 8, 9, 1, _p.y - 1, 0, 0, rnd(3))
    }
  }
}

/** One contact's worth of sparks, dust and bits. s = sliding direction (world, unit). */
export function emitContact(soft: ParticlePool, hard: ParticlePool, x: number, y: number, z: number, nx: number, ny: number, nz: number, sx: number, sy: number, sz: number, tangential: number, closing: number, material: string | undefined, vx: number, vz: number, ground: number, near: number) {
  const stone = material === 'concrete' || material === 'stone' || material === 'ground', metal = material === 'metal' || stone, wet = runtime.env.wetness
  if (metal) {
    const n = Math.min(46, tangential * 1.5 + Math.max(0, closing - 2) * 2.2) * near * (material === 'metal' ? 1.25 : 1)
    for (let k = 0; k < n; k++) {
      const s = 0.35 + Math.random() * 0.75, f = 0.8 + Math.random() * 2.6 + closing * 0.18
      hard.spawn(Fx.Spark, x + rnd(0.12), y + rnd(0.1), z + rnd(0.12), sx * tangential * s + nx * f + rnd(1.8 + closing * 0.2), sy * tangential * s + ny * f + Math.random() * 2.8, sz * tangential * s + nz * f + rnd(1.8 + closing * 0.2), 0.0045, 0.002, 0.25 + Math.random() * 0.75, 11, 11, 11, 1, ground, 0.9, 9.8, 0.013)
    }
  }
  if (stone || closing > 5) for (let k = Math.min(8, 1 + closing * 0.4 + tangential * 0.06) * near; k > 0; k--) {
    const g = stone ? 0.5 : 0.42
    soft.spawn(Fx.Smoke, x + rnd(0.25), y + rnd(0.2), z + rnd(0.25), vx * 0.3 + nx * 1.2 + rnd(1.2), 0.3 + Math.random() * 1.2, vz * 0.3 + nz * 1.2 + rnd(1.2), 0.25, 1 + Math.random() * (0.7 + closing * 0.08), 0.9 + Math.random() * 1.4, g, g * 0.96, g * 0.9, (0.07 + Math.min(0.16, closing * 0.01)) * (1 - 0.7 * wet), ground, 2, 0.05, rnd(0.7))
  }
  if (closing > 4) for (let k = Math.min(34, closing * 1.6) * near; k > 0; k--) {
    const s = 0.006 + Math.random() * 0.018, c = Math.random() < 0.5 ? 0.03 : 0.35
    hard.spawn(Fx.Chip, x + rnd(0.3), y + rnd(0.2), z + rnd(0.3), vx * 0.5 + nx * 2 + rnd(closing * 0.35), 1 + Math.random() * (1.5 + closing * 0.16), vz * 0.5 + nz * 2 + rnd(closing * 0.35), s, s, 2.5 + Math.random() * 2, c, c, c, 1, ground, 0.25, 9.8, rnd(16))
  }
}
