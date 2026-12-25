import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { events, type CollisionEvent, type GameEvents } from '../src/core/events'
import { runtime } from '../src/core/runtime'
import type { VehicleState } from '../src/core/types'
import { CLOSE_GAP, COMBO_MAX, COMBO_TIME, HighwayRun, passPoints, undrivable } from '../src/race/highway'
import { LANES, highwayHere, highwayPos, highwayYaw, onHighway } from '../src/world/highway/layout'
import { FakePhysics } from './npc.fake'

const KEY = 'apex-city.highway', DT = 1 / 60, KMH = 1 / 3.6, xz = { x: 0, z: 0 }, at = highwayHere()
/** the player's car and a sedan, so a gap can be asked for */
const HALF = { me: 0, sedan: 0.91 }

/** The player and others on rails: each keeps its lat and speed along the ring until the test changes them. */
class Track {
  readonly phys = new FakePhysics()
  readonly cars = new Map<VehicleState, { s: number; lat: number; v: number; yaw: number }>()
  readonly me: VehicleState
  readonly run: HighwayRun
  readonly passes: GameEvents['highway:pass'][] = []; readonly busts: number[] = []; readonly over: GameEvents['highway:over'][] = []; readonly horns: string[] = []
  private readonly off: (() => void)[]
  constructor(kmh: number, lat: number = LANES[1], s = 500, rnd = () => 0.9) {
    this.me = this.put('player', s, lat, kmh); HALF.me = this.me.spec.dims.width / 2
    runtime.playerId = 'player'
    this.run = new HighwayRun(rnd)
    this.off = [events.on('highway:pass', (e) => this.passes.push(e)), events.on('highway:bust', (e) => this.busts.push(e.combo)), events.on('highway:over', (e) => this.over.push(e)), events.on('npc:horn', (e) => this.horns.push(e.vehicleId))]
    open.push(this)
  }
  put(id: string, s: number, lat: number, kmh: number, yaw = 0): VehicleState {
    const v = this.phys.spawnVehicle({ id, carId: id === 'player' ? 'meridian' : 'sedan', kind: id === 'player' ? 'player' : 'traffic', x: 0, z: 0, yaw: 0 })
    this.cars.set(v, { s, lat, v: kmh * KMH, yaw }); runtime.vehicles.set(id, v); this.pose(v)
    return v
  }
  /** a car `ahead` metres in front of the player with `gap` metres of air to its left side */
  beside(id: string, ahead: number, gap: number, kmh: number) { const m = this.cars.get(this.me)!; return this.put(id, m.s + ahead, m.lat + HALF.me + HALF.sedan + gap, kmh) }
  private pose(v: VehicleState) {
    const c = this.cars.get(v)!, yaw = highwayYaw(c.s) + c.yaw, along = highwayYaw(c.s)
    highwayPos(c.s, c.lat, xz); v.position.set(xz.x, 0, xz.z); v.speed = c.v; v.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)); v.velocity.set(Math.sin(along) * c.v, 0, Math.cos(along) * c.v)
  }
  drive(seconds: number) {
    for (let i = 0; i < Math.round(seconds / DT); i++) { for (const [v, c] of this.cars) { c.s += c.v * DT; this.pose(v) } this.run.update(DT, this.me) }
    return this
  }
  set(kmh: number) { this.cars.get(this.me)!.v = kmh * KMH }
  /** passes one slow car with this much air */
  overtake(gap: number, id = `c${this.cars.size}`) { this.beside(id, 12, gap, this.cars.get(this.me)!.v / KMH - 60); this.drive(1); return this.passes[this.passes.length - 1] }
  hit(closing: number, other: CollisionEvent['other'], otherId?: string, vehicleId = 'player') { events.emit('collision', { vehicleId, other, otherId, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 1, impulse: 1, closing, tangential: 0, tx: 0, ty: 0, tz: 0, energy: 1 }) }
  close() { for (const f of this.off) f(); this.run.dispose() }
}
const open: Track[] = [], h = runtime.highway
let store: Map<string, string>
beforeEach(() => {
  store = new Map(); h.best = 0
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
})
afterEach(() => { for (const t of open) t.close(); open.length = 0; runtime.vehicles.clear(); runtime.playerId = ''; vi.unstubAllGlobals() })

