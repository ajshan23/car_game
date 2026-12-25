import type { CameraMode, Difficulty, GameMode, Quality, SuperCarId, Transmission, WeatherPreset } from '@/core/types'
import { SUPERCARS } from '@/cars/specs'

/** URL switches for automated tests. Read once; unknown values are ignored. */
const q = new URLSearchParams(typeof location === 'undefined' ? '' : location.search)
const oneOf = <T extends string>(k: string, allowed: readonly T[]): T | undefined => { const v = q.get(k) as T | null; return v && allowed.includes(v) ? v : undefined }
const num = (k: string, lo: number, hi: number) => { const v = q.get(k); const n = v === null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined }

export const flags = {
  skip: q.get('skip') === '1',
  go: oneOf<GameMode>('go', ['race', 'freeroam', 'highway']),
  car: oneOf('car', Object.keys(SUPERCARS) as SuperCarId[]),
  cam: oneOf<CameraMode>('cam', ['chase', 'chaseFar', 'hood', 'cockpit', 'cinematic', 'free']),
  weather: oneOf<WeatherPreset>('weather', ['clear', 'golden', 'overcast', 'rain', 'storm', 'fog', 'night']),
  time: num('time', 0, 24),
  quality: oneOf<Quality>('quality', ['low', 'medium', 'high', 'ultra']),
  trans: oneOf<Transmission>('trans', ['auto', 'sequential', 'manual']),
  rivals: num('rivals', 0, 7),
  level: oneOf<Difficulty>('level', ['easy', 'normal', 'hard']),
}
/** With any of these present the run is a test: saved settings are neither read nor written. */
export const isTestRun = flags.skip || flags.go !== undefined
