/** The rivals against the real physics: full-fidelity cars, the real map, no shortcuts. Runs several times faster than real time. */
import { afterEach, describe, expect, it } from 'vitest'
import { SUPERCAR_IDS } from '@/cars/specs'
import { runtime } from '@/core/runtime'
import { events } from '@/core/events'
import { useGame } from '@/core/store'
import { physics } from '@/physics/index'
import { FALSE_START_PENALTY } from '@/race/session'
import { headingAt, worldAt } from '@/race/track'
import { roadSDF } from '@/world/layout'
import { ACE, simulate } from './race-harness'

const MINUTES = 60_000
afterEach(() => { runtime.env.wetness = runtime.env.puddles = 0 })

describe('one car alone', () => {
  it.each(SUPERCAR_IDS)('%s completes a clean lap at full pace', async (carId) => {
    const { report } = await simulate({ carId, rivals: 0, laps: 1, player: ACE, limit: 130 })
    expect(report.finish).toEqual(['player'])
    expect(report.hits).toEqual([])
    expect(report.resets).toEqual([])
    // the centre of the car stays far enough in for all four wheels to be on the road
    expect(report.worst.player).toBeLessThan(-0.6)
    // standing start, so a few seconds over a flying lap
    expect(report.laps[0].time).toBeGreaterThan(80)
    expect(report.laps[0].time).toBeLessThan(104)
  }, 3 * MINUTES)

  it('slows down enough to stay on a soaked road', async () => {
    runtime.env.wetness = 1; runtime.env.puddles = 0.3
    const { report } = await simulate({ carId: 'meridian', rivals: 0, laps: 1, player: { ...ACE, pace: 0.97 }, limit: 160 })
    expect(report.finish).toEqual(['player'])
    expect(report.resets).toEqual([])
    expect(report.worst.player).toBeLessThan(1)
    expect(report.laps[0].time).toBeGreaterThan(100)
  }, 3 * MINUTES)
})

describe('getting back into the race', () => {
  /** drops the car somewhere awkward and measures how long it takes to be under way again */
  const escape = async (s: number, lateral: number, turn: number, speed: number) => {
    let at = -1, done = -1
    const { report } = await simulate({
      carId: 'meridian', rivals: 0, laps: 1, player: ACE, limit: 40, until: () => done >= 0,
      each: (session, t) => {
        if (session.state !== 'racing') return
        const { car, driver } = session.entrants[0]
        if (at < 0) {
          at = t
          const p = worldAt(s, lateral, { x: 0, z: 0 })
          physics.teleport('player', { ...p, yaw: headingAt(s) + turn }, speed)
          car.progress.place(p.x, p.z, s); driver!.forget()
        } else if (car.progress.metres > s + 60 && car.v.speed > 15) done = t - at
      },
    })
    return { done, resets: report.resets.length }
  }
  it.each([
    ['facing the wrong way', 1500, 0, Math.PI, 0], ['nose against the rail', 1500, 9.5, Math.PI / 2, 0], ['sliding sideways', 2650, 0, 1.2, 25], ['rolling backwards', 3400, -3, Math.PI, 15],
  ] as const)('a rival %s sorts itself out', async (_, s, lateral, turn, speed) => {
    const r = await escape(s, lateral, turn, speed)
    expect(r.resets).toBe(0)
    expect(r.done).toBeGreaterThan(0)
    expect(r.done).toBeLessThan(15)
  }, MINUTES)
  it('a rival stranded beyond the rail is put back on the road', async () => {
    const r = await escape(2150, 25, 2.2, 0)
    expect(r.resets).toBe(1)
    expect(r.done).toBeGreaterThan(0)
  }, MINUTES)
  it('a rival that loses a wheel gives up, is repaired and still finishes', async () => {
    let broken = false
    const { report } = await simulate({
      carId: 'meridian', rivals: 1, laps: 1, limit: 170, until: (_, r) => r.finish.length > 0,
      each: (session) => {
        const { car } = session.entrants[0]
        if (!broken && car.progress.metres > 800) { broken = true; car.v.damage.wheelOff[1] = true }
      },
    })
    expect(broken).toBe(true)
    expect(report.finish).toEqual(['rival-0'])
    expect(report.resets).toHaveLength(1)
  }, 2 * MINUTES)
})