describe('a pass', () => {
  it('counts once per car, with the air between the two and the place of the other car', () => {
    const t = new Track(160), car = t.beside('a', 20, 1.6, 90)
    t.drive(2)
    expect(t.passes.length).toBe(1); expect(h.passes).toBe(1); expect(h.close).toBe(0)
    const [p] = t.passes
    expect(p).toMatchObject({ vehicleId: 'a', close: false, combo: 1 }); expect(p.gap).toBeCloseTo(1.6, 1); expect(Math.hypot(p.x - car.position.x, p.z - car.position.z)).toBeLessThan(35)
    // it comes past again, and is overtaken again
    t.set(60); t.drive(4); t.set(160); t.drive(6)
    expect(t.passes.length).toBe(1)
  })
  it('needs speed, and more of it than the other car', () => {
    for (const [mine, theirs, n] of [[160, 145, 0], [160, 135, 1], [75, 20, 0], [85, 20, 1]]) { const t = new Track(mine); t.beside('a', 10, 1.5, theirs); t.drive(4); expect(t.passes.length, `${mine} past ${theirs}`).toBe(n); t.close(); runtime.vehicles.clear() }
  })
  it('counts a wreck, but nobody who comes the other way or drives beyond the median', () => {
    const t = new Track(150)
    t.put('wreck', 540, 12, 0, 1.4); t.put('oncoming', 640, -LANES[0], -120, Math.PI); t.put('ghost', 600, 11, -80, Math.PI)
    t.drive(4)
    expect(t.passes.map((p) => p.vehicleId)).toEqual(['wreck'])
  })
  it('measures a car that lies across the road by what it takes up', () => {
    const t = new Track(150, LANES[0]); t.put('wreck', 530, LANES[2], 0, Math.PI / 2); t.drive(2)
    expect(t.passes[0].gap).toBeCloseTo(LANES[2] - LANES[0] - HALF.me - 2.35, 1)
  })
  it('gives nothing for driving the wrong way, off the road, on the roof, or for being put back on it', () => {
    const wrong = new Track(-150); wrong.put('a', 470, 11, 0); wrong.drive(2); expect(wrong.passes.length).toBe(0); expect(h.score).toBe(0); expect(h.distance).toBe(0)
    wrong.close(); runtime.vehicles.clear()
    const off = new Track(150, 17); off.put('a', 530, 10.6, 60); off.drive(3); expect(off.passes.length).toBe(0); expect(h.score).toBe(0)
    off.close(); runtime.vehicles.clear()
    const roof = new Track(150); roof.me.upsideDown = true; roof.beside('a', 20, 1.5, 60); roof.drive(3); expect(roof.passes.length).toBe(0)
    roof.close(); runtime.vehicles.clear()
    const back = new Track(150); back.beside('a', 20, 1.5, 100); back.drive(0.2)
    back.cars.get(back.me)!.s += 40; events.emit('vehicle:reset', { vehicleId: 'player' }); back.drive(2)
    expect(back.passes.length).toBe(0)
    // and the same for a car that was put behind the player
    const other = back.beside('b', 20, 1.5, 100); back.drive(0.2)
    back.cars.get(other)!.s -= 40; events.emit('vehicle:reset', { vehicleId: 'b' }); back.drive(1)
    expect(back.passes.length).toBe(0)
  })
  it('counts a recycled car as the new one it is', () => {
    const t = new Track(160); t.overtake(1.5, 'same'); t.cars.delete(runtime.vehicles.get('same')!)
    t.overtake(1.5, 'same')
    expect(t.passes.length).toBe(2)
  })
  it('now and then earns a horn when it was very close', () => {
    const calm = new Track(160, LANES[1], 500, () => 0.9); calm.overtake(0.3); expect(calm.horns.length).toBe(0); calm.close(); runtime.vehicles.clear()
    const cross = new Track(160, LANES[1], 500, () => 0.1); cross.overtake(0.9); expect(cross.horns.length).toBe(0); cross.overtake(0.3); expect(cross.horns.length).toBe(1)
  })
})

