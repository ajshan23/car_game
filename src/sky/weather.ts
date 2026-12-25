/**
 * The weather state machine: presets, staggered blends between them, and the slow ground state (wetness, puddles).
 * No rendering here, so it can be stepped headless.
 */
import { events } from '@/core/events'
import { clamp, damp, lerp, smoothstep } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { WeatherPreset } from '@/core/types'

/** Everything a preset controls. All numbers, so blending is a loop over the keys. */
export interface Look {
  /** 0..1 sky covered by the main cloud layer */
  cover: number
  /** 0 flat stratus .. 1 towering cumulus */
  cloudType: number
  /** extinction multiplier; dark storm decks are thick */
  cloudDensity: number
  cloudBase: number
  cloudDepth: number
  cirrus: number
  /** aerosol in the sky model, 1 = clean air */
  mie: number
  /** aerial haze: extinction per metre at the ground, and its scale height */
  haze: number
  hazeH: number
  /** ground fog: extinction per metre and scale height */
  fog: number
  fogH: number
  rain: number
  wind: number
  gust: number
  temperature: number
  /** share of clear-sky sunlight that is left on top of the cloud shadows */
  sun: number
  /** multiplier on ambient light: stands in for sun bounced between façades, so it is highest under a hard sun */
  ambient: number
  /** stops */
  exposure: number
  saturation: number
  contrast: number
  /** colour balance in the grade, −1 cool .. 1 warm */
  warmth: number
  leaves: number
  /** strikes per minute */
  lightning: number
}

const base: Look = {
  cover: 0.34, cloudType: 0.75, cloudDensity: 1, cloudBase: 1400, cloudDepth: 1500, cirrus: 0.35, mie: 1, haze: 0.00016, hazeH: 420, fog: 0, fogH: 30,
  rain: 0, wind: 3, gust: 0.35, temperature: 24, sun: 1, ambient: 1.28, exposure: 0, saturation: 1, contrast: 1, warmth: 0, leaves: 0.3, lightning: 0,
}
export const PRESETS: Record<WeatherPreset, Look> = {
  clear: { ...base, temperature: 29 },
  golden: { ...base, cover: 0.4, cirrus: 0.75, mie: 1.7, haze: 0.00042, hazeH: 260, wind: 2.2, temperature: 22, warmth: 0.85, saturation: 1.12, exposure: -0.18, leaves: 0.55 },
  overcast: { ...base, cover: 0.93, cloudType: 0.25, cloudDensity: 0.9, cloudBase: 900, cloudDepth: 900, cirrus: 0, mie: 1.4, haze: 0.00055, hazeH: 280, wind: 4.5, gust: 0.5, temperature: 15, sun: 0.35, ambient: 1.08, exposure: -0.3, saturation: 0.92, contrast: 0.97, warmth: -0.08, leaves: 0.8 },
  rain: { ...base, cover: 0.98, cloudType: 0.3, cloudDensity: 1.3, cloudBase: 700, cloudDepth: 1200, cirrus: 0, mie: 1.8, haze: 0.001, hazeH: 230, fog: 0.0009, fogH: 40, rain: 0.6, wind: 6, gust: 0.5, temperature: 13, sun: 0.1, ambient: 1, exposure: -0.7, saturation: 0.88, contrast: 0.98, warmth: -0.16, leaves: 0.5 },
  storm: { ...base, cover: 0.96, cloudType: 0.7, cloudDensity: 1.9, cloudBase: 700, cloudDepth: 2100, cirrus: 0, mie: 2, haze: 0.0011, hazeH: 210, fog: 0.0012, fogH: 50, rain: 1, wind: 10, gust: 0.8, temperature: 14, sun: 0.04, ambient: 0.8, exposure: -1.15, saturation: 0.85, contrast: 1.05, warmth: -0.22, leaves: 1, lightning: 7 },
  fog: { ...base, cover: 0.6, cloudType: 0.1, cloudDensity: 0.7, cloudBase: 600, cloudDepth: 500, cirrus: 0.1, mie: 2.2, haze: 0.0011, hazeH: 260, fog: 0.011, fogH: 42, wind: 1.1, gust: 0.2, temperature: 9, sun: 0.5, ambient: 1, exposure: -0.35, saturation: 0.88, contrast: 0.95, warmth: -0.05, leaves: 0.12 },
  night: { ...base, cover: 0.24, cloudType: 0.6, cirrus: 0.25, haze: 0.00028, wind: 2, temperature: 17, leaves: 0.2, contrast: 1.02, exposure: -0.5, ambient: 1.7 },
}
const KEYS = Object.keys(base) as (keyof Look)[]

/** the look on screen right now */
export const look: Look = { ...PRESETS.clear }
const from: Look = { ...look }
let target: WeatherPreset = 'clear'
let progress = 1, duration = 0

/** Hour the preset is meant to be seen at, unless the chosen time already suits it. */
function hourFor(p: WeatherPreset): number {
  const t = useGame.getState().timeOfDay
  if (p === 'golden') return (t > 17.6 && t < 19.1) || (t > 5.9 && t < 7.4) ? t : 18.5
  if (p === 'night') return t > 20.2 || t < 4.6 ? t : 22.4
  return t
}
let hour = hourFor('clear'), hourFrom = hour, freeHour = hour

