import { touch } from './device'
import type { Quality } from './types'

/**
 * What each quality setting draws. It may change at any time; what is built once and stays is in ./budget.ts.
 *
 * Phones have a table of their own, because there the same picture has other prices. Their graphics chips draw in small tiles: edges
 * smoothed while a tile is drawn cost next to nothing, while every pass over the finished picture means writing all of it to slow
 * memory and reading it back. So phones get real shadows, better cars and more pixels long before they get ambient occlusion,
 * temporal smoothing or motion blur.
 */
export interface Cascade { half: number; size: number; ahead: number; every: number; radius: number }
export interface Tier {
  /** most pixels in a frame, in millions, and most of them per CSS pixel */
  pixels: number; density: number
  taa: boolean; msaa: number; ao: null | { samples: number; denoise: number; half: boolean }; bloomLevels: number; rays: boolean; motion: boolean
  /** Sun shadows, nearest first: metres to each side, map size, how far ahead of the camera, redrawn every so many frames (0: only when something changed), softness. */
  shadows: Cascade[]
  /** street lamps that light things for real; the rest are in the baked field, which only reaches the ground and walls */
  lamps: number
  /** a real spot light for the player's headlights instead of a painted pool */
  beam: boolean
  /** metres within which other people's cars show their detailed model: racing cars, traffic */
  detail: [racing: number, traffic: number]
  /** metres up to which spectators are drawn with their full and their light figure; photographs beyond */
  crowd: [full: number, light: number]
  /** pedestrians at a time, and how near they get their full figure, m */
  peds: [count: number, full: number]
  /** width of the mirror image in wet roads and water, which draws the whole scene once more; 0 leaves it to the sky's reflection */
  mirror: number
  /** size of the live reflections in the player's paint, and how far they see, m */
  live: null | { size: number; far: number }
  /** how far away things keep their finer shapes, 1 = as designed */
  finesse: number
  /** which of the four levels clouds, rain and the light from the sky follow */
  sky: Quality
}

const WHOLE_MAP = { half: 730, ahead: 0, every: 0 }
const LOW: Tier = { pixels: 0.75, density: 2, taa: false, msaa: 2, ao: null, bloomLevels: 4, rays: false, motion: false, shadows: [], lamps: 0, beam: false, detail: [0, 0], crowd: [7, 30], peds: [40, 14], mirror: 0, live: null, finesse: 0.55, sky: 'low' }
const DESKTOP: Record<Quality, Tier> = {
  low: LOW,
  medium: {
    pixels: 2.1, density: 1, taa: true, msaa: 0, ao: { samples: 8, denoise: 4, half: true }, bloomLevels: 5, rays: true, motion: true, lamps: 8, beam: true, detail: [26, 22], crowd: [13, 55], peds: [90, 22], mirror: 480, live: null, finesse: 0.8, sky: 'medium',
    shadows: [{ half: 26, size: 2048, ahead: 14, every: 1, radius: 1.6 }, { half: 120, size: 2048, ahead: 85, every: 3, radius: 1.3 }, { ...WHOLE_MAP, size: 2048, radius: 1.1 }],
  },
  high: {
    pixels: 3.9, density: 1.25, taa: true, msaa: 0, ao: { samples: 16, denoise: 8, half: true }, bloomLevels: 6, rays: true, motion: true, lamps: 8, beam: true, detail: [42, 22], crowd: [18, 72], peds: [120, 32], mirror: 800, live: { size: 128, far: 260 }, finesse: 1, sky: 'high',
    shadows: [{ half: 24, size: 2048, ahead: 14, every: 1, radius: 1.9 }, { half: 125, size: 3072, ahead: 90, every: 2, radius: 1.3 }, { ...WHOLE_MAP, size: 4096, radius: 1.2 }],
  },
  ultra: {
    pixels: 9, density: 1.75, taa: true, msaa: 0, ao: { samples: 24, denoise: 8, half: false }, bloomLevels: 7, rays: true, motion: true, lamps: 8, beam: true, detail: [42, 22], crowd: [26, 100], peds: [128, 45], mirror: 1120, live: { size: 256, far: 420 }, finesse: 1.4, sky: 'ultra',
    shadows: [{ half: 26, size: 4096, ahead: 14, every: 1, radius: 3 }, { half: 130, size: 4096, ahead: 95, every: 1, radius: 1.6 }, { ...WHOLE_MAP, size: 4096, radius: 1.2 }],
  },
}
const PHONE: Record<Quality, Tier> = {
  low: LOW,
  medium: {
    ...LOW, pixels: 1.1, density: 2.2, lamps: 2, beam: true, detail: [9, 9], crowd: [7, 28], peds: [60, 14], finesse: 0.7,
    shadows: [{ half: 27, size: 1024, ahead: 16, every: 1, radius: 1 }, { ...WHOLE_MAP, size: 2048, radius: 1 }],
  },
  high: {
    ...LOW, pixels: 1.7, density: 2.6, msaa: 4, bloomLevels: 5, rays: true, lamps: 4, beam: true, detail: [22, 16], crowd: [11, 45], peds: [90, 20], finesse: 0.8, mirror: 384, sky: 'medium',
    shadows: [{ half: 26, size: 2048, ahead: 14, every: 1, radius: 1.4 }, { half: 120, size: 1536, ahead: 85, every: 3, radius: 1.1 }, { ...WHOLE_MAP, size: 2048, radius: 1.1 }],
  },
  ultra: { ...DESKTOP.medium, pixels: 2.2, density: 3, bloomLevels: 5, detail: [30, 22] },
}
export const tier = (q: Quality): Tier => (touch ? PHONE : DESKTOP)[q]
