import { SUPERCARS } from '@/cars/specs'
import { device, watchRun } from '@/core/device'
import { useGame, type GameStore } from '@/core/store'
import type { Quality, WeatherPreset } from '@/core/types'
import { setWeather } from '@/sky/weather'
import { flags, isTestRun } from './flags'
import { DIFFICULTY, QUALITY, TRANSMISSION, WEATHER_NAME } from './words'

const KEY = 'apex-city.settings'
const SAVED = ['carId', 'paint', 'transmission', 'assists', 'quality', 'weather', 'timeOfDay', 'dynamicWeather', 'laps', 'rivals', 'difficulty', 'trafficDensity', 'volume', 'units', 'motionBlur'] as const
export const textureResFor = (q: Quality): GameStore['textureRes'] => (q === 'low' ? '1k' : q === 'medium' ? '2k' : '4k')

/** The opening plays at dawn whatever the player chose; while it does, the borrowed sky must not be saved. */
let borrowed: { hour: number; weather: WeatherPreset } | null = null
export function borrowSky(hour: number, weather: WeatherPreset) {
  const g = useGame.getState()
  borrowed ??= { hour: g.timeOfDay, weather: g.weather }
  g.set({ timeOfDay: hour })
  setWeather(weather, 0)
}
/** Over a few seconds this reads as a time lapse from dawn to the player's own hour. */
export function returnSky(seconds: number) {
  if (!borrowed) return
  const { hour, weather } = borrowed
  useGame.setState({ timeOfDay: hour })
  setWeather(weather, seconds)
  borrowed = null
}

const RANK = QUALITY.map((x) => x.value)
const has = (o: object) => (v: unknown) => typeof v === 'string' && Object.hasOwn(o, v), within = (lo: number, hi: number) => (v: unknown) => typeof v === 'number' && v >= lo && v <= hi, bool = (v: unknown) => typeof v === 'boolean'
/** What a saved value must look like. A bad one would break every later start, so it is dropped instead. */
const VALID: Record<(typeof SAVED)[number], (v: any) => boolean> = {
  carId: has(SUPERCARS), paint: (v) => /^#[0-9a-f]{6}$/i.test(v), transmission: has(TRANSMISSION), quality: (v) => RANK.includes(v), weather: has(WEATHER_NAME), timeOfDay: within(0, 24), dynamicWeather: bool,
  assists: (v) => v !== null && typeof v === 'object' && ['abs', 'tc', 'stability', 'autoClutch'].every((k) => bool(v[k])), volume: (v) => v !== null && typeof v === 'object' && ['master', 'engine', 'effects', 'ambience', 'music'].every((k) => within(0, 1)(v[k])),
  laps: within(1, 10), rivals: within(0, 7), difficulty: (v) => DIFFICULTY.some((d) => d.value === v), trafficDensity: within(0, 1), units: (v) => v === 'kmh' || v === 'mph', motionBlur: bool,
}

function load() {
  const p: Partial<GameStore> = {}
  if (!isTestRun) {
    p.quality = device.first
    if (device.touch) p.transmission = 'auto'
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? '{}')
      // the first version started everybody on High and saved that as if it had been chosen
      if (s.v !== 2) delete s.quality
      for (const k of SAVED) if (VALID[k](s[k])) (p as any)[k] = s[k]
    } catch { /* unreadable: start from defaults */ }
    if (device.ceiling && RANK.indexOf(p.quality) > RANK.indexOf(device.ceiling)) p.quality = device.ceiling
  }
  if (flags.car) { p.carId = flags.car; p.paint = SUPERCARS[flags.car].paints[0].color }
  if (flags.cam) p.cameraMode = flags.cam
  if (flags.weather) p.weather = flags.weather
  if (flags.time !== undefined) p.timeOfDay = flags.time
  if (flags.quality) p.quality = flags.quality
  if (flags.trans) p.transmission = flags.trans
  if (flags.level) p.difficulty = flags.level
  if (flags.rivals !== undefined) p.rivals = Math.round(flags.rivals)
  if (p.quality) p.textureRes = textureResFor(p.quality)
  useGame.setState(p)
}
load()
const mark = watchRun(() => useGame.getState().quality)
useGame.subscribe((s, was) => { if (s.quality !== was.quality) mark() })

let timer = 0
useGame.subscribe((s, was) => {
  if (isTestRun || borrowed !== null || SAVED.every((k) => s[k] === was[k])) return
  clearTimeout(timer)
  timer = window.setTimeout(() => { const g = useGame.getState(); try { localStorage.setItem(KEY, JSON.stringify({ v: 2, ...Object.fromEntries(SAVED.map((k) => [k, g[k]])) })) } catch { /* private mode */ } }, 300)
})
