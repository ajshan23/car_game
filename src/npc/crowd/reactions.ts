/**
 * Turns what happens in the race into the few uniforms the crowd shader reads, and into `crowd:react` for the sound.
 * No per-spectator work: 11,000 people react to six cars and six events.
 */
import * as THREE from 'three'
import { clamp, damp } from '@/core/rng'
import type { CollisionEvent, GameEvents } from '@/core/events'
import type { Phase, VehicleState } from '@/core/types'
import type { Site } from './plan'

export const KIND_CHEER = 0, KIND_GASP = 1, KIND_WAVE = 2
const SLOTS = 6
type Emit = (e: GameEvents['crowd:react']) => void

export class CrowdReactions {
  readonly uniforms = {
    uCars: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4()) },
    uCarW: { value: new Float32Array(SLOTS) },
    uEv: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4(0, 0, -1e3, 0)) },
    uEvK: { value: Array.from({ length: SLOTS }, () => new THREE.Vector2(0, 1)) },
    uMood: { value: new THREE.Vector4(0, 0, -1e4, 0) },
  }
  private sites: readonly Site[] = []
  private siteCd = new Float32Array(0)
  private readonly slotId: string[] = Array(SLOTS).fill('')
  private readonly lastHit = new Map<string, number>()
  private stoppedFor = 0
  private waveIn = 25
  private waveX = -1e4
  private time = 0

  constructor(private readonly emit: Emit, private readonly rnd: () => number = Math.random) {}

  setSites(sites: readonly Site[]) { this.sites = sites; this.siteCd = new Float32Array(sites.length) }

  /** Shock or joy at a place; the oldest slot is reused. level 0..1 */
  react(kind: number, x: number, z: number, level: number, duration: number) {
    const ev = this.uniforms.uEv.value, u = this.uniforms.uEvK.value
    let i = 0
    for (let k = 1; k < SLOTS; k++) if (ev[k].z < ev[i].z) i = k
    ev[i].set(x, z, this.time, level); u[i].set(kind, duration)
    const name = kind === KIND_CHEER ? 'cheer' : kind === KIND_GASP ? 'gasp' : 'wave'
    const near = this.nearest(x, z)
    if (near && near.d < 70 + 80 * level) this.emit({ x: near.site.x, z: near.site.z, kind: name, level: clamp(level * (0.5 + near.site.size * 0.5), 0.05, 1) })
  }
  private nearest(x: number, z: number) {
    let best: Site | null = null, d = Infinity
    for (const s of this.sites) { const e = Math.max(0, Math.hypot(s.x - x, s.z - z) - s.r); if (e < d) { d = e; best = s } }
    return best ? { site: best, d } : null
  }

  onCollision(e: CollisionEvent, vehicles: ReadonlyMap<string, VehicleState>) {
    const v = vehicles.get(e.vehicleId)
    if (!v || v.kind === 'traffic' || e.other === 'ground' || e.closing < 4.5) return
    if (this.time - (this.lastHit.get(e.vehicleId) ?? -9) < 1.4) return
    this.lastHit.set(e.vehicleId, this.time)
    this.react(KIND_GASP, e.x, e.z, clamp((e.closing - 3) / 16, 0.15, 1), 2.6 + Math.min(3, e.closing * 0.12))
  }

  update(dt: number, time: number, vehicles: ReadonlyMap<string, VehicleState>, playerId: string, phase: Phase) {
    this.time = time
    const { uCars, uCarW, uMood } = this.uniforms
    // Slots stick to a car so attention never jumps between two of them.
    for (const v of vehicles.values()) {
      if (v.kind === 'traffic' || this.slotId.includes(v.id)) continue
      const free = this.slotId.findIndex((id, i) => id === '' && uCarW.value[i] < 0.02)
      if (free >= 0) this.slotId[free] = v.id
    }
    for (let i = 0; i < SLOTS; i++) {
      const v = this.slotId[i] ? vehicles.get(this.slotId[i]) : undefined
      if (!v) { uCarW.value[i] = damp(uCarW.value[i], 0, 3, dt); if (uCarW.value[i] < 0.02) { uCarW.value[i] = 0; this.slotId[i] = '' } continue }
      uCars.value[i].set(v.position.x, v.position.z, v.velocity.x, v.velocity.z)
      const w = (v.id === playerId ? 1 : 0.82) * clamp(0.3 + Math.hypot(v.velocity.x, v.velocity.z) / 38, 0, 1)
      uCarW.value[i] = damp(uCarW.value[i], w, 4, dt)
    }

    const base = phase === 'grid' ? 0.42 : phase === 'finished' ? 0.75 : phase === 'racing' ? 0.12 : 0.06
    const up = phase === 'grid' ? 0.55 : phase === 'finished' ? 0.85 : phase === 'racing' ? 0.1 : 0.03
    uMood.value.x = damp(uMood.value.x, base, 0.8, dt); uMood.value.y = damp(uMood.value.y, up, 0.6, dt)

    // the roar as cars go by, once per passing pack and place
    let nearStand = false
    for (let s = 0; s < this.sites.length; s++) {
      const q = this.sites[s]
      this.siteCd[s] -= dt
      let e = 0
      for (let i = 0; i < SLOTS; i++) if (uCarW.value[i] > 0.05) {
        const d = Math.hypot(uCars.value[i].x - q.x, uCars.value[i].y - q.z)
        if (d < 150 && q.size > 0.5) nearStand = true
        e = Math.max(e, uCarW.value[i] * clamp(1 - (d - q.r) / 45, 0, 1))
      }
      if (e > 0.4 && this.siteCd[s] <= 0) { this.siteCd[s] = 2.4 + this.rnd(); this.emit({ x: q.x, z: q.z, kind: 'cheer', level: clamp(e * (0.35 + 0.65 * Math.min(1, q.size)), 0.05, 1) }) }
    }

    // a car stopped in front of the crowd gets waved at
    const me = vehicles.get(playerId)
    if (me && Math.abs(me.speed) < 1 && phase !== 'grid') {
      this.stoppedFor += dt
      if (this.stoppedFor > 1.6) { this.stoppedFor = -5; const n = this.nearest(me.position.x, me.position.z); if (n && n.d < 45) this.react(KIND_WAVE, me.position.x, me.position.z, 0.35, 4.5) }
    } else this.stoppedFor = Math.min(this.stoppedFor, 0)

    // Mexican wave down the start straight while nothing is going on
    if (this.waveX > -1e3) {
      this.waveX += dt * 17
      if (this.waveX > 260) { this.waveX = -1e4; uMood.value.w = 0; this.waveIn = 40 + this.rnd() * 45 } else uMood.value.w = clamp((this.waveX + 175) / 20, 0, 1)
    } else if (!nearStand && phase !== 'roaming' && (this.waveIn -= dt) <= 0) this.waveX = -175
    uMood.value.z = this.waveX
  }
  /** Bench and tests. */
  startWave() { this.waveX = -175 }
}
