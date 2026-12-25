/** The invented people behind the rival cars, and how a grid is put together from them. */
import { SUPERCARS, SUPERCAR_IDS } from '@/cars/specs'
import type { CarId, SuperCarId } from '@/core/types'
import type { mulberry32 } from '@/core/rng'

export interface Personality {
  name: string
  /** share of the car's limit this driver uses, as a speed factor */
  pace: number
  /** 0 waits for a clear gap, 1 dives into half of one */
  aggression: number
  /** 1 repeats every lap to the metre */
  consistency: number
  /** resistance to mistakes with someone in the mirrors */
  composure: number
  /** seconds from green light to throttle */
  reaction: number
}

export const DRIVERS: Personality[] = [
  { name: 'Kaja Lindqvist', pace: 0.995, aggression: 0.55, consistency: 0.95, composure: 0.95, reaction: 0.19 },
  { name: 'Ivo Marchetti', pace: 0.985, aggression: 0.95, consistency: 0.7, composure: 0.6, reaction: 0.16 },
  { name: 'Ren Asakura', pace: 0.98, aggression: 0.6, consistency: 0.92, composure: 0.85, reaction: 0.21 },
  { name: 'Dara Okonjo', pace: 0.972, aggression: 0.75, consistency: 0.85, composure: 0.8, reaction: 0.22 },
  { name: 'Mateo Quiroga', pace: 0.962, aggression: 0.9, consistency: 0.72, composure: 0.55, reaction: 0.2 },
  { name: 'Hollis Grey', pace: 0.95, aggression: 0.35, consistency: 0.9, composure: 0.75, reaction: 0.27 },
  { name: 'Anouk Verhaal', pace: 0.94, aggression: 0.5, consistency: 0.8, composure: 0.7, reaction: 0.25 },
]

export interface RivalSetup { id: string; carId: SuperCarId; paint: string; driver: Personality }

/** Rivals drive the supercars the player did not pick, in paints that do not repeat. */
export function pickRivals(playerCar: CarId, count: number, rnd: ReturnType<typeof mulberry32>): RivalSetup[] {
  const cars = SUPERCAR_IDS.filter((c) => c !== playerCar)
  const flip = rnd() < 0.5 ? 1 : 0, shift = Math.floor(rnd() * 5)
  const pool = DRIVERS.slice()
  while (pool.length > count) pool.splice(Math.floor(rnd() * pool.length), 1)
  return pool.map((driver, i) => {
    const carId = cars[(i + flip) % cars.length], paints = SUPERCARS[carId].paints
    return { id: `rival-${i}`, carId, driver, paint: paints[(shift + Math.floor(i / cars.length) * 2) % paints.length].color }
  })
}
