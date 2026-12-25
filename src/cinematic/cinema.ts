import { Vector3 } from 'three'
import { aim, type Pose } from '@/camera/pose'
import { view } from '@/camera/view'
import { runtime } from '@/core/runtime'
import type { VehicleState } from '@/core/types'
import { surfaceHeight } from '@/world/layout'
import type { Cue, Key, Sequence, Shot, Space } from './shots'
import { ease, sample } from './spline'
import { heroCar, lapCar } from './stage'

/** Plays a shot list. Knows nothing about menus: whoever starts a sequence hears about cues and the end through callbacks. */
let seq: Sequence | null = null
let index = 0, t = 0, cueIndex = 0, times: number[] = []
let onCue: ((c: Cue) => void) | undefined, onEnd: (() => void) | undefined
let cut = false

const carIn = (s: Space): VehicleState | undefined => (s === 'hero' ? heroCar() : s === 'pass' ? lapCar() : runtime.player)
const eye = new Vector3(), look = new Vector3()

function enter(i: number) { index = i; t = 0; cueIndex = 0; cut = true; times = seq!.shots[i].keys.map((k) => k.t) }

export const cinema = {
  get active() { return seq !== null },
  get id() { return seq?.id ?? '' },
  get shot() { return seq?.shots[index].id ?? '' },
  /** seconds to blend out of the last frame */
  settle: 0,
  play(s: Sequence, handlers: { onCue?: (c: Cue) => void; onEnd?: () => void } = {}) {
    seq = s; onCue = handlers.onCue; onEnd = handlers.onEnd
    enter(0)
  },
  stop() { seq = null; onCue = onEnd = undefined },
  /** true once after every hard cut, so the rig can reset velocity */
  takeCut() { const c = cut; cut = false; return c },
  /** Advances by dt and writes the pose. Returns the current shot, or null when there is nothing to show. */
  update(out: Pose, dt: number): Shot | null {
    if (!seq) return null
    t += dt
    let shot = seq.shots[index]
    for (; shot.cues && cueIndex < shot.cues.length && shot.cues[cueIndex].t <= t; cueIndex++) onCue?.(shot.cues[cueIndex].cue)
    if (!seq) return null
    if (t >= shot.dur) {
      if (index + 1 < seq.shots.length) { const over = t - shot.dur; enter(index + 1); t = over }
      else if (seq.loop) { const over = t - shot.dur; const single = seq.shots.length === 1; enter(0); t = over; if (single) cut = false }
      else { const end = onEnd; this.settle = seq.settle ?? 0; writePose(out, shot, shot.dur); this.stop(); end?.(); return shot }
      shot = seq.shots[index]
    }
    return writePose(out, shot, t) ? shot : null
  },
}

function toWorld(v: Vector3, space: Space): boolean {
  if (space === 'world') return true
  const c = carIn(space)
  if (!c) return false
  v.applyQuaternion(c.quaternion).add(c.position)
  return true
}
let keys: Key[] = [], axis: 0 | 1 | 2 = 0
const px = (i: number) => keys[i].p[axis], lx = (i: number) => keys[i].look[axis], fv = (i: number) => keys[i].fov ?? 45, bk = (i: number) => keys[i].bank ?? 0
function writePose(out: Pose, shot: Shot, at: number): boolean {
  keys = shot.keys
  const u = ease(shot.ease ?? 'linear', Math.min(1, at / shot.dur)) * shot.dur
  axis = 0; eye.x = sample(times, px, u); look.x = sample(times, lx, u)
  axis = 1; eye.y = sample(times, px, u); look.y = sample(times, lx, u)
  axis = 2; eye.z = sample(times, px, u); look.z = sample(times, lx, u)
  if (!toWorld(eye, shot.space) || !toWorld(look, shot.lookSpace ?? shot.space)) return false
  const floor = surfaceHeight(eye.x, eye.z) + 0.18
  if (eye.y < floor) eye.y = floor
  out.pos.copy(eye)
  out.fov = sample(times, fv, u); out.near = 0.08
  aim(out, look, sample(times, bk, u))
  const subject = carIn(shot.lookSpace ?? shot.space), focus = shot.focus ?? ((shot.lookSpace ?? shot.space) === 'world' ? 'middle' : 'look')
  // the near side of the car, not its middle, is what the eye rests on
  view.focus = focus === 'middle' ? 0 : focus === 'car' && subject ? Math.max(0.5, eye.distanceTo(subject.position)) : eye.distanceTo(look)
  return true
}
