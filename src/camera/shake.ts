import { Quaternion, Euler, Vector3 } from 'three'
import type { Pose } from './pose'
import type { VehicleState } from '@/core/types'
import { clamp, damp } from '@/core/rng'

/**
 * Shake is a function of time, not of random numbers per frame, so it looks the same at 30 and 144 fps.
 * Impacts add `trauma`, which decays; the road adds a continuous rumble.
 */
let trauma = 0, rumble = 0, t = 0
const e = new Euler(0, 0, 0, 'YXZ'), q = new Quaternion(), off = new Vector3()
/** Sum of incommensurate sines in [-1, 1]; smooth, never visibly repeats. */
const wave = (x: number, seed: number) => (Math.sin(x + seed) + Math.sin(x * 1.73 + seed * 2.1) * 0.7 + Math.sin(x * 2.91 + seed * 4.7) * 0.4) / 2.1

export const addTrauma = (a: number) => { trauma = Math.min(1, trauma + a) }
export const resetShake = () => { trauma = 0; rumble = 0 }

export function applyShake(pose: Pose, car: VehicleState | undefined, dt: number, scale: number) {
  t += dt
  trauma = Math.max(0, trauma - dt * 1.25)
  let want = 0
  if (car) {
    const v = Math.abs(car.speed)
    for (const w of car.wheels) {
      if (!w.onGround) continue
      if (w.surface === 'kerb') want += 0.3 * clamp(v / 25, 0, 1)
      else if (w.surface === 'grass' || w.surface === 'gravel' || w.surface === 'sand') want += 0.17 * clamp(v / 18, 0, 1)
    }
    want += 0.16 * clamp((v - 45) / 45, 0, 1)
  }
  rumble = damp(rumble, Math.min(want, 0.75), 14, dt)
  const hit = trauma * trauma * scale, road = rumble * scale
  if (hit + road < 1e-4) return
  const slow = t * 21, fast = t * 62
  e.set(
    wave(slow, 1.1) * hit * 0.05 + wave(fast, 3.3) * road * 0.0042,
    wave(slow, 5.2) * hit * 0.04 + wave(fast, 7.9) * road * 0.0022,
    wave(slow, 9.4) * hit * 0.06 + wave(fast, 2.6) * road * 0.003,
  )
  off.set(wave(slow, 12.7) * hit * 0.12, wave(slow, 15.1) * hit * 0.1 + wave(fast, 4.4) * road * 0.012, 0).applyQuaternion(pose.quat)
  pose.pos.add(off)
  pose.quat.multiply(q.setFromEuler(e))
}
