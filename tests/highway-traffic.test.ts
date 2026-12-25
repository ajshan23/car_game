import { beforeAll, describe, expect, it } from 'vitest'
import { events, type CollisionEvent } from '../src/core/events'
import { FIXED_DT } from '../src/core/loop'
import { runtime } from '../src/core/runtime'
import type { VehicleState } from '../src/core/types'
import { AHEAD, FAR, FULL, HighwaySim, type HighwayDriver } from '../src/npc/highway/sim'
import { Simulation } from '../src/physics/simulation'
import { LANES, RAIL, deltaH, highwayHere, highwayPos, highwayYaw, onHighway } from '../src/world/highway/layout'
import { arena } from '../src/world/layout'
import { FakePhysics, overlap } from './npc.fake'

const xz = { x: 0, z: 0 }, at = highwayHere(), DT = 1 / 30, KMH = 1 / 3.6
/** out of everybody's way, for tests about the traffic among itself */
const SHOULDER = 14.2

/** The ring with the player's car on rails: `v` and `lat` are whatever the test says. */
class Road {
  readonly phys = new FakePhysics()
  readonly me: VehicleState
  readonly sim: HighwaySim
  s = 40; t = 0; horns: string[] = []; reused: string[] = []; spawned = 0
  /** nearest any car appeared after the start, and most that appeared in one frame */
  nearest = Infinity; most = 0
  constructor(public v: number, public lat: number = SHOULDER, seed = 11, hidden = false) {
    this.me = this.phys.spawnVehicle({ id: 'player', carId: 'meridian', kind: 'player', ...highwayPos(this.s, lat, xz), yaw: highwayYaw(this.s), speed: v })
    const real = this.phys.spawnVehicle.bind(this.phys)
    this.phys.spawnVehicle = (o) => { this.spawned++; if (this.t > 0) this.nearest = Math.min(this.nearest, Math.hypot(o.x - this.me.position.x, o.z - this.me.position.z)); return real(o) }
    this.sim = new HighwaySim(this.phys, { horn: (d) => this.horns.push(d.id), hidden: () => hidden, recycled: (d) => this.reused.push(d.id) }, seed)
  }
  step(density = 1) {
    this.spawned = 0
    this.sim.update(DT, this.me, density); this.phys.step(DT)
    if (this.t > 0) this.most = Math.max(this.most, this.spawned)
    this.s += this.v * DT; this.t += DT
    highwayPos(this.s, this.lat, xz); this.me.position.set(xz.x, 0, xz.z); this.me.speed = this.v; this.phys.yaw.set('player', highwayYaw(this.s)); this.phys.pose(this.me)
  }
  /** metres up the ring from the player */
  x(d: HighwayDriver) { onHighway(d.car.position.x, d.car.position.z, at); return deltaH(this.s, at.s) }
  touching() { let n = 0; const { drivers } = this.sim; for (let a = 0; a < drivers.length; a++) for (let b = a + 1; b < drivers.length; b++) if (overlap(this.phys, drivers[a].car, drivers[b].car)) n++; return n }
}
const crash = (vehicleId: string, closing: number, other: CollisionEvent['other'] = 'barrier'): CollisionEvent =>
  ({ vehicleId, other, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 1, impulse: 1500 * closing, closing, tangential: 0, tx: 0, ty: 0, tz: 0, energy: 750 * closing * closing })

