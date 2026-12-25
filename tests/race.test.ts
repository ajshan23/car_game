import { describe, expect, it } from 'vitest'
import { SUPERCARS, SUPERCAR_IDS } from '@/cars/specs'
import { mulberry32 } from '@/core/rng'
import { DRIVERS, pickRivals } from '@/race/drivers'
import { BAKED_KEY } from '@/race/baked-line'
import { LINE_MARGIN, buildLine, racingLine, trackKey } from '@/race/line'
import { carPerf, driveAccel, dragAccel, gripAccel, lapTimeAt, profileSet, profileSpeed, sideLoad, speedProfile } from '@/race/profile'
import { Progress, RaceRules } from '@/race/rules'
import { LENGTH, N, STEP, cx, cz, deltaS, project, roadL, roadR, trackPos, worldAt } from '@/race/track'
import { CIRCUIT, GRID_SLOTS, projectToCircuit, roadSDF } from '@/world/layout'

const at = (metres: number, lateral = 0) => worldAt(metres, lateral, { x: 0, z: 0 })

describe('track projection', () => {
  it('agrees with the layout and inverts worldAt', () => {
    const out = trackPos()
    for (let s = 0; s < LENGTH; s += 13.7) for (const lat of [-5, 0, 4]) {
      const p = at(s, lat)
      project(p.x, p.z, s, out)
      expect(Math.abs(deltaS(s, out.s))).toBeLessThan(0.6)
      expect(out.lateral).toBeCloseTo(lat, 0)
      expect(Math.abs(deltaS(out.s, projectToCircuit(p.x, p.z, s).s))).toBeLessThan(1.5)
    }
  })
})

describe('racing line', () => {
  const line = racingLine()
  it('was baked for the map as it is now (else: npx tsx src/race/bake.ts)', () => expect(BAKED_KEY).toBe(trackKey()))
  it('keeps the whole car on the road', () => {
    for (let i = 0; i < N; i++) {
      expect(line.e[i]).toBeLessThanOrEqual(Math.max(0, roadL[i] - LINE_MARGIN) + 1e-9)
      expect(line.e[i]).toBeGreaterThanOrEqual(-Math.max(0, roadR[i] - LINE_MARGIN) - 1e-9)
      expect(roadSDF(line.x[i], line.z[i])).toBeLessThan(-LINE_MARGIN + 0.05)
    }
  })
  it('is smoother and faster than the centreline', () => {
    const mid = buildLine(new Float64Array(N))
    const bend = (l: typeof mid) => l.k.reduce((a, k, i) => a + k * k * l.ds[i], 0)
    expect(bend(line)).toBeLessThan(bend(mid) * 0.62)
    for (const id of SUPERCAR_IDS) expect(speedProfile(line, carPerf(SUPERCARS[id])).lapTime).toBeLessThan(speedProfile(mid, carPerf(SUPERCARS[id])).lapTime - 5)
  })
  it('closes on itself and turns once round in total', () => {
    expect(Math.hypot(line.x[0] - line.x[N - 1], line.z[0] - line.z[N - 1])).toBeLessThan(STEP * 1.3)
    // the lap runs anticlockwise seen from above: +2π with left positive
    expect(line.k.reduce((a, k, i) => a + k * line.ds[i], 0)).toBeCloseTo(2 * Math.PI, 1)
  })
})

describe('speed profile', () => {
  const line = racingLine()
  it.each(SUPERCAR_IDS)('%s never asks for more than tyres, brakes and engine give', (id) => {
    const p = carPerf(SUPERCARS[id]), { v } = speedProfile(line, p)
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, u = v[i], limit = gripAccel(p, u, line.kv[i])
      const lat = sideLoad(line, i, u), long = (v[j] ** 2 - u * u) / (2 * line.ds[i])
      expect(lat).toBeLessThanOrEqual(limit * 1.02)
      if (long > 0) expect(long).toBeLessThanOrEqual(driveAccel(p, u, limit, lat) + 9.81 * Math.abs(line.grade[i]) + 0.3)
      else expect(Math.hypot(lat, Math.max(0, -long - dragAccel(p, u) - 9.81 * Math.abs(line.grade[i])))).toBeLessThanOrEqual(limit * 1.08)
      expect(u).toBeLessThanOrEqual(p.vMax + 0.1)
    }
  })
  it.each(SUPERCAR_IDS)('%s laps 3.59 km in supercar time', (id) => {
    const lap = speedProfile(line, carPerf(SUPERCARS[id])).lapTime
    expect(lap).toBeGreaterThan(75)
    expect(lap).toBeLessThan(100)
  })
  it('slows down with less grip, everywhere', () => {
    const set = profileSet(line, SUPERCARS.meridian)
    for (let i = 0; i < N; i += 7) { let last = 0; for (const g of [0.4, 0.55, 0.7, 0.85, 1]) { const u = profileSpeed(set, i, g); expect(u).toBeGreaterThanOrEqual(last - 0.05); last = u } }
    expect(lapTimeAt(set, 0.6)).toBeGreaterThan(lapTimeAt(set, 1) + 8)
  })
})

