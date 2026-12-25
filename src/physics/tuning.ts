import type { CarId } from '@/core/types'

/** What the data sheet does not say, fitted so the simulation meets `spec.targets` on the proving ground. */
export interface Tuning {
  /** rpm launch control holds while the clutch slips */
  launchRpm: number
  /** motor-to-wheel reduction of the electric front axle */
  eReduction: number
  /** road grip against the spec's test-bench friction, per axle; the split sets how close to neutral the car corners */
  gripF: number
  gripR: number
}
const DEFAULT: Tuning = { launchRpm: 2200, eReduction: 1, gripF: 1, gripR: 1 }
const CARS: Partial<Record<CarId, Tuning>> = {
  meridian: { launchRpm: 3600, eReduction: 1, gripF: 1.01, gripR: 0.975 },
  fulgor: { launchRpm: 4200, eReduction: 1.8, gripF: 0.975, gripR: 0.94 },
  stahl: { launchRpm: 5200, eReduction: 1, gripF: 0.96, gripR: 0.92 },
}
export const tuningFor = (id: CarId): Tuning => CARS[id] ?? DEFAULT