describe('highway traffic', () => {
  for (const kmh of [100, 300]) it(`fills the road ahead of a player at ${kmh} km/h for four minutes, and nobody touches`, () => {
    const r = new Road(kmh * KMH)
    let touches = 0, own = 0, oncoming = 0, n = 0, abreast = 0, longest = 0, emptiest = 0, wrongSide = 0
    for (let i = 0; i < 240 / DT; i++) {
      r.step()
      if (i % 6 === 0) touches += r.touching()
      let first = Infinity, wall = false
      for (const d of r.sim.drivers) {
        const x = r.x(d)
        if (at.lat * d.dir < LANES[0] - 1 || d.car.speed < 0) wrongSide++
        if (x > 0 && x < AHEAD) { if (d.dir > 0) { own++; first = Math.min(first, x) } else oncoming++ }
        // the road is closed when a car in the middle has one on either side
        if (d.dir > 0 && d.lane === 1) wall ||= [0, 2].every((k) => r.sim.drivers.some((o) => o.dir > 0 && o.lane === k && Math.abs(o.q - d.q) < 9))
      }
      n++; emptiest = Math.max(emptiest, first); abreast = wall ? abreast + DT : 0; longest = Math.max(longest, abreast)
    }
    expect(touches).toBe(0); expect(wrongSide).toBe(0)
    // 26 cars from 180 m behind to 650 m ahead make 20 ahead, 12 from 120 m behind make 10
    expect(own / n).toBeGreaterThan(13); expect(own / n).toBeLessThan(24)
    expect(oncoming / n).toBeGreaterThan(7); expect(oncoming / n).toBeLessThan(13)
    expect(emptiest).toBeLessThan(260); expect(longest).toBeLessThan(10)
    expect(r.nearest).toBeGreaterThan(FAR - 8); expect(r.most).toBe(1)
    expect(r.sim.drivers.length).toBeLessThanOrEqual(Math.ceil(FULL[0] * 1.3) + Math.ceil(FULL[1] * 1.3))
    // most arrivals are cars that were passed a moment ago
    expect(r.reused.length).toBeGreaterThan(100)
  }, 20000)

  it('drives at lane speeds: slow on the right, fast on the left, heavy vehicles out of the fast lane', () => {
    const r = new Road(150 * KMH), sum = [0, 0, 0], n = [0, 0, 0]
    for (let i = 0; i < 90 / DT; i++) { r.step(); for (const d of r.sim.drivers) { if (d.from < 0 && d.lane < 3) { sum[d.lane] += d.v / KMH; n[d.lane]++ } if (d.lane === 0) expect(['van', 'bus']).not.toContain(d.carId) } }
    const [fast, middle, slow] = sum.map((s, k) => s / n[k])
    expect(fast).toBeGreaterThan(112); expect(fast).toBeLessThan(142); expect(middle).toBeGreaterThan(97); expect(middle).toBeLessThan(118); expect(slow).toBeGreaterThan(78); expect(slow).toBeLessThan(100)
  })

  it('leaves the player alone at the start, whatever the seed', () => {
    for (let seed = 0; seed < 60; seed++) {
      const r = new Road(27, LANES[2], seed), nose = r.me.spec.dims.wheelbase / 2 + r.me.spec.dims.frontOverhang
      r.sim.update(DT, r.me, seed % 2 ? 1 : 0.4)
      expect(r.sim.drivers.length).toBeGreaterThan(seed % 2 ? 26 : 9); expect(r.touching()).toBe(0)
      for (const d of r.sim.drivers) if (d.dir > 0) { const x = r.x(d); expect(x > 0 ? x - d.tail - nose > 60 : -x - d.nose - (r.me.spec.dims.length - nose) > 30, `seed ${seed}: ${x}`).toBe(true) }
    }
  })

  it('follows the traffic setting, down to an empty road', () => {
    for (const [density, lo, hi] of [[0.6, 17, 30], [0.21, 4, 12], [0, 0, 0]]) {
      const r = new Road(200 * KMH); let n = 0, seen = 0
      for (let i = 0; i < 60 / DT; i++) { r.step(density); n += r.sim.drivers.length; seen = Math.max(seen, r.sim.drivers.filter((d) => d.dir < 0).length) }
      expect(n * DT / 60).toBeGreaterThanOrEqual(lo); expect(n * DT / 60).toBeLessThanOrEqual(hi); if (density) expect(seen).toBeGreaterThan(0)
    }
  })

  it('indicates first, then changes lane, and never into the path of the player', () => {
    let changes = 0, unannounced = 0, rude = 0
    for (const lane of [0, 1, 2]) {
      const r = new Road(220 * KMH, LANES[lane], 3 + lane), lit = new Map<HighwayDriver, number>(), was = new Map<HighwayDriver, number>()
      for (let i = 0; i < 90 / DT; i++) {
        r.step()
        for (const d of r.sim.drivers) {
          const before = was.get(d) ?? d.lane, side = d.lane < before ? 1 : -1
          if (d.lane !== before && d.from === before) {
            changes++
            if ((lit.get(d) ?? 0) * side < 0.4) unannounced++
            const gap = d.q - d.rear - r.me.spec.dims.length / 2
            // somebody between the two is in the player's way first
            if (d.dir > 0 && d.lane === lane && gap > 0 && gap / (r.v - d.v) < 5 && !r.sim.drivers.some((o) => o.dir > 0 && o.lane === lane && o.q > 0 && o.q < d.q)) rude++
          }
          was.set(d, d.lane)
          const c = d.car.controls.indicator
          lit.set(d, c === 0 ? 0 : (Math.sign(lit.get(d) ?? 0) === c ? lit.get(d)! : 0) + c * DT)
        }
      }
    }
    expect(changes).toBeGreaterThan(60); expect(unannounced).toBe(0); expect(rude).toBe(0)
  })

  it('a driver in the fast lane lets a fast player past, and stays there for a slow one', () => {
    const go = (kmh: number) => {
      const r = new Road(33, LANES[0]); r.step(0)
      const d = r.sim.add(1, 0, 90, 'sedan', 33); d.rest = 30 // no wish of its own to change lane
      for (let i = 0; i < 14 / DT && d.lane === 0; i++) { r.v = kmh * KMH; r.step(0) }
      return d
    }
    const moved = go(150)
    expect(moved.lane).toBe(1); expect(moved.car.controls.indicator).toBe(-1)
    expect(go(100).lane).toBe(0)
  })

  it('brakes and honks when the player cuts in', () => {
    const r = new Road(24, LANES[0], 11); r.step(0)
    const d = r.sim.add(1, 1, -15, 'suv', 31); let hardest = 0, hit = false
    for (let i = 0; i < 8 / DT; i++) { r.lat = Math.min(LANES[1], r.lat + 2.5 * DT); r.step(0); hardest = Math.min(hardest, d.car.longG); hit ||= overlap(r.phys, d.car, r.me) }
    expect(hit).toBe(false); expect(hardest).toBeLessThan(-0.35); expect(r.horns).toContain(d.id); expect(d.car.speed).toBeLessThan(26)
  })

  it('gets round a stopped car in any lane without hitting it', () => {
    for (const lane of [0, 1, 2]) {
      const r = new Road(27, LANES[lane], 2 + lane), was = new Map<HighwayDriver, number>(); let hits = 0, touches = 0, past = 0
      for (let i = 0; i < 100 / DT; i++) {
        r.v = Math.max(0, r.v - 5 * DT); r.step()
        for (const d of r.sim.drivers) if (d.dir > 0) { const x = r.x(d); if (overlap(r.phys, d.car, r.me)) hits++; if ((was.get(d) ?? 0) < 0 && x >= 0) past++; was.set(d, x) }
        if (i % 6 === 0) touches += r.touching()
      }
      expect(hits, `lane ${lane}`).toBe(0); expect(touches, `lane ${lane}`).toBe(0); expect(past, `lane ${lane}`).toBeGreaterThan(30)
    }
  }, 20000)

  it('squeezes past on the hard shoulder when every lane is closed', () => {
    const r = new Road(0); r.step(0)
    const wrecks = [0, 1, 2].map((k) => { const d = r.sim.add(1, k, 90 + k * 3, 'suv', 0); d.mode = 'wreck'; return d }), was = new Map<HighwayDriver, number>(); let touches = 0, past = 0
    r.sim['filled'] = false
    for (let i = 0; i < 120 / DT; i++) {
      r.step(); if (i % 6 === 0) touches += r.touching()
      for (const d of r.sim.drivers) if (d.dir > 0) { const x = r.x(d); if ((was.get(d) ?? 100) < 90 && x >= 90) past++; was.set(d, x) }
    }
    expect(touches).toBe(0); expect(past).toBeGreaterThan(8)
    for (const w of wrecks) expect(r.sim.drivers).toContain(w)
  }, 20000)

  it('stops with the hazards on after a crash, carries on if it can, and a wreck goes when nobody sees it', () => {
    const r = new Road(0); r.step(0)
    const d = r.sim.add(1, 2, 80, 'taxi', 25), w = r.sim.add(1, 1, 100, 'sedan', 28)
    r.sim.onCollision(crash(d.id, 2)); expect(d.mode).toBe('drive'); expect(r.horns).toContain(d.id)
    r.sim.onCollision(crash(d.id, 6)); w.car.damage.engine = 0.1; r.sim.onCollision(crash(w.id, 20, 'vehicle'))
    for (let i = 0; i < 4 / DT; i++) r.step(0)
    expect(d.mode).toBe('stunned'); expect(d.car.controls.indicator).toBe(2)
    for (let i = 0; i < 30 / DT; i++) r.step(0)
    expect(d.mode).toBe('drive'); expect(d.car.speed).toBeGreaterThan(10); expect(d.car.controls.indicator).not.toBe(2)
    expect(w.mode).toBe('wreck'); expect(w.car.speed).toBeLessThan(0.1); expect(r.sim.drivers).toContain(w)
    // the player drives on; a dented car never comes back as a new one
    r.v = 60
    for (let i = 0; i < 12 / DT; i++) r.step(1)
    expect(r.sim.drivers).not.toContain(w); expect(r.reused).not.toContain(w.id); expect(r.phys.vehicles.has(w.id)).toBe(false)
  })

  it('makes room where the player is put back on the road, and leaves nothing behind when it is cleared', () => {
    const r = new Road(0, LANES[1]); r.step(0)
    const near = r.sim.add(1, 1, -40, 'sedan', 30), other = r.sim.add(1, 2, -40, 'sedan', 25), far = r.sim.add(1, 1, -200, 'sedan', 30)
    const joining = r.sim.add(1, 2, -70, 'sedan', 34); joining.lane = 1; joining.from = 2
    r.sim.makeRoom(r.me)
    expect(r.sim.drivers).not.toContain(joining)
    expect(r.sim.drivers).not.toContain(near); expect(r.sim.drivers).toContain(other); expect(r.sim.drivers).toContain(far)
    r.sim.clear()
    expect(r.sim.drivers.length).toBe(0); expect([...r.phys.vehicles.keys()]).toEqual(['player'])
  })

  it('costs next to nothing', () => {
    const r = new Road(200 * KMH); for (let i = 0; i < 300; i++) r.step()
    let spent = 0
    for (let i = 0; i < 1500; i++) { const t = performance.now(); r.sim.update(DT, r.me, 1); spent += performance.now() - t; r.phys.step(DT) }
    expect(spent / 1500).toBeLessThan(0.4)
  })
})

