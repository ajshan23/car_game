import { INTERSECTIONS } from '@/world/layout'

export type SignalColor = 'red' | 'amber' | 'green' | 'flash'
export type SignalAxis = 'ns' | 'ew'
const GREEN = 11, AMBER = 3, ALL_RED = 1.5
export const SIGNAL_CYCLE = 2 * (GREEN + AMBER + ALL_RED)

/** Pure function of time, so the lamps you see and the lights traffic obeys can never disagree. */
export function signalColor(node: number, axis: SignalAxis, time: number, raceMode = false): SignalColor {
  if (raceMode || !INTERSECTIONS[node]?.signal) return 'flash'
  let t = (time + node * 7.3) % SIGNAL_CYCLE
  if (axis === 'ew') t = (t + SIGNAL_CYCLE / 2) % SIGNAL_CYCLE
  return t < GREEN ? 'green' : t < GREEN + AMBER ? 'amber' : 'red'
}
/** Pedestrians cross the arm on `axis` while that axis is stopped. */
export const canWalkAcross = (node: number, axis: SignalAxis, time: number) => signalColor(node, axis, time) === 'red' && signalColor(node, axis, time + 5) === 'red'
