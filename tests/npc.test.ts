import { describe, expect, it } from 'vitest'
import type { CollisionEvent, GameEvents } from '../src/core/events'
import { signalColor } from '../src/core/signals'
import type { VehicleState } from '../src/core/types'
import { planCrowd, STRIDE } from '../src/npc/crowd/plan'
import { CrowdReactions } from '../src/npc/crowd/reactions'
import { newSample } from '../src/npc/path'
import { WALK_LINKS, WALK_NODES } from '../src/npc/peds/graph'
import { cycleLength, legSample, writePose, type PoseInput } from '../src/npc/peds/pose'
import { PedSim, type Ped } from '../src/npc/peds/sim'
import { CONNECTORS, LANES } from '../src/npc/traffic/lanes'
import { TrafficSim, type TrafficView } from '../src/npc/traffic/sim'
import { createWalkers } from '../src/npc/walkers'
import { STANDS, roadSDF, seatsPerRow } from '../src/world/layout'
import { FakePhysics, overlap } from './npc.fake'

const everywhere: TrafficView = { x: 0, z: 165, visible: () => false }
/** nobody is recycled while the camera is on them */
const watched: TrafficView = { ...everywhere, visible: () => true }
const crash = (vehicleId: string, closing: number, at: { x: number; z: number }, other: CollisionEvent['other'] = 'static'): CollisionEvent =>
  ({ vehicleId, other, x: at.x, y: 0.5, z: at.z, nx: 0, ny: 0, nz: 1, impulse: 1500 * closing, closing, tangential: 0, tx: 0, ty: 0, tz: 0, energy: 750 * closing * closing })

describe('road graph', () => {
  it('drives on the right, keeps lanes on tarmac and joins them without a jump', () => {
    const p = newSample(), q = newSample()
    for (const l of LANES) {
      expect(l.next.length, `lane ${l.id} leads somewhere`).toBeGreaterThan(0)
      l.path.at(l.len / 2, p)
      expect(roadSDF(p.x, p.z)).toBeLessThan(-1.5)
      // the opposite direction lies to the left
      expect(roadSDF(p.x + p.tz * 3.5, p.z - p.tx * 3.5)).toBeLessThan(-1.5)
    }
    for (const c of CONNECTORS) {
      c.from.path.at(c.from.len, p); c.path.at(0, q)
      expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(0.1)
      expect(p.tx * q.tx + p.tz * q.tz).toBeGreaterThan(0.99)
      c.path.at(c.len, p); c.to.path.at(0, q)
      expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(0.1)
      expect(p.tx * q.tx + p.tz * q.tz).toBeGreaterThan(0.99)
    }
  })
})

