import { touch } from '@/core/device'
import { events } from '@/core/events'
import { clamp } from '@/core/rng'
import { runtime } from '@/core/runtime'
import type { VehicleState } from '@/core/types'

interface Actuator { playEffect(type: 'dual-rumble', p: { duration: number; strongMagnitude: number; weakMagnitude: number }): Promise<unknown> }

let quiet = 0
/** The motor in a phone has one strength, so a harder hit is a longer buzz. Scraping along a wall must not keep it running. */
const buzz = (ms: number) => { const now = performance.now(); if (!touch || now < quiet) return; quiet = now + ms + 140; navigator.vibrate?.(ms) }

/** Gamepad vibration: crashes on the heavy motor, tyre slip, kerbs, anti-lock and gear changes on the light one. */
export class Rumble {
  private hit = 0
  private kick = 0
  private wait = 0

  listen(): () => void {
    const off = [
      events.on('collision', (e) => {
        const v = runtime.player
        if (!v || e.vehicleId !== v.id) return
        const hit = clamp(e.impulse / v.spec.mass / 6, 0, 1)
        this.hit = Math.max(this.hit, hit)
        if (hit > 0.06) buzz(Math.round(15 + hit * 65))
      }),
      events.on('shift', (e) => { if (e.vehicleId === runtime.playerId) { this.kick = e.missed ? 0.8 : 0.35; buzz(e.missed ? 30 : 14) } }),
      events.on('grind', (e) => { if (e.vehicleId === runtime.playerId) { this.kick = 0.9; buzz(30) } }),
    ]
    return () => off.forEach((f) => f())
  }

  update(pad: Gamepad | null, v: VehicleState, dt: number) {
    this.hit *= Math.exp(-dt * 7); this.kick *= Math.exp(-dt * 14)
    const motor = (pad as unknown as { vibrationActuator?: Actuator } | null)?.vibrationActuator
    this.wait -= dt
    if (!motor?.playEffect || this.wait > 0) return
    let rough = 0, slide = 0
    for (const w of v.wheels) {
      if (!w.onGround) continue
      if (w.surface === 'kerb') rough += 0.2
      else if (w.surface === 'grass' || w.surface === 'gravel' || w.surface === 'sand') rough += 0.1
      slide = Math.max(slide, w.slip - 0.9)
    }
    const moving = clamp(Math.abs(v.speed) / 14, 0, 1)
    const strong = clamp(this.hit + rough * moving * 0.6, 0, 1), weak = clamp(this.kick + clamp(slide, 0, 1) * 0.45 * moving + rough * moving + (v.absActive ? 0.35 : 0) + (v.limiter ? 0.2 : 0), 0, 1)
    if (strong < 0.03 && weak < 0.03) return
    this.wait = 0.05
    motor.playEffect('dual-rumble', { duration: 90, strongMagnitude: strong, weakMagnitude: weak }).catch(() => { this.wait = 5 })
  }
}