describe('rules', () => {
  const race = (laps = 2) => {
    const log: string[] = []
    const rules = new RaceRules(laps, { lap: (id, lap, time, best) => log.push(`lap ${id} ${lap} ${time.toFixed(2)} ${best}`), finish: (id, p) => log.push(`finish ${id} ${p}`), overtake: (id, p) => log.push(`overtake ${id} ${p}`) })
    return { rules, log }
  }
  /** moves a car along the centreline at a speed, feeding the rules at 60 Hz */
  const drive = (r: ReturnType<typeof race>, cars: { id: string; m: number; v: number; lat?: number }[], seconds: number) => {
    const dt = 1 / 60
    for (let t = 0; t < seconds; t += dt) {
      for (const c of cars) { c.m += c.v * dt; const p = at(c.m, c.lat ?? 0); r.rules.runner(c.id)!.progress.update(p.x, p.z, dt) }
      r.rules.update(dt, true)
    }
  }

  it('orders the grid pole first and keeps the order across the start line', () => {
    const r = race()
    GRID_SLOTS.slice(0, 4).forEach((g, i) => r.rules.add(`c${i}`, `c${i}`, 'stahl', g.x, g.z))
    expect(r.rules.entries.map((e) => e.id)).toEqual(['c0', 'c1', 'c2', 'c3'])
    expect(r.rules.entries.every((e) => e.progress < 0 && e.progress > -50)).toBe(true)
    // the leader is over the line, the last car is not: 5 m past it still beats 3590 m "into" the lap
    const cars = [0, 1, 2, 3].map((i) => ({ id: `c${i}`, m: -8 - i * 8, v: 10, lat: i % 2 ? -3.2 : 3.2 }))
    drive(r, cars, 1.5)
    expect(r.rules.entries.map((e) => e.id)).toEqual(['c0', 'c1', 'c2', 'c3'])
    expect(r.rules.entries[0].progress).toBeGreaterThan(0)
    expect(r.rules.entries[3].progress).toBeLessThan(0)
    expect(r.rules.entries.every((e) => e.lap === 1)).toBe(true)
  })

  it('times laps to better than a frame and finishes in order', () => {
    const r = race(2)
    for (const id of ['a', 'b']) { const p = at(-10); r.rules.add(id, id, 'stahl', p.x, p.z) }
    drive(r, [{ id: 'a', m: -10, v: 80 }, { id: 'b', m: -10, v: 78 }], (2 * LENGTH + 10) / 78 + 0.5)
    const [a, b] = r.rules.entries
    expect([a.id, a.position, b.id, b.position]).toEqual(['a', 1, 'b', 2])
    expect(a.finished && b.finished).toBe(true)
    expect(a.totalTime).toBeCloseTo((2 * LENGTH + 10) / 80, 1)
    expect(a.bestLap).toBeCloseTo(LENGTH / 80, 1)
    expect(b.gap).toBeCloseTo(b.totalTime - a.totalTime, 5)
    expect(r.log.filter((l) => l.startsWith('finish'))).toEqual(['finish a 1', 'finish b 2'])
    expect(r.log.filter((l) => l.startsWith('lap a'))).toHaveLength(2)
  })

  it('does not give a lap for reversing over the line and crossing it again', () => {
    const r = race(3), p = at(-10)
    r.rules.add('a', 'a', 'stahl', p.x, p.z)
    const c = { id: 'a', m: -10, v: 20 }
    for (let k = 0; k < 6; k++) { c.v = 20; drive(r, [c], 2); c.v = -20; drive(r, [c], 2) }
    // backwards over the line for a long way, then forwards again
    c.v = -40; drive(r, [c], 10); c.v = 40; drive(r, [c], 14)
    expect(r.log).toEqual([])
    expect(r.rules.entries[0].lap).toBe(1)
    expect(r.rules.entries[0].progress).toBeLessThan(300)
  })

  it('gives nothing for cutting across to a later leg', () => {
    const q = new Progress(), a = at(1250), b = at(1660)
    q.place(a.x, a.z)
    const before = q.metres
    for (let k = 1; k <= 200; k++) q.update(a.x + ((b.x - a.x) * k) / 200, a.z + ((b.z - a.z) * k) / 200, 1 / 60)
    expect(q.offCourse).toBe(true)
    expect(q.metres - before).toBeLessThan(80)
    // staying on the other leg does not help either
    for (let m = 1660; m < 1760; m++) { const p = at(m); q.update(p.x, p.z, 1 / 60) }
    expect(q.metres - before).toBeLessThan(80)
  })

  it('announces a held overtake once, not a side-by-side flicker', () => {
    const r = race(3)
    for (const [id, m] of [['a', 20], ['b', 0]] as const) { const p = at(m); r.rules.add(id, id, 'stahl', p.x, p.z) }
    const a = { id: 'a', m: 20, v: 30 }, b = { id: 'b', m: 0, v: 40, lat: 3 }
    drive(r, [a, b], 1.9)
    for (let k = 0; k < 10; k++) { b.v = k % 2 ? 24 : 36; drive(r, [a, b], 0.2) }
    expect(r.log).toEqual([])
    b.v = 45; drive(r, [a, b], 3)
    expect(r.log).toEqual(['overtake b 1'])
  })

  it('measures gaps in seconds at the same place on the track', () => {
    const r = race(3)
    for (const [id, m] of [['a', 100], ['b', 0]] as const) { const p = at(m); r.rules.add(id, id, 'stahl', p.x, p.z) }
    drive(r, [{ id: 'a', m: 100, v: 50 }, { id: 'b', m: 0, v: 50 }], 12)
    expect(r.rules.entries[1].gap).toBeCloseTo(2, 1)
  })

  it('counts the gap of a car left standing on the grid', () => {
    const r = race(1)
    for (const [id, m] of [['a', -8], ['b', -48]] as const) { const p = at(m); r.rules.add(id, id, 'stahl', p.x, p.z) }
    drive(r, [{ id: 'a', m: -8, v: 40 }, { id: 'b', m: -48, v: 0 }], 6)
    expect(r.rules.entries[1].gap).toBeCloseTo(6, 0)
  })

  it('adds a false-start penalty to the result', () => {
    const r = race(1)
    for (const id of ['a', 'b']) { const p = at(-10); r.rules.add(id, id, 'stahl', p.x, p.z) }
    r.rules.runner('a')!.penalty = 5
    drive(r, [{ id: 'a', m: -10, v: 80 }, { id: 'b', m: -10, v: 79 }], (LENGTH + 10) / 79 + 0.5)
    expect(r.rules.entries.map((e) => e.id)).toEqual(['b', 'a'])
  })
})

describe('grid', () => {
  it('fills the grid with other cars, distinct drivers and distinct looks', () => {
    for (let seed = 1; seed < 40; seed++) for (const mine of SUPERCAR_IDS) {
      const g = pickRivals(mine, 5, mulberry32(seed))
      expect(g).toHaveLength(5)
      expect(g.every((r) => r.carId !== mine)).toBe(true)
      expect(new Set(g.map((r) => r.driver.name)).size).toBe(5)
      expect(new Set(g.map((r) => r.carId + r.paint)).size).toBe(5)
    }
    expect(DRIVERS.every((d) => d.pace >= 0.93 && d.pace <= 1)).toBe(true)
  })
  it('has a centreline every car starts next to', () => {
    for (const g of GRID_SLOTS) expect(Math.min(...CIRCUIT.map((_, i) => Math.hypot(cx[i] - g.x, cz[i] - g.z)))).toBeLessThan(3.6)
  })
})