describe('traffic', () => {
  it('flows for ten minutes: nobody runs a red, nobody touches, nothing locks up', () => {
    const phys = new FakePhysics()
    let reds = 0, crossings = 0
    const sim = new TrafficSim(phys, phys.vehicles, { horn: () => {}, crossed: (_d, _c, color) => { crossings++; if (color === 'red') reds++ } })
    const dt = 1 / 30, perMinute: number[] = []
    let touches = 0, longest = 0, dist = 0
    for (let i = 0; i < 600 / dt; i++) {
      sim.update(dt, i * dt, 40, everywhere, undefined, null); phys.step(dt)
      for (const d of sim.drivers) { dist += d.car.speed * dt; longest = Math.max(longest, d.still) }
      if (i % 8 === 0) for (let a = 0; a < sim.drivers.length; a++) for (let b = a + 1; b < sim.drivers.length; b++) if (overlap(phys, sim.drivers[a].car, sim.drivers[b].car)) touches++
      if ((i + 1) % (60 / dt) === 0) { perMinute.push(crossings); crossings = 0 }
    }
    expect(sim.drivers.length).toBe(40)
    expect(reds).toBe(0)
    expect(touches).toBe(0)
    expect(longest).toBeLessThan(62) // two full signal cycles
    for (const n of perMinute) expect(n).toBeGreaterThan(60)
    expect(dist / 600 / 40).toBeGreaterThan(5.5)
  }, 60000)

  const player = (phys: FakePhysics, x: number, z: number, yaw: number, speed: number) => {
    const v = phys.spawnVehicle({ id: 'player', carId: 'meridian', kind: 'player', x, z, yaw, speed })
    phys.pose(v)
    return v
  }
  it('gets round a parked supercar that blocks a lane', () => {
    const phys = new FakePhysics(), lane = LANES.find((l) => l.road === 'st-90' && l.idx === 1 && l.len > 110)!, p = newSample()
    lane.path.at(60, p)
    const me = player(phys, p.x, p.z, Math.atan2(p.tx, p.tz), 0)
    const sim = new TrafficSim(phys, phys.vehicles, { horn: () => {} })
    sim.update(1 / 30, 0, 0, watched, me, null)
    const d = sim.add(lane, 12, 'sedan')
    let hit = false, passed = false
    for (let i = 0; i < 30 * 40 && !passed; i++) {
      sim.update(1 / 30, i / 30, 1, watched, me, null); phys.step(1 / 30)
      hit ||= overlap(phys, d.car, me)
      passed = d.seg !== lane && d.seg !== lane.sibling || d.s > 75
    }
    expect(hit).toBe(false)
    expect(passed).toBe(true)
  })
  it('brakes and honks when the player cuts across', () => {
    const phys = new FakePhysics(), lane = LANES.find((l) => l.road === 'st-90' && l.idx === 0 && l.len > 110)!, p = newSample()
    let horns = 0
    const sim = new TrafficSim(phys, phys.vehicles, { horn: () => { horns++ } })
    sim.update(1 / 30, 0, 0, watched, undefined, null)
    const d = sim.add(lane, 20, 'suv', 13)
    lane.path.at(55, p)
    // crosses at right angles and arrives at the same moment
    const me = player(phys, p.x + p.tz * 36, p.z - p.tx * 36, Math.atan2(-p.tz, p.tx), 14)
    let slowest = 99, hit = false
    for (let i = 0; i < 120; i++) {
      sim.update(1 / 30, 1 + i / 30, 1, watched, me, null); phys.setTarget('player', 14, me.position.x - p.tz * 20, me.position.z + p.tx * 20); phys.step(1 / 30)
      slowest = Math.min(slowest, d.car.speed); hit ||= overlap(phys, d.car, me)
    }
    expect(hit).toBe(false)
    expect(slowest).toBeLessThan(6)
    expect(horns).toBeGreaterThan(0)
  })
  it('stops with hazards on after a crash, then carries on if the car still drives', () => {
    const phys = new FakePhysics(), lane = LANES.find((l) => l.road === 'st-240')!
    const sim = new TrafficSim(phys, phys.vehicles, { horn: () => {} })
    sim.update(1 / 30, 0, 0, watched, undefined, null)
    const d = sim.add(lane, 30, 'taxi', 10), seen = new Set<number>()
    sim.onCollision(crash(d.id, 5, d.car.position))
    let stopped = false, resumed = false
    for (let i = 0; i < 30 * 40; i++) {
      sim.update(1 / 30, i / 30, 1, watched, undefined, null); phys.step(1 / 30)
      if (d.mode === 'stunned') { seen.add(d.car.controls.indicator); stopped ||= d.car.speed < 0.1 } else if (stopped && d.car.speed > 3) resumed = true
    }
    expect(stopped && seen.has(2)).toBe(true)
    expect(resumed).toBe(true)
    d.car.damage.engine = 0.1
    sim.onCollision(crash(d.id, 12, d.car.position))
    for (let i = 0; i < 90; i++) { sim.update(1 / 30, 50 + i / 30, 1, watched, undefined, null); phys.step(1 / 30) }
    expect(d.mode).toBe('wreck')
  })
  it('yields to somebody on foot in the road', () => {
    const phys = new FakePhysics(), lane = LANES.find((l) => l.road === 'st-90' && l.idx === 1 && l.len > 110)!, p = newSample(), w = createWalkers(2)
    lane.path.at(60, p); w.count = 1; w.x[0] = p.x; w.z[0] = p.z; w.onRoad[0] = 1
    const sim = new TrafficSim(phys, phys.vehicles, { horn: () => {} })
    sim.update(1 / 30, 0, 0, watched, undefined, w)
    const d = sim.add(lane, 15, 'van', 12)
    for (let i = 0; i < 200; i++) { sim.update(1 / 30, i / 30, 1, watched, undefined, w); phys.step(1 / 30) }
    const q = d.car.position
    expect((p.x - q.x) * p.tx + (p.z - q.z) * p.tz).toBeGreaterThan(d.front + 0.5)
  })
})

