import { device, touch } from './device'
import { useGame } from './store'
import type { Quality } from './types'

/**
 * How much of the city is built, fixed when it is first asked for because the world is built once per page. The quality setting can
 * change at any time; this cannot. `low` is made for phones and laptops with 4 GB.
 */
export interface Budget {
  /** Models of the racing cars: 218,000 triangles, 70,000, or the 17,500 that otherwise stand in for them at a distance. With 'light' nobody's detailed files are loaded. */
  cars: 'full' | 'mid' | 'light'
  /** the highway in fewer, coarser pieces */
  plainRoad: boolean
  /** share of the audience that turns up */
  crowd: number
  /** woods beyond the fence */
  farTrees: number
  /** pixels a side for one photographed tree, and for one spectator's column */
  treeCell: number; personCell: number
  /** pixels a side of the painted maps of the park and the road markings */
  parkMap: number; paintMap: number
  /** window sills, cornices and other small mouldings */
  trim: boolean
  /** seats in the stands made of two faces */
  plainSeats: boolean
  grass: boolean
  /** detailed engine voices besides the player's, simple ones for traffic, and length of the reverb */
  voices: number; trafficVoices: number; reverb: number
  /** textures transcoded at the same time: each needs its own memory */
  transcoders: number
  /** pictures for the distance drawn per frame while loading, in groups of eight; slices of cloud noise and tiles of sky likewise */
  chores: number; cloudNoise: number; cloudSlices: number; cloudTiles: number
  traffic: number
}
const FULL: Budget = { cars: 'full', plainRoad: false, crowd: 1, farTrees: 5200, treeCell: 256, personCell: 64, parkMap: 4096, paintMap: 2048, trim: true, plainSeats: false, grass: true, voices: 5, trafficVoices: 7, reverb: 1, transcoders: 4, chores: 24, cloudNoise: 128, cloudSlices: 8, cloudTiles: 12, traffic: 1 }
const MEDIUM: Budget = { ...FULL, parkMap: 2048, transcoders: 2, chores: 6, cloudTiles: 6, farTrees: 3600 }
const LIGHT: Budget = { cars: 'light', plainRoad: true, crowd: 0.4, farTrees: 1600, treeCell: 128, personCell: 32, parkMap: 1024, paintMap: 1024, trim: false, plainSeats: true, grass: false, voices: 2, trafficVoices: 3, reverb: 0.5, transcoders: 2, chores: 1, cloudNoise: 64, cloudSlices: 2, cloudTiles: 2, traffic: 0.6 }
const BARE: Budget = { ...LIGHT, crowd: 0.12, farTrees: 0, treeCell: 64, voices: 1, trafficVoices: 1, transcoders: 1, cloudNoise: 32, cloudSlices: 1, cloudTiles: 1, traffic: 0.35 }

/** The same settings on a phone, see ./tier.ts. Memory is what ends a game there, so nothing is built twice as fine as a hand-sized screen can show. */
const PHONE: Budget = { ...LIGHT, cars: 'mid', crowd: 0.6, personCell: 48, farTrees: 2400, parkMap: 2048, trim: true, voices: 3, trafficVoices: 4, chores: 2, traffic: 0.7 }
const STRONG_PHONE: Budget = { ...MEDIUM, cars: 'mid', crowd: 0.8, grass: false, paintMap: 1024, chores: 3, cloudNoise: 64, cloudSlices: 2, cloudTiles: 3, voices: 4, traffic: 0.85 }

const planned = (q: Quality): Budget => (device.bare ? BARE : (touch ? { low: LIGHT, medium: PHONE, high: STRONG_PHONE, ultra: STRONG_PHONE } : { low: LIGHT, medium: MEDIUM, high: FULL, ultra: FULL })[q])
let chosen: Budget | null = null
/** Whether another quality would build something else, which takes a new start of the page. */
export const wouldRebuild = (q: Quality) => budget() !== planned(q)
export function budget(): Budget {
  if (typeof document === 'undefined') return FULL
  return (chosen ??= planned(useGame.getState().quality))
}
