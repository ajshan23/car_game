import { SUPERCARS } from '@/cars/specs'
import { useGame, type GameStore } from '@/core/store'
import type { Quality, WeatherPreset } from '@/core/types'
import { setWeather } from '@/sky/weather'
import { flags, isTestRun } from './flags'

const KEY = 'apex-city.settings'
const SAVED = ['carId', 'paint', 'transmission', 'assists', 'quality', 'weather', 'timeOfDay', 'dynamicWeather', 'laps', 'rivals', 'difficulty', 'trafficDensity', 'volume', 'units', 'motionBlur'] as const
export const textureResFor = (q: Quality): GameStore['textureRes'] => (q === 'high' || q === 'ultra' ? '4k' : '2k')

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

function load() {
  const p: Partial<GameStore> = {}
  if (!isTestRun) {
    try { const s = JSON.parse(localStorage.getItem(KEY) ?? '{}'); for (const k of SAVED) if (typeof s[k] === typeof useGame.getState()[k]) (p as any)[k] = s[k] } catch { /* unreadable: start from defaults */ }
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
  if (p.carId && !(p.carId in SUPERCARS)) { delete p.carId; delete p.paint }
  useGame.setState(p)
}
load()

let timer = 0
useGame.subscribe((s, was) => {
  if (isTestRun || borrowed !== null || SAVED.every((k) => s[k] === was[k])) return
  clearTimeout(timer)
  timer = window.setTimeout(() => { const g = useGame.getState(); localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(SAVED.map((k) => [k, g[k]])))) }, 300)
})
