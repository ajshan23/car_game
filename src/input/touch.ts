import { clamp, lerp } from '@/core/rng'
import type { Action } from './bindings'

/** What the thumbs on the glass are doing. The on-screen controls write it when a finger moves, PlayerInput reads it in its input phase. */
export const thumbs = {
  /** −1 right .. 1 left, as everywhere in the steering */
  steer: 0,
  /** a thumb rests on the pad, also when it is in the middle */
  steering: false,
  throttle: 0, brake: 0,
  handbrake: false, clutch: false,
  /** buttons tapped since the last frame */
  taps: [] as Action[],
}
export function letGo() { thumbs.steer = thumbs.throttle = thumbs.brake = 0; thumbs.steering = thumbs.handbrake = thumbs.clutch = false; thumbs.taps.length = 0 }

/** CSS pixels from the middle of the pad to full lock. */
const TRAVEL = 70
/** Room for a thumb that landed `x` pixels from the edge of the glass: less than usual when it cannot go that far. */
export const roomLeft = (x: number) => clamp(x - 12, 36, TRAVEL)
/** Where the middle of the pad is now. It is dragged along behind a thumb that runs past full lock, so the way back counts at once. */
export const padMiddle = (middle: number, x: number, left: number) => clamp(middle, x - TRAVEL, x + left)
export const steerAt = (dx: number, left: number) => -dx / (dx < 0 ? left : TRAVEL)

/** What a plain press is worth: all the power there is, or a firm brake. */
export const PRESS = { throttle: 1, brake: 0.8 } as const
const LEAST = 0.12, ROLL = 6
/**
 * From where the thumb landed, up to the top edge of the pedal is the rest of the travel and down to the bottom edge eases off.
 * A thumb rolls a few pixels without meaning to; those do nothing.
 */
export function pedalAt(y: number, landed: number, top: number, bottom: number, press: number): number {
  const up = landed - y, moved = Math.max(0, Math.abs(up) - ROLL), room = Math.max(24, (up > 0 ? landed - top : bottom - landed) - ROLL)
  return lerp(press, up > 0 ? 1 : LEAST, Math.min(1, moved / room))
}
