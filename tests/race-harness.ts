/** Runs whole sessions against the real physics without a browser, faster than real time. */
import { events, type CollisionEvent } from '@/core/events'
import { FIXED_DT } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame, type GameStore } from '@/core/store'
import type { SuperCarId } from '@/core/types'
import { physics } from '@/physics/index'
import type { Personality } from '@/race/drivers'
import { RaceSession } from '@/race/session'
import { project, trackPos } from '@/race/track'
import { roadSDF } from '@/world/layout'
import { OBSTACLES, PROPS } from '@/world/placements'

/**
 * Scenery nobody on the circuit can reach only costs time: keep what stands within 30 m of it. Must run before the
 * physics world is built from these lists.
 */
function trimScenery() {
  const near = (o: { x: number; z: number }, reach: number) => project(o.x, o.z, -1, trackPos()).dist < 30 + reach
  const keep = <T,>(list: T[], f: (o: T) => boolean) => { const k = list.filter(f); list.length = 0; list.push(...k) }
  keep(OBSTACLES, (o) => near(o, Math.hypot(o.hx, o.hz)))
  keep(PROPS, (p) => near(p, 0))
}

export const ACE: Personality = { name: 'Ace', pace: 1, aggression: 0.6, consistency: 1, composure: 1, reaction: 0.2 }

export interface Report {
  seconds: number
  resets: string[]
  /** vehicle and wall contacts above walking pace */
  hits: { t: number; id: string; other: string; closing: number; impulse: number }[]
  /** per car: worst distance over the road edge of the car's centre, seconds with the centre off the road */
  worst: Record<string, number>
  off: Record<string, number>
  laps: { id: string; lap: number; time: number }[]
  finish: string[]
  overtakes: number
}

export interface Setup {
  carId: SuperCarId; rivals: number; laps: number; seed?: number
  /** who drives the player's car */
  player?: Personality
  limit: number
  /** physics steps per displayed frame; 2 = 60 fps, 6 = 20 fps */
  stepsPerFrame?: number
  /** store overrides, e.g. another gearbox */
  store?: Partial<GameStore>
  until?: (s: RaceSession, r: Report) => boolean
  each?: (s: RaceSession, t: number) => void
}

export async function simulate(o: Setup): Promise<{ report: Report; session: RaceSession }> {
  if (!physics.ready) { trimScenery(); await physics.init() }
  useGame.getState().set({ laps: o.laps, rivals: o.rivals, transmission: 'auto', assists: { abs: true, tc: true, stability: true, autoClutch: true }, ...o.store })
  const session = new RaceSession(physics, o.seed ?? 1, o.player)
  const report: Report = { seconds: 0, resets: [], hits: [], worst: {}, off: {}, laps: [], finish: [], overtakes: 0 }
  let t = 0
  const off = [
    events.on('vehicle:reset', (e) => { report.resets.push(`${e.vehicleId}@${t.toFixed(1)}`) }),
    events.on('collision', (e: CollisionEvent) => { if (e.other !== 'ground' && e.closing > 1.5) report.hits.push({ t: +t.toFixed(2), id: e.vehicleId, other: e.other + (e.otherId ? ':' + e.otherId : ''), closing: +e.closing.toFixed(1), impulse: Math.round(e.impulse) }) }),
    events.on('race:lap', (e) => { report.laps.push({ id: e.vehicleId, lap: e.lap, time: +e.time.toFixed(2) }) }),
    events.on('race:finish', (e) => { report.finish.push(e.vehicleId) }),
    events.on('race:overtake', () => { report.overtakes++ }),
  ]
  session.start({ mode: 'race', carId: o.carId, paint: '#ffffff' })
  report.resets.length = 0
  const began = performance.now(), steps = o.stepsPerFrame ?? 2, frame = FIXED_DT * steps
  while (t < o.limit) {
    session.update(frame)
    for (let k = 0; k < steps; k++) physics.step(FIXED_DT)
    physics.interpolate(1)
    t += frame
    if (session.state === 'racing') for (const v of runtime.vehicles.values()) {
      const d = roadSDF(v.position.x, v.position.z)
      report.worst[v.id] = Math.max(report.worst[v.id] ?? -99, d)
      if (d > 0) report.off[v.id] = (report.off[v.id] ?? 0) + frame
    }
    o.each?.(session, t)
    if (o.until ? o.until(session, report) : session.rules!.finished === session.entrants.length) break
  }
  report.seconds = (performance.now() - began) / 1000
  for (const f of off) f()
  session.end()
  return { report, session }
}
