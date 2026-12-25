import type { CarSpec } from '@/core/types'

export type Units = 'kmh' | 'mph'
export const speedIn = (ms: number, u: Units) => Math.abs(ms) * (u === 'kmh' ? 3.6 : 2.236936)
export const speedUnit = (u: Units) => (u === 'kmh' ? 'km/h' : 'mph')
export const distanceIn = (m: number, u: Units) => m / (u === 'kmh' ? 1000 : 1609.344)
export const distanceUnit = (u: Units) => (u === 'kmh' ? 'km' : 'mi')
/** The air between two cars, to a tenth: metres, or feet for whoever drives in miles. */
export const gapText = (m: number, u: Units) => (u === 'kmh' ? `${m.toFixed(1)} m` : `${(m * 3.28084).toFixed(1)} ft`)
/** 12345 → "12,345". The browser's own formatter is too slow to call while the figure is running. */
export const thousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',')
const two = (n: number) => (n < 10 ? '0' : '') + n

/** 83.456 → "1:23.456"; no time yet → a dash */
export function lapTime(s: number): string {
  if (!(s > 0)) return '–'
  const ms = Math.round(s * 1000), m = Math.floor(ms / 60000), r = ms - m * 60000
  return `${m}:${two(Math.floor(r / 1000))}.${String(r % 1000).padStart(3, '0')}`
}
/** Tenths only, for the running clock: the last digits would be a blur. */
export function runningTime(s: number): string {
  const t = Math.floor(Math.max(0, s) * 10), m = Math.floor(t / 600), r = t - m * 600
  return `${m}:${two(Math.floor(r / 10))}.${r % 10}`
}
export const signed = (s: number, digits = 2) => (s < 0 ? '−' : '+') + Math.abs(s).toFixed(digits)
export const clockTime = (h: number) => { const m = Math.floor((((h % 24) + 24) % 24) * 60 + 1e-6); return `${two(Math.floor(m / 60))}:${two(m % 60)}` }
export const gearName = (g: number) => (g < 0 ? 'R' : g === 0 ? 'N' : String(g))

export interface CurvePoint { rpm: number; nm: number; ps: number }
const torqueAt = (t: [number, number][], rpm: number) => {
  let i = 0
  while (i < t.length - 2 && rpm > t[i + 1][0]) i++
  const [r0, n0] = t[i], [r1, n1] = t[i + 1]
  return n0 + ((n1 - n0) * (rpm - r0)) / (r1 - r0)
}
/** Engine output worked out from the torque table the physics uses, so the brochure cannot disagree with the car. */
export function engineFigures(spec: CarSpec) {
  const t = spec.engine.torque, curve: CurvePoint[] = []
  const at = (rpm: number): CurvePoint => { const nm = torqueAt(t, rpm); return { rpm, nm, ps: (nm * rpm * Math.PI) / 30 / 735.5 } }
  for (let rpm = 1000; rpm <= spec.engine.limiter; rpm += 100) curve.push(at(rpm))
  // both peaks can only lie on a corner of the table or, for power, between two; 10 rpm steps find them
  let power = curve[0], torque = curve[0]
  for (let rpm = 1000; rpm <= spec.engine.limiter; rpm += 10) { const p = at(rpm); if (p.ps > power.ps) power = p; if (p.nm > torque.nm) torque = p }
  const total = power.ps + (spec.hybrid ? spec.hybrid.peakKW / 0.7355 : 0)
  return { curve, power, torque, total }
}
export const ENGINE_NAME: Record<CarSpec['engine']['layout'], string> = { V8TT: 'Twin-turbo V8', V12: 'V12 with electric front axle', F6: 'Flat-six', I4: 'Four-cylinder', I6D: 'Diesel six' }