/** Blend to a preset over `seconds`; 0 jumps, ground state included. */
export function setWeather(p: WeatherPreset, seconds = 8) {
  target = p
  if (useGame.getState().weather !== p) useGame.setState({ weather: p })
  Object.assign(from, look)
  hourFrom = hour
  progress = seconds <= 0 ? 1 : 0
  duration = Math.max(seconds, 1e-3)
  runtime.env.preset = p
  if (progress === 1) {
    Object.assign(look, PRESETS[p])
    hour = freeHour = hourFor(p)
    const e = runtime.env
    e.wetness = groundTarget(look.rain)
    e.puddles = smoothstep(0.3, 1, look.rain) * 0.9
  }
  events.emit('weather', { preset: p })
}
export const weatherTarget = () => target
/** Whether a blend or a change of hour is still under way. */
export const settling = () => progress < 1 || Math.abs(hourFor(target) - hour) > 0.01

/**
 * Parameters do not move together: clouds roll in before the rain does and leave after it, fog and grading trail.
 * Each parameter gets a window inside the blend, depending on whether it grows or shrinks.
 */
function windowFor(k: keyof Look, grows: boolean): [number, number] {
  switch (k) {
    case 'cover': case 'cloudDensity': case 'cloudDepth': case 'cloudBase': case 'cloudType': return grows === (k !== 'cloudBase') ? [0, 0.75] : [0.25, 1]
    case 'rain': case 'lightning': return grows ? [0.45, 1] : [0, 0.5]
    case 'wind': case 'gust': return [0, 0.6]
    case 'fog': case 'haze': return grows ? [0.2, 1] : [0, 0.85]
    default: return [0, 1]
  }
}

const groundTarget = (rain: number) => clamp(rain * 1.7, 0, 1)
/** Road film: soaks in under a minute, dries over a few. Puddles need lasting rain and outlive the film. */
function stepGround(dt: number) {
  const e = runtime.env
  const goal = groundTarget(e.rain)
  if (e.wetness < goal) e.wetness = Math.min(goal, e.wetness + dt * (0.012 + e.rain * 0.045))
  else {
    const drying = 0.0035 + 0.006 * smoothstep(5, 30, e.temperature) * (1 - e.night) * (1 - e.cloud * 0.7) + 0.0006 * Math.hypot(e.windX, e.windZ)
    e.wetness = Math.max(goal, e.wetness - dt * drying)
  }
  const pGoal = e.wetness > 0.65 ? smoothstep(0.25, 1, e.rain) * 0.9 : 0
  if (e.puddles < pGoal) e.puddles = Math.min(pGoal, e.puddles + dt * 0.013 * (0.4 + e.rain))
  else if (e.rain < 0.05) e.puddles = Math.max(0, e.puddles - dt * 0.0028)
  // standing water keeps its surroundings damp
  e.wetness = Math.max(e.wetness, e.puddles * 0.6)
}

/** What dynamic weather may drift to next, roughly the way fronts pass. */
const NEXT: Record<WeatherPreset, WeatherPreset[]> = {
  clear: ['overcast', 'clear', 'fog'], golden: ['clear', 'overcast'], overcast: ['rain', 'clear', 'storm'], rain: ['storm', 'overcast', 'clear'],
  storm: ['rain', 'overcast'], fog: ['clear', 'overcast'], night: ['clear', 'fog', 'overcast'],
}
let nextChange = 75
/** One game hour per this many seconds while weather is dynamic. */
const SECONDS_PER_HOUR = 75

let gustPhase = 0
/** Advances the blend, the clock, the wind and the ground; writes runtime.env except the sun. */
export function stepWeather(dt: number) {
  const { dynamicWeather } = useGame.getState()
  const to = PRESETS[target]
  if (progress < 1) {
    progress = Math.min(1, progress + dt / duration)
    for (const k of KEYS) {
      const [a, b] = windowFor(k, to[k] > from[k])
      look[k] = lerp(from[k], to[k], smoothstep(a, b, progress))
    }
  }

  if (dynamicWeather) {
    freeHour = (freeHour + dt / SECONDS_PER_HOUR) % 24
    hour = freeHour
    nextChange -= dt
    if (nextChange <= 0) {
      const opts = NEXT[target]
      nextChange = 70 + Math.random() * 80
      setWeather(opts[Math.floor(Math.random() * opts.length)], 30)
    }
  } else {
    const goal = hourFor(target)
    if (progress < 1) {
      // the clock only ever runs forwards, through midnight if it has to
      const ahead = (goal - hourFrom + 24) % 24
      hour = ahead > 23.5 ? goal : (hourFrom + ahead * smoothstep(0, 1, progress)) % 24
    } else {
      const d = ((goal - hour + 36) % 24) - 12
      hour = Math.abs(d) < 0.002 ? goal : (hour + d * (1 - Math.exp(-3 * dt)) + 24) % 24
    }
    freeHour = hour
  }

  const e = runtime.env
  e.time = hour
  e.preset = target
  e.cloud = look.cover
  e.rain = look.rain
  e.fog = clamp(look.fog / 0.011 + (look.haze - 0.00016) * 90, 0, 1)
  e.temperature = look.temperature - 5 * e.night
  // Wind veers slowly and comes in gusts: a few incommensurate sines, squared so lulls outlast peaks.
  gustPhase += dt
  const g = gustPhase
  const gust = 0.5 + 0.5 * Math.sin(g * 0.37 + 1.3 * Math.sin(g * 0.11)) * (0.6 + 0.4 * Math.sin(g * 0.93 + 0.7))
  const speed = look.wind * (1 + look.gust * (gust * gust * 1.8 - 0.45))
  const veer = 0.45 + 0.3 * Math.sin(g * 0.021) + 0.18 * Math.sin(g * 0.13 + 2)
  e.windX = damp(e.windX, Math.cos(veer) * speed, 1.5, dt)
  e.windZ = damp(e.windZ, Math.sin(veer) * speed, 1.5, dt)
  stepGround(dt)
}