describe('points', () => {
  it('grow with speed, and steeply with closeness', () => {
    expect(passPoints(300 * KMH, 2, false)).toBeGreaterThan(2 * passPoints(150 * KMH, 2, false))
    const at = (gap: number) => passPoints(200 * KMH, gap, true)
    expect(at(CLOSE_GAP)).toBeGreaterThan(passPoints(200 * KMH, CLOSE_GAP, false) + 50)
    expect(at(0) - at(0.3)).toBeGreaterThan(at(0.3) - at(0.6)); expect(at(0.3) - at(0.6)).toBeGreaterThan(at(0.6) - at(0.9)); expect(at(0)).toBeGreaterThan(3 * passPoints(200 * KMH, 2, false))
    const t = new Track(200), far = t.overtake(1.5), before = h.score, near = t.overtake(0.4)
    expect(near.close).toBe(true); expect(near.points).toBeGreaterThan(2.5 * far.points); expect(h.close).toBe(1); expect(h.passes).toBe(2); expect(h.score).toBeGreaterThanOrEqual(before + near.points); expect(Number.isInteger(h.score)).toBe(true)
  })
  it('are multiplied by a streak that grows by a quarter, or by half for a close pass, up to five', () => {
    const t = new Track(200), combos: number[] = []
    for (const gap of [1.5, 1.5, 0.5, 1.5]) { combos.push(t.overtake(gap).combo); expect(h.comboLeft).toBeGreaterThan(0.8) }
    // the first pass starts the clock, each one after it raises the multiplier for the next
    expect(combos).toEqual([1, 1, 1.25, 1.75]); expect(h.combo).toBe(2)
    expect(t.passes[3].points / t.passes[0].points).toBeCloseTo(1.75, 1)
    for (let i = 0; i < 10; i++) t.overtake(0.5)
    expect(h.combo).toBe(COMBO_MAX)
    t.drive(COMBO_TIME - 1); expect(h.combo).toBe(COMBO_MAX); expect(h.comboLeft).toBeLessThan(0.15)
    t.drive(1); expect(h.combo).toBe(1); expect(h.comboLeft).toBe(0); expect(t.busts).toEqual([])
  })
  it('also come slowly with distance, faster beyond 200 km/h', () => {
    const rate = (kmh: number) => { const t = new Track(kmh); t.drive(20); const r = h.score / h.distance; expect(h.distance).toBeCloseTo(kmh * KMH * 20, 0); expect(h.topSpeed).toBeCloseTo(kmh * KMH, 3); expect(h.time).toBeCloseTo(20, 1); t.close(); runtime.vehicles.clear(); return r }
    const slow = rate(120)
    expect(slow).toBeCloseTo(0.05, 2); expect(rate(199)).toBeCloseTo(slow, 2); expect(rate(280)).toBeGreaterThan(2.5 * slow)
  })
})

describe('a crash', () => {
  it('ends the streak but takes no points, a scrape does nothing', () => {
    const t = new Track(200); for (let i = 0; i < 3; i++) t.overtake(0.5)
    const { score, combo } = h
    expect(combo).toBe(2)
    t.hit(3, 'barrier'); t.hit(9, 'ground'); t.hit(9, 'prop'); t.hit(20, 'barrier', undefined, 'c1')
    expect(h.combo).toBe(2); expect(t.busts).toEqual([])
    t.hit(6, 'barrier')
    expect(h.combo).toBe(1); expect(h.comboLeft).toBe(0); expect(t.busts).toEqual([2]); expect(h.score).toBe(score)
    // nothing left to lose
    t.hit(12, 'vehicle', 'c1'); expect(t.busts).toEqual([2])
    expect(t.overtake(1.5).combo).toBe(1); expect(h.combo).toBe(1)
  })
  it('spoils the pass of the car that was hit: no bonus for touching it, nothing at all for ramming it', () => {
    const t = new Track(160)
    t.beside('touched', 14, 0.1, 100); t.beside('rammed', 40, 0.1, 100); t.drive(0.3)
    t.hit(1, 'vehicle', 'touched'); t.hit(9, 'vehicle', 'rammed'); t.drive(3)
    expect(t.passes.map((p) => [p.vehicleId, p.close])).toEqual([['touched', false]])
  })
})

