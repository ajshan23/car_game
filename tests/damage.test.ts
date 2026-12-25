import { describe, expect, it } from 'vitest'
import { CARS } from '../src/cars/specs'
import { PANELS } from '../src/cars/parts'
import type { CarId, CarSpec } from '../src/core/types'
import { applyHit, createCrash, panelAnchors, resetCrash, resetDamage, wear, type Hit, type HitResult } from '../src/damage/model'
import { createDamage } from '../src/damage/state'

type Dir = 'front' | 'rear' | 'left' | 'right' | 'roof'
/** Barrier hit at v km/h with a little rebound, the way physics reports it. */
function hit(s: CarSpec, dir: Dir, kmh: number, at = 0, over: Partial<Hit> = {}): Hit {
  const v = kmh / 3.6, zf = s.dims.wheelbase / 2 + s.dims.frontOverhang, zr = zf - s.dims.length, w = s.dims.width / 2, impulse = s.mass * v * 1.08
  const base = { front: [at, 0.45, zf, 0, 0, -1], rear: [at, 0.45, zr, 0, 0, 1], left: [w, 0.45, at, -1, 0, 0], right: [-w, 0.45, at, 1, 0, 0], roof: [0, s.dims.height, at, 0, -1, 0] }[dir]
  return { x: base[0], y: base[1], z: base[2], nx: base[3], ny: base[4], nz: base[5], impulse, closing: v, tangential: 0, energy: (impulse * v) / 2, other: 'static', spread: 0.5, ...over }
}
function crash(id: CarId, ...hits: [Dir, number, number?, Partial<Hit>?][]) {
  const s = CARS[id], d = createDamage(), c = createCrash(); let r!: HitResult
  for (const [dir, v, at, over] of hits) r = structuredClone(applyHit(s, d, c, hit(s, dir, v, at, over)))
  return { d, c, r, s }
}
const ids = Object.keys(CARS) as CarId[]

