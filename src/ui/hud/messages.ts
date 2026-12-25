import { touch } from '@/core/device'
import type { VehicleState } from '@/core/types'

export type Tone = 'info' | 'warn' | 'stop' | 'good'
const CORNER = ['Front left', 'Front right', 'Rear left', 'Rear right']

/** The one thing worth saying about the state of the car right now, most urgent first; null when all is well. */
export function carTrouble(v: VehicleState): { text: string; tone: Tone } | null {
  const d = v.damage
  if (d.onFire) return FIRE
  for (let i = 0; i < 4; i++) if (d.wheelOff[i]) return OFF[i]
  for (let i = 0; i < 4; i++) if (d.blown[i]) return BLOWN[i]
  if (d.engine <= 0.02) return DEAD
  if (v.coolantTemp > 118) return HOT
  if (d.engine < 0.4) return WEAK
  for (let i = 0; i < 4; i++) if (v.wheels[i].tyreTemp > 132) return TYRE_HOT
  return null
}
const FIRE = { text: 'Fire. Stop the car', tone: 'stop' } as const
const DEAD = { text: touch ? 'Engine failed. Tap the arrow, top right, to go on' : 'Engine failed. Press R to go on', tone: 'stop' } as const
const HOT = { text: 'Engine overheating. Ease off', tone: 'warn' } as const
const WEAK = { text: 'Engine losing power', tone: 'warn' } as const
const TYRE_HOT = { text: 'Tyres overheating', tone: 'warn' } as const
const OFF = CORNER.map((c) => ({ text: `${c} wheel lost`, tone: 'stop' as const })), BLOWN = CORNER.map((c) => ({ text: `${c} tyre blown`, tone: 'stop' as const }))

/** Asks for a lower gear when the engine is labouring under a full throttle. */
let lug = 0
export function shiftPrompt(v: VehicleState, up: boolean, dt: number): 0 | 1 | -1 {
  if (v.transmission === 'auto' || v.gear < 1 || v.shifting > 0) { lug = 0; return 0 }
  if (up) return 1
  lug = v.gear > 1 && v.rpm < v.spec.engine.redline * 0.3 && v.controls.throttle > 0.6 && v.controls.clutch < 0.2 ? lug + dt : 0
  return lug > 0.5 ? -1 : 0
}
