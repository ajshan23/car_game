import type { CarId, GameMode, WeatherPreset, WheelIndex } from './types'

export interface CollisionEvent {
  vehicleId: string
  other: 'vehicle' | 'static' | 'prop' | 'ground' | 'barrier'
  otherId?: string
  otherMaterial?: 'concrete' | 'glass' | 'metal' | 'wood' | 'stone' | 'ground'
  /** world contact point */
  x: number; y: number; z: number
  /** world normal pointing INTO this vehicle */
  nx: number; ny: number; nz: number
  /** N·s absorbed this contact (normal) */
  impulse: number
  /** closing speed along the normal, m/s */
  closing: number
  /** sliding speed tangential to the contact, m/s (scrapes, sparks) */
  tangential: number
  /** unit direction this vehicle slides along the other surface; zero when it does not */
  tx: number; ty: number; tz: number
  /** dissipated energy in J, impulse·closing/2 */
  energy: number
}

export interface GameEvents {
  'session:start': { mode: GameMode; carId: CarId; paint: string }
  'session:end': Record<string, never>
  collision: CollisionEvent
  'shift': { vehicleId: string; from: number; to: number; missed: boolean }
  'grind': { vehicleId: string }
  'stall': { vehicleId: string }
  'ignition': { vehicleId: string; on: boolean }
  'backfire': { vehicleId: string }
  'glass:break': { vehicleId: string; part: string; x: number; y: number; z: number }
  'part:detach': { vehicleId: string; part: string; x: number; y: number; z: number }
  'tyre:blow': { vehicleId: string; wheel: WheelIndex }
  'prop:hit': { id: number; kind: string; x: number; y: number; z: number; impulse: number }
  'race:countdown': { n: number }
  'race:go': Record<string, never>
  'race:lap': { vehicleId: string; lap: number; time: number; best: boolean }
  'race:finish': { vehicleId: string; position: number }
  'race:overtake': { vehicleId: string; position: number }
  /** the player overtook a car on the highway; `gap` is the air between the two in metres, `combo` the multiplier already applied to `points` */
  'highway:pass': { vehicleId: string; gap: number; close: boolean; points: number; combo: number; x: number; y: number; z: number }
  /** a crash ended a streak worth having */
  'highway:bust': { combo: number }
  /** the car is finished, and with it the run */
  'highway:over': { score: number; record: boolean }
  'npc:nearmiss': { x: number; y: number; z: number; speed: number }
  'npc:scream': { x: number; y: number; z: number }
  'npc:horn': { x: number; y: number; z: number; vehicleId: string }
  /** level 0..1 how excited the crowd near this point is */
  'crowd:react': { x: number; z: number; kind: 'cheer' | 'gasp' | 'wave'; level: number }
  'lightning': { distance: number; intensity: number }
  'weather': { preset: WeatherPreset }
  'camera:shake': { amount: number }
  'splash': { x: number; y: number; z: number; speed: number }
  'ui:click': Record<string, never>
  'ui:hover': Record<string, never>
  'vehicle:reset': { vehicleId: string }
  /** the damage record was replaced by a fresh one */
  'vehicle:repair': { vehicleId: string }
  /** the car moved before the green light; `penalty` seconds were added */
  'race:falsestart': { vehicleId: string; penalty: number }
}

type Handler<T> = (e: T) => void
const map = new Map<string, Set<Handler<any>>>()

/** Synchronous typed bus. `on` returns an unsubscribe function. */
export const events = {
  on<K extends keyof GameEvents>(k: K, fn: Handler<GameEvents[K]>): () => void {
    let s = map.get(k)
    if (!s) map.set(k, (s = new Set()))
    s.add(fn)
    return () => void s!.delete(fn)
  },
  emit<K extends keyof GameEvents>(k: K, e: GameEvents[K]): void {
    const s = map.get(k)
    if (s) for (const fn of s) fn(e)
  },
}