describe('crash model', () => {
  it('a parking knock is cosmetic only', () => {
    for (const id of ids) for (const dir of ['front', 'rear', 'left', 'right'] as Dir[]) {
      const { d, r } = crash(id, [dir, 7])
      expect(r.depth).toBe(0)
      expect(d).toEqual(createDamage())
    }
    // and stays so however often it happens
    const many = crash('meridian', ...Array.from({ length: 40 }, () => ['front', 7] as [Dir, number]))
    expect(many.d).toEqual(createDamage())
  })

  it('60 km/h into a wall crushes the front and holes the radiator, but the engine still runs', () => {
    for (const id of ['meridian', 'fulgor', 'stahl', 'sedan'] as CarId[]) {
      const { d, r, c } = crash(id, ['front', 60])
      expect(r.depth, id).toBeGreaterThan(0.4); expect(r.depth, id).toBeLessThan(0.75)
      expect(d.radiator, id).toBeLessThan(0.4)
      expect(d.engine, id).toBeGreaterThan(0.4)
      expect(d.detached).toContain('Bumper_F')
      expect(d.detached).not.toContain('Bumper_R')
      expect(d.onFire).toBe(false)
      expect(c.crack[0]).toBeGreaterThan(0.05)
      expect(r.lamps).toContain('Light_Head_L'); expect(r.lamps).not.toContain('Light_Tail_L')
    }
  })

  it('120 km/h into a wall kills the engine', () => {
    for (const id of ['meridian', 'fulgor', 'stahl', 'sedan'] as CarId[]) {
      const { d, r } = crash(id, ['front', 120])
      expect(d.engine, id).toBe(0); expect(r.engineDied).toBe(true)
      expect(d.radiator).toBe(0)
      expect(d.brokenGlass).toContain('Glass_Windshield')
    }
  })

  it('a rear hit hurts a rear-engined car more than a front-engined one', () => {
    expect(crash('stahl', ['rear', 60]).d.engine).toBeLessThan(crash('sedan', ['rear', 60]).d.engine - 0.2)
    expect(crash('sedan', ['rear', 60]).d.radiator).toBeGreaterThan(0.6)
  })

  it('a side hit bends the wheels on that side near the blow and spares the others', () => {
    const { d } = crash('meridian', ['left', 45, 1.2])
    expect(Math.abs(d.toe[0])).toBeGreaterThan(0.03)
    expect(d.camber[0]).toBeLessThan(-0.05)
    expect(d.toe[1]).toBe(0); expect(d.toe[3]).toBe(0)
    expect(Math.abs(d.toe[2])).toBeLessThan(Math.abs(d.toe[0]) * 0.3)
    expect(d.brokenGlass).toContain('Glass_Side_L'); expect(d.brokenGlass).not.toContain('Glass_Side_R')
  })

  it('a hard side hit at a wheel takes the tyre, a harder one the wheel', () => {
    expect(crash('meridian', ['right', 60, 1.33]).d.blown[1]).toBe(true)
    const big = crash('meridian', ['right', 110, 1.33]).d
    expect(big.wheelOff[1]).toBe(true); expect(big.wheelOff[0]).toBe(false)
  })

  it('absorbed energy and crush never fall as the impulse rises', () => {
    for (const id of ids) for (const dir of ['front', 'rear', 'left', 'roof'] as Dir[]) {
      let e = -1, x = -1, body = 2
      for (let v = 2; v <= 260; v += 3) {
        const { r, d } = crash(id, [dir, v])
        expect(r.absorbed).toBeGreaterThanOrEqual(e); expect(r.depth).toBeGreaterThanOrEqual(x); expect(d.body).toBeLessThanOrEqual(body)
        e = r.absorbed; x = r.depth; body = d.body
      }
      expect(x).toBeLessThan(1)
    }
  })

  it('mirrored hits give mirrored damage', () => {
    const swap = (n: string) => n.replace(/L$/, '#').replace(/R$/, 'L').replace(/#$/, 'R')
    // Bumper_R is the rear one, not a right-hand part
    const mirror = (a: string[]) => a.map((n) => (n === 'Bumper_R' || n.startsWith('Glass_Rear') ? n : swap(n))).sort()
    for (const [a, b, at] of [['left', 'right', 1.1], ['left', 'right', -0.9]] as [Dir, Dir, number][]) for (const v of [30, 55, 90]) {
      const l = crash('fulgor', [a, v, at]), r = crash('fulgor', [b, v, at])
      for (const [i, j] of [[0, 1], [2, 3]]) { expect(l.d.toe[i]).toBeCloseTo(-r.d.toe[j], 9); expect(l.d.camber[i]).toBeCloseTo(r.d.camber[j], 9); expect(l.d.blown[i]).toBe(r.d.blown[j]); expect(l.d.wheelOff[i]).toBe(r.d.wheelOff[j]) }
      expect([l.d.engine, l.d.radiator, l.d.steering, l.d.body]).toEqual([r.d.engine, r.d.radiator, r.d.steering, r.d.body])
      expect(mirror(l.d.detached)).toEqual([...r.d.detached].sort()); expect(mirror(l.d.brokenGlass)).toEqual([...r.d.brokenGlass].sort())
    }
    const l = crash('meridian', ['front', 50, 0.6]), r = crash('meridian', ['front', 50, -0.6])
    expect(l.d.toe[0]).toBeCloseTo(-r.d.toe[1], 9); expect(l.r.lamps.map(swap).sort()).toEqual([...r.r.lamps].sort())
  })

  it('a second hit on crushed metal digs in less', () => {
    const one = crash('meridian', ['front', 50]).r.depth, two = crash('meridian', ['front', 50], ['front', 50]).r.depth
    expect(two).toBeGreaterThan(0); expect(two).toBeLessThan(one * 0.6)
  })

  it('an offset frontal takes out one headlight, a full frontal both', () => {
    const l = crash('sedan', ['front', 35, 0.75, { spread: 0.35 }]).r.lamps
    expect(l).toContain('Light_Head_L'); expect(l).not.toContain('Light_Head_R')
    expect(crash('sedan', ['front', 50]).r.lamps).toEqual(expect.arrayContaining(['Light_Head_L', 'Light_Head_R']))
  })

  it('only a violent wreck catches fire', () => {
    expect(crash('meridian', ['front', 110]).d.onFire).toBe(false)
    expect(crash('meridian', ['front', 160]).d.onFire).toBe(true)
  })

  it('two cars share the energy', () => {
    expect(crash('meridian', ['front', 60, 0, { other: 'vehicle' }]).r.absorbed).toBeLessThan(crash('meridian', ['front', 60]).r.absorbed * 0.52)
  })

  it('loose panels tear off at speed, not in a car park', () => {
    const d = createDamage(), c = createCrash(), off: (typeof PANELS)[number][] = [], i = PANELS.indexOf('Hood')
    c.panel[i] = 1; c.stress[i] = 0.7
    for (let t = 0; t < 600; t++) wear(d, c, 0.1, 5, 90, true, off)
    expect(d.detached).toEqual([])
    for (let t = 0; t < 600 && !d.detached.length; t++) wear(d, c, 0.1, 50, 90, true, off)
    expect(d.detached).toEqual(['Hood'])
  })

  it('the hood stays shut until the nose is really crushed', () => {
    const i = PANELS.indexOf('Hood')
    for (const id of ['meridian', 'fulgor', 'stahl'] as CarId[]) {
      // bumps in traffic, bollards and cafe tables, one after the other
      const bumps = crash(id, ...Array.from({ length: 6 }, (_, k) => ['front', 20, (k % 3) * 0.6 - 0.6] as [Dir, number, number]))
      expect(bumps.c.panel[i], id).toBe(0)
      expect(crash(id, ['front', 30]).c.panel[i], id).toBe(0)
      expect(crash(id, ['front', 90, 0.3, { other: 'prop', spread: 0, impulse: 1500, energy: 18000 }]).c.panel[i], id).toBe(0)
      expect(crash(id, ['front', 65]).c.panel[i], id).toBeGreaterThan(0)
    }
    // on its safety catch the wind can pull as long as it likes
    const d = createDamage(), c = createCrash(); c.panel[i] = 1; c.stress[i] = 0.5
    for (let t = 0; t < 3000; t++) wear(d, c, 0.1, 90, 90, true, [])
    expect(d.detached).toEqual([])
  })

  it('overheating slowly kills the engine; repair undoes everything', () => {
    const { d, c } = crash('meridian', ['front', 130], ['left', 90, 1.3])
    resetDamage(d); resetCrash(c)
    expect(d).toEqual(createDamage()); expect(c).toEqual(createCrash())
    for (let t = 0; t < 1200; t++) wear(d, c, 0.1, 30, 140, true, [])
    expect(d.engine).toBeLessThan(0.2)
  })

  it('has an anchor for every panel', () => { for (const id of ids) expect(panelAnchors(CARS[id])).toHaveLength(PANELS.length) })
})