const quiet = { rain: 0, wetness: 0 }
const pedWorld = (vehicles: Map<string, VehicleState>, mode: 'race' | 'freeroam' = 'freeroam', env = quiet) => ({ vehicles, playerId: 'player', env, mode, props: [] })
const newPeds = (n = 128) => { const log: [string, unknown][] = [], w = createWalkers(n); return { w, log, sim: new PedSim(n, w, { emit: (k, e) => { log.push([k, e]) } }, () => [0, 0, 0, 0]) } }

describe('pedestrians', () => {
  it('has pavements on both sides of every city street, all connected', () => {
    const seen = new Set<number>([WALK_LINKS.find((l) => l.kind === 'cross')!.a]), todo = [...seen]
    while (todo.length) for (const id of WALK_NODES[todo.pop()!].links) for (const n of [WALK_LINKS[id].a, WALK_LINKS[id].b]) if (!seen.has(n)) { seen.add(n); todo.push(n) }
    for (const l of WALK_LINKS) if (l.kind === 'cross' || l.kind === 'corner') expect(seen.has(l.a) && seen.has(l.b)).toBe(true)
    for (const l of WALK_LINKS) if (l.kind === 'side') for (let i = 0; i < l.path.n; i++) expect(roadSDF(l.path.x[i], l.path.z[i])).toBeGreaterThan(1.8)
  })
  it('walks for three minutes among traffic without jaywalking, colliding or getting stuck in things', () => {
    const phys = new FakePhysics(), { sim, w, log } = newPeds()
    const tr = new TrafficSim(phys, phys.vehicles, { horn: () => {} })
    const dt = 1 / 30
    let jay = 0, onGreen = 0, crossing = 0, inside = 0, struck = 0
    const from = new Map<Ped, { x: number; z: number }>()
    for (let i = 0; i < 180 / dt; i++) {
      const t = i * dt
      tr.update(dt, t, 34, everywhere, undefined, w); phys.step(dt)
      sim.update(dt, t, 120, everywhere, pedWorld(phys.vehicles))
      if (i === 30) for (const p of sim.peds) if (p.mode === 'walk') from.set(p, { x: p.x, z: p.z })
      if (i % 15 === 0) for (const p of sim.peds) {
        const d = roadSDF(p.x, p.z)
        if (d < -0.4 && p.link?.kind !== 'cross') jay++
        if (p.mode === 'air') struck++
        if (d < -0.6 && p.link?.kind === 'cross') crossing++
        if (d < -0.6 && p.link?.kind === 'cross' && signalColor(p.link.node, p.link.axis, t) === 'green') onGreen++
        if (p.mode !== 'sit' && !sim.solids.free(p.x, p.z, 0.12)) inside++
      }
    }
    expect(sim.peds.length).toBe(120)
    expect(jay).toBe(0)
    // the odd straggler gets caught by the light; drivers wait for them
    expect(onGreen / crossing).toBeLessThan(0.05)
    expect(struck).toBe(0)
    expect(inside).toBe(0)
    expect(log.filter(([k]) => k === 'npc:scream').length).toBe(0)
    let moved = 0
    for (const [p, s] of from) if (Math.hypot(p.x - s.x, p.z - s.z) > 12) moved++
    expect(moved / from.size).toBeGreaterThan(0.8)
  }, 60000)
  it('keeps the stance foot planted at every walking and running speed', () => {
    const out = new Float32Array(9 * 4), joints = new Float32Array(14), body = { hipY: 0.92, thigh: 0.42, shin: 0.5 }
    for (const v of [0.8, 1.4, 2.4, 5]) {
      const dt = 1 / 120, o = { t: 0, seed: 0.3, dt, gesture: 'none', umbrella: false, speed: v, turn: 0, phase: 0, lookYaw: NaN, lookPitch: 0, hunch: 0, sit: 0, tiltX: 1, tiltZ: 0, tilt: 0, lift: 0, air: 0 } as PoseInput
      let z = 0, last = NaN, slip = 0, planted = 0
      for (let i = 0; i < 240; i++) {
        writePose(out, 0, o, joints, 0, body, 1, 0, 0, z, 0, 0, 0, [0, 0, 0, 0], 0)
        const at = z + legSample.zL
        if (legSample.stanceL && !Number.isNaN(last)) { slip = Math.max(slip, Math.abs(at - last)); planted++ }
        last = legSample.stanceL ? at : NaN
        z += v * dt; o.phase += (v * dt) / cycleLength(v)
      }
      expect(planted).toBeGreaterThan(40)
      expect(slip).toBeLessThan(0.002)
    }
  })
  const charge = (speed: number, seed: number) => {
    const phys = new FakePhysics(), w = createWalkers(4), log: string[] = []
    const sim = new PedSim(4, w, { emit: (k) => { log.push(k) } }, () => [0, 0, 0, 0], seed)
    const link = WALK_LINKS.find((l) => l.kind === 'side' && l.len > 100 && !l.onTrack)!, p = newSample()
    sim.update(1 / 60, 0, 0, everywhere, pedWorld(phys.vehicles))
    const ped = (sim as unknown as { make: (x: number, z: number, l: unknown, s: number, d: number) => Ped }).make(link.path.at(50, p).x, p.z, link, 50, 1), here = { ...everywhere, x: p.x, z: p.z, visible: () => true }
    // down the pavement, straight at them
    link.path.at(50, p)
    const me = phys.spawnVehicle({ id: 'player', carId: 'meridian', kind: 'player', x: p.x + p.tx * speed * 2.6, z: p.z + p.tz * speed * 2.6, yaw: Math.atan2(-p.tx, -p.tz), speed })
    ped.yaw = Math.atan2(p.tx, p.tz)
    const modes = new Set<string>()
    for (let i = 0; i < 60 * 14; i++) {
      phys.setTarget('player', speed, me.position.x - p.tx * 30, me.position.z - p.tz * 30); phys.step(1 / 60)
      sim.update(1 / 60, i / 60, 1, here, pedWorld(phys.vehicles)); modes.add(ped.mode)
    }
    return { modes, log, ped }
  }
  it('sees a fast car coming, gets clear, and has something to say about it', () => {
    let struck = 0
    for (let seed = 1; seed <= 12; seed++) {
      const { modes, log } = charge(16, seed)
      if (modes.has('air')) struck++
      expect(modes.has('run') || modes.has('dive') || modes.has('back')).toBe(true)
      expect(log).toContain('npc:nearmiss')
    }
    expect(struck).toBeLessThanOrEqual(2)
  })
  it('tumbles if hit after all, then gets up and walks away', () => {
    const phys = new FakePhysics(), w = createWalkers(4)
    const sim = new PedSim(4, w, { emit: () => {} }, () => [0, 0, 0, 0], 5)
    sim.update(1 / 60, 0, 0, everywhere, pedWorld(phys.vehicles))
    const link = WALK_LINKS.find((l) => l.kind === 'side' && l.len > 100 && !l.onTrack)!, p = link.path.at(50, newSample())
    const ped = (sim as unknown as { make: (x: number, z: number, l: unknown, s: number, d: number) => Ped }).make(p.x, p.z, link, 50, 1)
    const me = phys.spawnVehicle({ id: 'player', carId: 'meridian', kind: 'player', x: p.x - p.tx * 2, z: p.z - p.tz * 2, yaw: Math.atan2(p.tx, p.tz), speed: 12 })
    const seen: string[] = []
    let highest = 0
    for (let i = 0; i < 60 * 12; i++) {
      phys.setTarget('player', i < 20 ? 12 : 0, me.position.x + p.tx * 30, me.position.z + p.tz * 30); phys.step(1 / 60)
      sim.update(1 / 60, i / 60, 1, { ...everywhere, x: p.x, z: p.z, visible: () => true }, pedWorld(phys.vehicles)); highest = Math.max(highest, ped.lift)
      if (seen[seen.length - 1] !== ped.mode) seen.push(ped.mode)
    }
    expect(seen).toEqual(expect.arrayContaining(['air', 'lie', 'rise', 'shout']))
    expect(['walk', 'wait', 'idle', 'shop', 'gawk', 'film', 'shout']).toContain(ped.mode)
    expect(ped.tilt).toBe(0)
    expect(highest).toBeLessThan(2.5)
  })
  it('flees from fire and shelters or opens umbrellas in the rain', () => {
    const { sim } = newPeds(), phys = new FakePhysics()
    for (let i = 0; i < 60; i++) sim.update(1 / 30, i / 30, 120, everywhere, pedWorld(phys.vehicles))
    const near = sim.peds.filter((p) => p.mode === 'walk' && !sim.peds.some((q) => q !== p && Math.hypot(q.x - p.x, q.z - p.z) < 1))[0]
    const v = phys.spawnVehicle({ id: 'rival-0', carId: 'stahl', kind: 'rival', x: near.x + 5, z: near.z + 5, yaw: 0, speed: 0 }); v.damage.onFire = true
    let fled = false
    for (let i = 0; i < 60; i++) { sim.update(1 / 30, 2 + i / 30, 120, everywhere, pedWorld(phys.vehicles)); fled ||= near.mode === 'flee' }
    expect(fled).toBe(true)
    phys.vehicles.clear()
    for (let i = 0; i < 900; i++) sim.update(1 / 30, 4 + i / 30, 120, everywhere, pedWorld(phys.vehicles, 'freeroam', { rain: 0.8, wetness: 1 }))
    expect(sim.peds.filter((p) => p.umbrella).length).toBeGreaterThan(25)
    expect(sim.peds.some((p) => p.mode === 'shelter')).toBe(true)
    expect(sim.peds.some((p) => p.mode === 'sit')).toBe(false)
  })
  it('keeps off the circuit during a race, except spectators at the wall', () => {
    const { sim } = newPeds(), phys = new FakePhysics(), view = { ...everywhere, x: 330, z: 235 }
    for (let i = 0; i < 1800; i++) sim.update(1 / 30, i / 30, 120, view, pedWorld(phys.vehicles, 'race'))
    expect(sim.peds.filter((p) => p.mode === 'watch').length).toBeGreaterThan(10)
    for (const p of sim.peds) { expect(roadSDF(p.x, p.z)).toBeGreaterThan(-0.4 - (p.link?.kind === 'cross' ? 20 : 0)); if (p.link?.onTrack) expect(p.mode).toBe('watch') }
  })
})