describe('highway traffic in the real physics', () => {
  const phys = new Simulation({ ground: 'city' })
  beforeAll(async () => { await phys.init(); arena.highway = true; phys.buildHighway(); return () => { phys.reset(); arena.highway = false; runtime.env.wetness = 0 } })
  it('thirty cars keep to their lanes for a minute, also in the wet, and touch nothing', () => {
    phys.reset(); runtime.env.wetness = 0.8
    const v = 110 * KMH, me = phys.spawnVehicle({ id: 'player', carId: 'sedan', kind: 'player', fidelity: 'simple', ...highwayPos(40, SHOULDER, xz), yaw: highwayYaw(40), speed: v })
    const sim = new HighwaySim(phys, { horn: () => {}, hidden: () => true }, 5), hits: string[] = []
    const off = events.on('collision', (e) => { if (e.other !== 'ground') hits.push(`${e.vehicleId} ${e.other} ${e.closing.toFixed(1)}`) })
    let worst = 0, widest = 0, slowest = Infinity, n = 0
    for (let i = 0; i < 60 * 60; i++) {
      onHighway(me.position.x, me.position.z, at); highwayPos(at.s + 40, SHOULDER, xz); phys.setTarget('player', v, xz.x, xz.z)
      sim.update(1 / 60, me, 0.8, 0.8); phys.step(FIXED_DT); phys.step(FIXED_DT); phys.interpolate(1)
      n += sim.drivers.length
      if (i % 5 === 0) for (const d of sim.drivers) { onHighway(d.car.position.x, d.car.position.z, at); widest = Math.max(widest, Math.abs(at.lat)); if (d.from < 0) worst = Math.max(worst, Math.abs(at.lat * d.dir - LANES[d.lane])); slowest = Math.min(slowest, d.car.speed) }
    }
    off()
    expect(hits).toEqual([]); expect(n / 3600).toBeGreaterThan(24)
    expect(worst).toBeLessThan(0.65); expect(widest).toBeLessThan(RAIL - 3); expect(slowest / KMH).toBeGreaterThan(55)
  }, 20000)
})
