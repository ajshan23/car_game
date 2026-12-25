import { clock } from '@/core/loop'
import { clamp, smoothstep } from '@/core/rng'

/** The slow-motion moment after a heavy hit. Runs on wall time, so it always ends. */
const HOLD = 0.75, RECOVER = 0.9, COOLDOWN = 9, SLOWEST = 0.22
let at = -Infinity, side = 1, strength = 0

export function crashMoment(deltaV: number, swingSide: number) {
  if (clock.real - at < COOLDOWN || deltaV < 7.5) return
  at = clock.real; side = swingSide; strength = clamp((deltaV - 5) / 12, 0.4, 1)
}
export const cancelCrash = () => { if (clock.real - at < HOLD + RECOVER) clock.scale = 1; at = -Infinity }

/** Drives clock.scale while active and returns how far into the moment we are, 0..1. */
export function updateCrash(): number {
  const t = clock.real - at
  if (t > HOLD + RECOVER + 0.2) return 0
  const depth = t < HOLD ? smoothstep(0, 0.06, t) : 1 - smoothstep(HOLD, HOLD + RECOVER, t)
  clock.scale = 1 - depth * (1 - SLOWEST) * (0.55 + 0.45 * strength)
  return depth * strength
}
export const crashSide = () => side
