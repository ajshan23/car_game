import { beforeAll, describe, expect, it } from 'vitest'
import { FIXED_DT } from '../src/core/loop'
import { runtime } from '../src/core/runtime'
import { Simulation } from '../src/physics/simulation'
import { HIGHWAY_LENGTH, HIGHWAY_N, HIGHWAY_STEP, LANES, RAIL, deltaH, highwayAt, highwayGrade, highwayHeight, highwayHere, highwayPos, highwayY, highwayYaw, onHighway, sampleHighway } from '../src/world/highway/layout'
import { arena, sampleSurface, surfaceHeight } from '../src/world/layout'

const p = { x: 0, z: 0 }, here = highwayHere()
describe('highway route', () => {
  it('closes, and every bend and climb can be taken at 300 km/h', () => {
    expect(HIGHWAY_LENGTH).toBeGreaterThan(8500); expect(HIGHWAY_LENGTH).toBeLessThan(11000)
    let tight = 0, steep = 0, left = 0, right = 0
    for (let i = 0; i < HIGHWAY_N; i++) {
      const s = i * HIGHWAY_STEP, a = highwayAt(s), b = highwayAt(s + HIGHWAY_STEP)
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(HIGHWAY_STEP, 1)
      tight = Math.max(tight, Math.abs(a.k)); steep = Math.max(steep, Math.abs(highwayGrade(s))); if (a.k > 0) right++; else left++
    }
    expect(1 / tight).toBeGreaterThan(500); expect(steep).toBeLessThan(0.05)
    // not just one endless bend
    expect(Math.min(left, right) / HIGHWAY_N).toBeGreaterThan(0.08)
  })
  it('finds its way back from world to road, without jumps', () => {
    for (let k = 0; k < 4000; k++) {
      const s = (k * 137.31) % HIGHWAY_LENGTH, lat = ((k * 7.77) % 60) - 30
      highwayPos(s, lat, p); onHighway(p.x, p.z, here)
      expect(Math.abs(deltaH(here.s, s))).toBeLessThan(0.02); expect(Math.abs(here.lat - lat)).toBeLessThan(0.02)
    }
    let last = NaN
    for (let k = 0; k < 4000; k++) { highwayPos(1000 + k * 0.05, 10, p); onHighway(p.x, p.z, here); if (k) expect(here.s - last).toBeCloseTo(0.05, 2); last = here.s }
  })
  it('has the road at the height it says, a smooth verge, and positive curvature to the right', () => {
    for (let k = 0; k < 300; k++) {
      const s = k * 31.7
      for (const lat of [-15, 3, 12]) { highwayPos(s, lat, p); expect(highwayHeight(p.x, p.z)).toBeCloseTo(highwayY(s), 2) }
      let y = highwayY(s)
      for (let lat = 16; lat < 300; lat += 1) { highwayPos(s, lat, p); const h = highwayHeight(p.x, p.z); expect(Math.abs(h - y)).toBeLessThan(1.2); y = h }
    }
    const i = Array.from({ length: HIGHWAY_N }, (_, q) => q).reduce((a, b) => (highwayAt(b * HIGHWAY_STEP).k > highwayAt(a * HIGHWAY_STEP).k ? b : a)), s = i * HIGHWAY_STEP
    const a = highwayAt(s), b = highwayAt(s + 40)
    expect((b.x - a.x) * -a.tz + (b.z - a.z) * a.tx).toBeGreaterThan(0)
  })
  it('answers for the ground only while it is the live map', () => {
    highwayPos(500, 7, p); const city = surfaceHeight(p.x, p.z)
    arena.highway = true
    expect(surfaceHeight(p.x, p.z)).toBeCloseTo(highwayY(500), 2); expect(sampleSurface(p.x, p.z).type).toBe('asphalt'); expect(sampleSurface(p.x, p.z).ny).toBeGreaterThan(0.99)
    arena.highway = false
    expect(surfaceHeight(p.x, p.z)).toBe(city)
  })
  it('is cheap enough to ask for every wheel of every car', () => {
    const o = sampleSurface(0, 0), t = performance.now()
    for (let k = 0; k < 100000; k++) { highwayPos(k * 3.3, (k % 30) - 15, p); sampleHighway(p.x, p.z, o) }
    expect(performance.now() - t).toBeLessThan(400)
  })
})

describe('driving on it', () => {
  const sim = new Simulation({ ground: 'city' })
  beforeAll(async () => { await sim.init(); arena.highway = true; sim.buildHighway(); return () => { arena.highway = false } })
  const go = (s: number, lat: number, kmh: number, transmission: 'auto' | 'manual' | 'sequential' = 'auto') => {
    sim.reset(); runtime.env.windX = runtime.env.windZ = 0
    return sim.spawnVehicle({ id: 'p', carId: 'meridian', kind: 'player', transmission, assists: { abs: true, tc: true, stability: true, autoClutch: transmission !== 'manual' }, ...highwayPos(s, lat, p), yaw: highwayYaw(s), speed: kmh / 3.6 })
  }
  it('a car holds its lane at 270 km/h with its wheels on the ground', () => {
    const c = go(0, LANES[1], 270); let worst = 0, air = 0
    for (let i = 0; i < 120 * 20; i++) {
      onHighway(c.position.x, c.position.z, here)
      const ahead = highwayPos(here.s + 45, LANES[1], { x: 0, z: 0 }), q = c.quaternion, yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y))
      const want = Math.atan2(ahead.x - c.position.x, ahead.z - c.position.z), err = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw))
      sim.setControls('p', { throttle: c.speed < 75 ? 1 : 0.3, steer: Math.max(-1, Math.min(1, err * 1.6)) }); sim.step(FIXED_DT); sim.interpolate(1)
      if (i > 240) worst = Math.max(worst, Math.abs(here.lat - LANES[1])); if (c.wheels.every((w) => !w.onGround)) air++
    }
    expect(c.speed * 3.6).toBeGreaterThan(240); expect(worst).toBeLessThan(1.3); expect(air).toBe(0); expect(c.damage.body).toBe(1)
  })
  it('no barrier lets a car through, and scraping along one does not stop it dead', () => {
    for (const [steer, kmh] of [[1, 200], [-1, 200], [0.3, 300], [-0.3, 300]]) for (const s of [0, 3000, 6500]) {
      const c = go(s, LANES[1], kmh); let out = 0
      for (let i = 0; i < 120 * 5; i++) { sim.setControls('p', { throttle: 1, steer: i < 60 ? steer : 0 }); sim.step(FIXED_DT); sim.interpolate(1); onHighway(c.position.x, c.position.z, here); out = Math.max(out, Math.abs(here.lat), -here.lat * 9) }
      expect(out, `steer ${steer} at ${kmh}, s ${s}`).toBeLessThan(RAIL)
    }
  })
  it('a rolling start works with every gearbox', () => {
    for (const t of ['auto', 'sequential', 'manual'] as const) {
      const c = go(40, LANES[2], 97, t)
      for (let i = 0; i < 120 * 2; i++) { sim.setControls('p', { throttle: 0.5 }); sim.step(FIXED_DT) }
      expect(c.engineOn, t).toBe(true); expect(c.speed * 3.6, t).toBeGreaterThan(90); expect(c.rpm, t).toBeLessThan(c.spec.engine.redline)
    }
  })
})