describe('crowd', () => {
  it('fills the stands for a race, thins out in free roam, and never stands on the road', () => {
    const seats = STANDS.reduce((n, s) => n + s.rows * seatsPerRow(s), 0)
    const race = planCrowd('race'), roam = planCrowd('freeroam')
    const seated = (p: typeof race) => { let n = 0; for (let i = 0; i < p.count; i++) if (p.data[i * STRIDE + 6] & 1) n++; return n }
    expect(seated(race) / seats).toBeGreaterThan(0.75)
    expect(seated(race) / seats).toBeLessThan(0.9)
    expect(race.count - seated(race)).toBeGreaterThan(600)
    expect(seated(roam) / seats).toBeLessThan(0.1)
    for (let i = 0; i < race.count; i++) if (!(race.data[i * STRIDE + 6] & 1)) {
      const x = race.data[i * STRIDE], z = race.data[i * STRIDE + 2]
      // only the closed side streets are open to spectators
      if (roadSDF(x, z) < 0) expect(z).toBeGreaterThan(-90)
    }
    expect(race.chunks.reduce((n, c) => n + c.count, 0)).toBe(race.count)
  })
  it('gasps at crashes, roars as cars pass, and waves at a stopped car', () => {
    const log: GameEvents['crowd:react'][] = [], r = new CrowdReactions((e) => log.push(e), () => 0.5)
    r.setSites(planCrowd('race').sites)
    const phys = new FakePhysics(), v = phys.spawnVehicle({ id: 'player', carId: 'fulgor', kind: 'player', x: -200, z: 390, yaw: Math.PI / 2, speed: 50 })
    phys.setTarget('player', 50, 1e4, 390)
    for (let i = 0; i < 60; i++) { phys.step(1 / 30); r.update(1 / 30, i / 30, phys.vehicles, 'player', 'racing') }
    expect(log.filter((e) => e.kind === 'cheer').length).toBeGreaterThan(0)
    r.onCollision(crash('player', 12, { x: 40, z: 397 }), phys.vehicles)
    r.onCollision(crash('player', 12, { x: 40, z: 397 }), phys.vehicles)
    expect(log.filter((e) => e.kind === 'gasp').length).toBe(1)
    v.speed = 0; phys.setTarget('player', 0, 0, 0); v.position.set(40, 0, 392); phys.pose(v)
    for (let i = 0; i < 90; i++) r.update(1 / 30, 3 + i / 30, phys.vehicles, 'player', 'finished')
    expect(log.some((e) => e.kind === 'wave')).toBe(true)
  })
})
