import { lerp, smoothstep } from '@/core/rng'
import type { SurfaceType } from '@/core/types'
import { noiseTexture } from '@/world/kit/noise'

export interface SurfaceGrip {
  /** friction relative to dry asphalt */
  mu: number
  /** multiplier at full wetness */
  wet: number
  /** rolling resistance coefficient */
  roll: number
  /** how far the slip at peak grip moves out: loose surfaces need more slip to dig in */
  peakSlip: number
  /** amplitude (m) and wavenumber (rad/m) of roughness the suspension has to work over */
  rough: number
  waves: number
}

export const SURFACES: Record<SurfaceType, SurfaceGrip> = {
  asphalt: { mu: 1, wet: 0.72, roll: 0.012, peakSlip: 1, rough: 0.0012, waves: 3.1 },
  kerb: { mu: 0.94, wet: 0.5, roll: 0.014, peakSlip: 1, rough: 0.009, waves: 13 },
  sidewalk: { mu: 0.9, wet: 0.66, roll: 0.015, peakSlip: 1.05, rough: 0.002, waves: 5 },
  paved: { mu: 0.9, wet: 0.66, roll: 0.015, peakSlip: 1.05, rough: 0.002, waves: 5 },
  grass: { mu: 0.5, wet: 0.6, roll: 0.06, peakSlip: 1.7, rough: 0.018, waves: 2.3 },
  gravel: { mu: 0.6, wet: 0.92, roll: 0.09, peakSlip: 2, rough: 0.01, waves: 4.1 },
  sand: { mu: 0.5, wet: 1, roll: 0.2, peakSlip: 2.2, rough: 0.02, waves: 1.7 },
  water: { mu: 0.3, wet: 1, roll: 0.3, peakSlip: 2, rough: 0, waves: 1 },
}

/** Roughness is a function of position only, so a parked car sees a constant height and stays still. */
export const roughness = (s: SurfaceGrip, x: number, z: number): number =>
  s.rough * (Math.sin(x * s.waves + z * 0.7 * s.waves) * 0.6 + Math.sin(z * s.waves * 1.31 - x * 0.45 * s.waves + 1.3) * 0.4)

/** Bilinear lookup in one channel of the world shaders' tiling noise, as the GPU does it. */
let noise: Uint8Array | null = null
const NOISE = 256
function texel(u: number, v: number, channel: number): number {
  const d = (noise ??= noiseTexture().image.data as Uint8Array)
  const x = (u - Math.floor(u)) * NOISE - 0.5, y = (v - Math.floor(v)) * NOISE - 0.5, i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j
  const at = (p: number, q: number) => d[((q & 255) * NOISE + (p & 255)) * 4 + channel]
  return ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b) / 255
}
/**
 * Standing water on the road in metres. Same hollows as `puddleMask` in src/world/kit/shader.ts, so the car floats on
 * the puddles you can see and nowhere else.
 */
export function waterDepth(x: number, z: number, puddles: number): number {
  if (puddles <= 0.01) return 0
  const n = texel(x * 0.0137, z * 0.0137, 0) * 0.62 + texel(x * 0.061 + 0.37, z * 0.061 + 0.37, 1) * 0.38, level = lerp(0.86, 0.47, puddles)
  return smoothstep(level, level + 0.045, n) * (0.003 + 0.004 * puddles)
}

/**
 * Fraction of the contact patch that floats. Horne's rule puts the onset for a 2.2 bar road tyre near 85 km/h in deep
 * water; shallow water needs more speed because the tread can still drain it.
 */
export function aquaplane(depth: number, speed: number): number {
  if (depth < 0.0008) return 0
  const onset = 23 + 0.03 / (depth + 0.0008)
  return smoothstep(onset, onset + 16, speed) * Math.min(1, depth / 0.004)
}