describe('the end of a run', () => {
  it('comes when a wreck has stood still for a moment, once', () => {
    const t = new Track(100); t.drive(1)
    t.me.damage.wheelOff[1] = true; expect(undrivable(t.me)).toBe(true)
    t.drive(5); expect(t.run.over).toBe(false)
    t.set(5); t.drive(2); t.set(30); t.drive(1); t.set(5); t.drive(2.4); expect(t.run.over).toBe(false)
    t.drive(0.3); expect(t.run.over).toBe(true); expect(t.over).toEqual([{ score: h.score, record: true }])
    const { score, time } = h
    t.set(200); t.beside('late', 10, 0.3, 60); t.drive(3); t.hit(20, 'barrier')
    expect(t.over.length).toBe(1); expect(t.passes.length).toBe(0); expect(h.score).toBe(score); expect(h.time).toBe(time)
    // the map still wants to know where the car is
    onHighway(t.me.position.x, t.me.position.z, at); expect(h.s).toBeCloseTo(at.s, 3)
  })
  it('comes after four seconds of fire or without an engine, however fast the car still rolls', () => {
    for (const break_ of [(v: VehicleState) => { v.damage.onFire = true }, (v: VehicleState) => { v.damage.engine = 0 }]) {
      const t = new Track(150); break_(t.me); t.drive(3.9); expect(t.run.over).toBe(false); t.drive(0.2); expect(t.run.over).toBe(true); t.close(); runtime.vehicles.clear()
    }
    // a repair in time saves it
    const t = new Track(150); t.me.damage.onFire = true; t.drive(3); t.me.damage.onFire = false; t.drive(3); expect(t.run.over).toBe(false)
  })
  it('a dented car that stands still is no reason to stop', () => { const t = new Track(0); t.me.damage.body = 0.4; t.me.damage.engine = 0.6; t.drive(10); expect(t.run.over).toBe(false) })
})

describe('the best score', () => {
  const finish = (t: Track) => { t.me.damage.onFire = true; t.drive(4.1) }
  it('is kept between visits, and a run says when it has beaten it', () => {
    store.set(KEY, JSON.stringify({ best: 200 }))
    const t = new Track(200); expect(h.best).toBe(200); t.drive(1); expect(h.record).toBe(false)
    t.overtake(0.2); expect(h.score).toBeGreaterThan(200); expect(h.record).toBe(true); expect(h.best).toBe(h.score)
    finish(t); expect(t.over[0]).toEqual({ score: h.score, record: true }); expect(JSON.parse(store.get(KEY)!).best).toBe(h.score)
    const best = h.best
    t.close(); runtime.vehicles.clear(); h.best = 0
    const next = new Track(100); expect(h.best).toBe(best); expect(h.score).toBe(0); finish(next); expect(next.over[0].record).toBe(false); expect(h.best).toBe(best); expect(JSON.parse(store.get(KEY)!).best).toBe(best)
  })
  it('of the very first run is a record at its end, not from the first metre on', () => { const t = new Track(150); t.drive(5); expect(h.record).toBe(false); finish(t); expect(t.over[0].record).toBe(true); expect(h.record).toBe(true) })
  it('survives a run that is given up', () => { const t = new Track(200); t.overtake(0.3); events.emit('session:end', {}); expect(JSON.parse(store.get(KEY)!).best).toBe(h.score) })
  it('ignores rubbish, and does without storage', () => {
    for (const bad of ['', 'x', '{}', '[]', '7', 'null', '{"best":"9"}', '{"best":-4}', '{"best":null}']) { store.set(KEY, bad); h.best = 0; new Track(100).close(); expect(h.best, bad).toBe(0) }
    vi.stubGlobal('localStorage', { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } })
    const t = new Track(200); t.overtake(0.3); finish(t); expect(t.over.length).toBe(1)
    const { best } = h; expect(best).toBeGreaterThan(0); runtime.vehicles.clear(); new Track(100); expect(h.best).toBe(best)
  })
  it('one run listens at a time, and none after the last', () => {
    const a = new Track(200); a.overtake(0.5); a.overtake(0.5); expect(h.combo).toBe(1.5); runtime.vehicles.clear()
    // a new run without a word from the old session
    const b = new Track(200); for (let i = 0; i < 3; i++) b.overtake(0.5)
    b.busts.length = 0; b.hit(9, 'barrier'); expect(b.busts).toEqual([2])
    b.run.dispose(); h.combo = 3; b.hit(9, 'barrier'); expect(b.busts).toEqual([2]); expect(h.combo).toBe(3)
  })
})
