import { Euler, Vector3 } from 'three'
import { clamp } from '@/core/rng'
import type { Pose } from './pose'
import { Spring } from './spring'

/** Debug fly camera: drag to look, WASD to move, Q/E down/up, Shift faster. */
const held = new Set<string>()
const e = new Euler(0, 0, 0, 'YXZ'), move = new Vector3()
const vx = new Spring(), vy = new Spring(), vz = new Spring()

export function attachFree(): () => void {
  const down = (k: KeyboardEvent) => { held.add(k.code) }, up = (k: KeyboardEvent) => { held.delete(k.code) }
  const drag = (m: PointerEvent) => { if (m.buttons & 1) { e.y -= m.movementX * 0.0032; e.x = clamp(e.x - m.movementY * 0.0032, -1.5, 1.5) } }
  addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('pointermove', drag)
  return () => { held.clear(); removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('pointermove', drag) }
}
export function snapFree(from: Pose) { e.setFromQuaternion(from.quat, 'YXZ'); e.z = 0; vx.reset(0); vy.reset(0); vz.reset(0) }
const axis = (p: string, n: string) => (held.has(p) ? 1 : 0) - (held.has(n) ? 1 : 0)

export function free(out: Pose, dt: number) {
  const s = held.has('ShiftLeft') ? 70 : 14
  vx.step(axis('KeyD', 'KeyA') * s, 9, dt); vy.step(axis('KeyE', 'KeyQ') * s, 9, dt); vz.step(axis('KeyS', 'KeyW') * s, 9, dt)
  out.quat.setFromEuler(e)
  move.set(vx.x * dt, vy.x * dt, vz.x * dt).applyQuaternion(out.quat)
  out.pos.add(move); out.fov = 55; out.near = 0.1
}