describe('session flow', () => {
  it('goes grid, lights, race, flag, and a chauffeur brings the car home', async () => {
    const seen: string[] = [], off = [events.on('race:countdown', (e) => seen.push(String(e.n))), events.on('race:go', () => seen.push('go'))]
    off.push(useGame.subscribe((s, was) => { if (s.phase !== was.phase) seen.push(s.phase) }))
    let after = 0, moved = 0
    await simulate({
      carId: 'stahl', rivals: 1, laps: 1, player: ACE, limit: 150, until: () => after > 6,
      each: (session, t) => {
        const { phase } = useGame.getState(), v = runtime.player!
        if (phase === 'grid') moved = Math.max(moved, Math.abs(v.speed))
        if (phase === 'finished') { after += 1 / 60; if (after > 5) expect(v.speed).toBeGreaterThan(15) }
      },
    })
    off.forEach((f) => f())
    expect(seen).toEqual(['grid', '3', '2', '1', 'racing', 'go', 'finished'])
    expect(moved).toBeLessThan(0.3)
    // and nothing is left behind
    expect(runtime.vehicles.size).toBe(0)
    expect(runtime.race.entries).toEqual([])
    expect(runtime.playerId).toBe('')
  }, 3 * MINUTES)

  it('charges five seconds for a false start and puts the car back in its box', async () => {
    let penalty = -1, out = 0
    await simulate({
      carId: 'meridian', rivals: 1, laps: 1, limit: 12, store: { transmission: 'manual', assists: { abs: true, tc: true, stability: true, autoClutch: false } },
      until: () => penalty >= 0,
      each: (session) => {
        const { car, slot } = session.entrants[1]
        if (session.state === 'countdown') {
          // first gear, revs up, clutch out: exactly what one must not do before the green light
          const ready = runtime.race.countdown === 3
          physics.setControls('player', { throttle: 0.7, clutch: ready ? 1 : 0, gearRequest: ready && car.v.gear !== 1 ? 1 : null })
          out = Math.max(out, car.v.speed)
        }
        if (session.state === 'racing') { penalty = session.rules!.runner('player')!.penalty; expect(Math.hypot(car.v.position.x - slot.x, car.v.position.z - slot.z)).toBeLessThan(0.6) }
      },
    })
    expect(out).toBeGreaterThan(1)
    expect(penalty).toBe(FALSE_START_PENALTY)
  }, MINUTES)

  it('resets the player on the road, a little behind, and never forwards', async () => {
    let before = 0, checked = false
    const { report } = await simulate({
      carId: 'fulgor', rivals: 2, laps: 1, player: ACE, limit: 40, until: () => checked,
      each: (session) => {
        const { car } = session.entrants[2]
        if (!before && car.progress.metres > 500) { before = car.progress.metres; expect(session.resetPlayer()).toBe(true) }
        else if (before) {
          expect(car.progress.metres).toBeLessThan(before)
          expect(before - car.progress.metres).toBeLessThan(60)
          expect(Math.abs(car.yawErr)).toBeLessThan(0.1)
          expect(roadSDF(car.v.position.x, car.v.position.z)).toBeLessThan(-1)
          checked = true
        }
      },
    })
    expect(checked).toBe(true)
    expect(report.resets).toHaveLength(1)
  }, MINUTES)
})

describe('six cars', () => {
  it('race one lap, fight for places, and all come home', async () => {
    const { report } = await simulate({ carId: 'meridian', rivals: 5, laps: 1, seed: 1, player: ACE, limit: 170 })
    expect([...report.finish].sort()).toEqual(['player', 'rival-0', 'rival-1', 'rival-2', 'rival-3', 'rival-4'])
    expect(report.resets).toEqual([])
    expect(report.overtakes).toBeGreaterThan(0)
    // rubbing is racing, crashing is not
    const heavy = report.hits.filter((h) => h.closing > 9)
    expect(heavy, JSON.stringify(heavy)).toHaveLength(0)
    for (const lap of report.laps) expect(lap.time).toBeLessThan(135)
  }, 5 * MINUTES)
})
