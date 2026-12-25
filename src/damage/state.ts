import type { DamageState } from '@/core/types'
export const createDamage = (): DamageState => ({
  engine: 1, gearbox: 1, radiator: 1, steering: 1, aero: 1, body: 1, toe: [0, 0, 0, 0], camber: [0, 0, 0, 0],
  blown: [false, false, false, false], wheelOff: [false, false, false, false], detached: [], brokenGlass: [], onFire: false,
})
