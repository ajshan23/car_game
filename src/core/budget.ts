import { device } from './device'
import { useGame } from './store'

/**
 * How much of the city is built, fixed when it is first asked for because the world is built once per page. The quality setting can
 * change at any time; this cannot. `low` is made for phones and laptops with 4 GB.
 */
export interface Budget {
  /** every car uses its light model, also the player's; the detailed files are never loaded */
  lightCars: boolean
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
const FULL: Budget = { lightCars: false, crowd: 1, farTrees: 5200, treeCell: 256, personCell: 64, parkMap: 4096, paintMap: 2048, trim: true, plainSeats: false, grass: true, voices: 5, trafficVoices: 7, reverb: 1, transcoders: 4, chores: 24, cloudNoise: 128, cloudSlices: 8, cloudTiles: 12, traffic: 1 }
const MEDIUM: Budget = { ...FULL, parkMap: 2048, transcoders: 2, chores: 6, cloudTiles: 6, farTrees: 3600 }
const LIGHT: Budget = { lightCars: true, crowd: 0.4, farTrees: 1600, treeCell: 128, personCell: 32, parkMap: 1024, paintMap: 1024, trim: false, plainSeats: true, grass: false, voices: 2, trafficVoices: 3, reverb: 0.5, transcoders: 2, chores: 1, cloudNoise: 64, cloudSlices: 2, cloudTiles: 2, traffic: 0.6 }
const BARE: Budget = { ...LIGHT, crowd: 0.12, farTrees: 0, treeCell: 64, voices: 1, trafficVoices: 1, transcoders: 1, cloudNoise: 32, cloudSlices: 1, cloudTiles: 1, traffic: 0.35 }

let chosen: Budget | null = null
export function budget(): Budget {
  if (typeof document === 'undefined') return FULL
  return (chosen ??= device.bare ? BARE : { low: LIGHT, medium: MEDIUM, high: FULL, ultra: FULL }[useGame.getState().quality])
}
