import { clamp, damp, smoothstep } from '@/core/rng'
import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { VehicleState } from '@/core/types'
import { dopplerRatio } from './acoustics'
import { Tap, type Glide, type Graph } from './graph'

/**
 * The listener is the camera. Panners receive directions in camera space, so the Web Audio listener itself never moves
 * and a source needs updating only when its bearing changes.
 */
export const ear = {
  x: 0, y: 0, z: 0,
  fx: 0, fy: 0, fz: 1,
  rx: -1, rz: 0,
  ux: 0, uy: 1, uz: 0,
  vx: 0, vy: 0, vz: 0,
  /** 1 when the camera rides with the player's car, 0 when it watches from elsewhere */
  attached: 0,
  /** 1 inside the cabin */
  cabin: 0,
  /** 1 on the bonnet, out in the airstream */
  hood: 0,
  /** playback rate of the world: below 1 in slow motion */
  rate: 1,
}

export function updateEar(dt: number, player: VehicleState | undefined) {
  const c = runtime.camera, e = ear, mode = useGame.getState().cameraMode
  e.x = c.position.x; e.y = c.position.y; e.z = c.position.z
  e.fx = c.forward.x; e.fy = c.forward.y; e.fz = c.forward.z
  const l = Math.hypot(e.fx, e.fz) || 1
  e.rx = -e.fz / l; e.rz = e.fx / l
  e.ux = -e.rz * e.fy; e.uy = e.rz * e.fx - e.rx * e.fz; e.uz = e.rx * e.fy
  // the camera rig measures against wall time; sources move in simulated time
  const k = 1 / Math.max(0.05, clock.scale)
  e.vx = c.velocity.x * k; e.vy = c.velocity.y * k; e.vz = c.velocity.z * k
  const d = player ? Math.hypot(e.x - player.position.x, e.y - player.position.y, e.z - player.position.z) : Infinity
  // judged by distance, not by camera mode alone: cutscenes and replays fly around the car whatever mode is selected
  e.attached = damp(e.attached, d < 14 && mode !== 'cinematic' && mode !== 'free' ? 1 : 0, 14, dt)
  e.cabin = damp(e.cabin, d < 2.6 && mode === 'cockpit' ? 1 : 0, 18, dt)
  e.hood = damp(e.hood, d < 3.5 && mode === 'hood' ? 1 : 0, 18, dt)
  e.rate = clock.scale >= 1 ? 1 : 0.42 + 0.58 * clock.scale
}

/** A panner fed with a camera-space direction. Loudness is ours: `rolloffFactor` is zero. */
export class Placed {
  readonly node: PannerNode
  /** starts disconnected */
  readonly tap: Tap
  private px: Glide
  private py: Glide
  private pz: Glide
  constructor(g: Graph, model: PanningModelType, to: AudioNode) {
    const n = this.node = g.ctx.createPanner()
    n.panningModel = model; n.distanceModel = 'linear'; n.rolloffFactor = 0
    n.positionX.value = 0; n.positionY.value = 0; n.positionZ.value = -1
    this.px = g.glide(n.positionX, 0.02, 0.006); this.py = g.glide(n.positionY, 0.02, 0.012); this.pz = g.glide(n.positionZ, 0.02, 0.006)
    // stepping once per 128 samples is smooth enough and spares the panner a per-sample path
    n.positionX.automationRate = n.positionY.automationRate = n.positionZ.automationRate = 'k-rate'
    this.tap = new Tap(n, to)
  }
  /** returns the distance in metres */
  at(x: number, y: number, z: number, jump = false): number {
    const e = ear, dx = x - e.x, dy = y - e.y, dz = z - e.z, d = Math.hypot(dx, dy, dz)
    let a = dx * e.rx + dz * e.rz, b = dx * e.ux + dy * e.uy + dz * e.uz, c = -(dx * e.fx + dy * e.fy + dz * e.fz)
    // Very close sources wrap around the head: pull them towards the middle instead of letting them flip sides.
    const near = 1 - smoothstep(0.5, 6, d), l = Math.max(d, 0.3)
    a = (a / l) * (1 - 0.7 * near); b = (b / l) * (1 - 0.7 * near); c = (c / l) * (1 - near) - near
    if (jump) { this.px.at(a); this.py.at(b); this.pz.at(c) } else { this.px.to(a); this.py.to(b); this.pz.to(c) }
    return d
  }
}

export const hearDoppler = (v: VehicleState) =>
  dopplerRatio(ear.x - v.position.x, ear.y - v.position.y, ear.z - v.position.z, v.velocity.x, v.velocity.y, v.velocity.z, ear.vx, ear.vy, ear.vz)

/** cosine between the car's nose and the direction to the listener: 1 in front of it, -1 behind the exhausts */
export function facing(v: VehicleState): number {
  const q = v.quaternion, fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y)
  const dx = ear.x - v.position.x, dz = ear.z - v.position.z
  return clamp((fx * dx + fz * dz) / (Math.hypot(dx, dz) + 0.5), -1, 1)
}
