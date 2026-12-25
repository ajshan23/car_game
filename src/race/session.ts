/**
 * The director of a session: builds the grid, runs the countdown, feeds the rules, drives the rivals and puts lost cars
 * back on the road. No rendering and no React, so whole races run headless in tests/race-sim.test.ts.
 */
import { SUPERCARS } from '@/cars/specs'
import { events, type GameEvents } from '@/core/events'
import { clock } from '@/core/loop'
import { clamp, mulberry32 } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { PropKind, SuperCarId, VehicleState } from '@/core/types'
import type { PhysicsApi, Pose } from '@/physics/api'
import { HIGHWAY_START, LANES, highwayHere, highwayPos, highwayYaw, onHighway } from '@/world/highway/layout'
import { GRID_SLOTS, arena } from '@/world/layout'
import { AiDriver, makeCar, observe, type Car, type Hazard } from './ai'
import { pickRivals, type Personality } from './drivers'
import { HighwayRun, undrivable } from './highway'
import { racingLine } from './line'
import { WaterWatch, lapTimeAt, profileSet, type ProfileSet } from './profile'
import { Progress, RaceRules } from './rules'
import { at, deltaS, headingAt, project, trackPos, worldAt, wrapS } from './track'

/** Time for the camera to fly the grid before the lights start. */
export const GRID_SECONDS = 5.2
/** Moving this far before the green light is a false start. */
const FALSE_START_M = 0.5
export const FALSE_START_PENALTY = 5
/** share of a driver's own pace used at each difficulty */
const SKILL = { easy: 0.86, normal: 0.94, hard: 1 } as const
const RESET_COOLDOWN = 1.5
/** how often to look for things that do not change from frame to frame, s */
const SLOW_TICK = 0.25
/** how long a rival nurses a wrecked car, s */
const GIVE_UP = 6
const PLAYER = 'player'

type State = 'idle' | 'grid' | 'countdown' | 'racing' | 'roaming'

interface Entrant { car: Car; driver: AiDriver | null; slot: Pose; sinceReset: number; flipped: number; falseStart: boolean; /** seconds a rival has been limping along in a wreck */ crippled: number }

/** the driver who brings the player's car home after the flag */
export const CHAUFFEUR: Personality = { name: 'You', pace: 0.9, aggression: 0, consistency: 1, composure: 1, reaction: 0 }
const HAZARD_RADIUS: Partial<Record<PropKind, number>> = { barrel: 0.35, tyrestack: 0.5, bin: 0.4, bench: 0.9, lamp: 1.2, trafficlight: 1.2, bollard: 0.3, hydrant: 0.3, mailbox: 0.4, sign: 0.6, cafe_table: 0.5 }

export class RaceSession {
  state: State = 'idle'
  rules: RaceRules | null = null
  /** the run in progress in highway mode */
  highway: HighwayRun | null = null
  readonly entrants: Entrant[] = []
  private readonly cars: Car[] = []
  private readonly hazards: Hazard[] = Array.from({ length: 24 }, () => ({ s: 0, lateral: 0, radius: 0, active: false }))
  private slowTick = 0
  private readonly water = new WaterWatch(racingLine())
  /** the car types on this grid */
  private readonly types = new Set<ProfileSet>()
  private t = 0
  private count = 0
  private wrongFor = 0
  private readonly tmp = trackPos()
  private readonly xz = { x: 0, z: 0 }

  /** @param autopilot lets this driver take the player's car from the green light on: demos and automated tests */
  constructor(private readonly physics: PhysicsApi, private seed = 1, private readonly autopilot: Personality | null = null) {}

  start(e: GameEvents['session:start']) {
    this.clear()
    const game = useGame.getState(), { physics } = this
    physics.reset()
    physics.setRaceBarriers(e.mode === 'race')
    clock.scale = 1
    runtime.playerId = PLAYER
    if (e.mode === 'highway') {
      arena.highway = true
      physics.buildHighway()
      const { s, lane, speed } = HIGHWAY_START
      physics.spawnVehicle({ id: PLAYER, carId: e.carId, kind: 'player', paint: e.paint, transmission: game.transmission, assists: game.assists, ...highwayPos(s, LANES[lane], this.xz), yaw: highwayYaw(s), speed })
      this.highway = new HighwayRun()
      this.state = 'roaming'
      game.set({ mode: e.mode, phase: 'roaming' })
      return
    }
    if (e.mode === 'freeroam') {
      physics.spawnVehicle({ id: PLAYER, carId: e.carId, kind: 'player', paint: e.paint, transmission: game.transmission, assists: game.assists, ...GRID_SLOTS[1] })
      this.state = 'roaming'
      game.set({ mode: e.mode, phase: 'roaming' })
      return
    }

    const laps = Math.max(1, Math.round(game.laps)), rnd = mulberry32(++this.seed * 7919)
    const line = racingLine()
    const rivals = pickRivals(e.carId, clamp(Math.round(game.rivals), 0, GRID_SLOTS.length - 1), rnd)
    // the grid is the result of qualifying: predicted lap of this driver in this car
    const quali = (r: (typeof rivals)[number]) => lapTimeAt(profileSet(line, SUPERCARS[r.carId]), r.driver.pace ** 2)
    rivals.sort((a, b) => quali(a) - quali(b))
    profileSet(line, SUPERCARS[e.carId as SuperCarId] ?? SUPERCARS.meridian)

    this.rules = new RaceRules(laps, {
      lap: (vehicleId, lap, time, best) => events.emit('race:lap', { vehicleId, lap, time, best }),
      finish: (vehicleId, position) => this.onFinish(vehicleId, position),
      overtake: (vehicleId, position) => { if (this.rules!.time > 4) events.emit('race:overtake', { vehicleId, position }) },
    })
    rivals.forEach((r, i) => {
      const v = physics.spawnVehicle({ id: r.id, carId: r.carId, kind: 'rival', paint: r.paint, transmission: 'auto', assists: { abs: true, tc: true, stability: true, autoClutch: true }, ...GRID_SLOTS[i] })
      const en = this.enter(v, r.driver.name, GRID_SLOTS[i])
      en.driver = new AiDriver(en.car, r.driver, Math.floor(rnd() * 1e9), this.water)
    })
    const slot = GRID_SLOTS[rivals.length]
    const me = this.enter(physics.spawnVehicle({ id: PLAYER, carId: e.carId, kind: 'player', paint: e.paint, transmission: game.transmission, assists: game.assists, ...slot }), 'You', slot)
    if (this.autopilot) me.driver = new AiDriver(me.car, this.autopilot, 42, this.water)
    for (const en of this.entrants) physics.setHold(en.car.v.id, true)

    const race = runtime.race
    race.laps = laps; race.countdown = -1; race.time = race.lapTime = race.sector = 0; race.wrongWay = false; race.entries = this.rules.entries
    this.rules.update(0, false)
    this.state = 'grid'
    game.set({ mode: e.mode, phase: 'grid' })
  }

  private enter(v: VehicleState, name: string, slot: Pose): Entrant {
    const r = this.rules!.add(v.id, name, v.carId, slot.x, slot.z)
    const en: Entrant = { car: makeCar(v, r.progress), driver: null, slot, sinceReset: 99, flipped: 0, falseStart: false, crippled: 0 }
    this.entrants.push(en); this.cars.push(en.car)
    this.types.add(profileSet(racingLine(), v.spec))
    return en
  }

  private clear() {
    arena.highway = false; this.highway?.dispose(); this.highway = null
    this.state = 'idle'; this.rules = null; this.t = this.count = this.wrongFor = 0
    this.entrants.length = 0; this.cars.length = 0; this.types.clear()
    for (const h of this.hazards) h.active = false
    const race = runtime.race
    race.entries = []; race.countdown = -1; race.time = race.lapTime = race.sector = 0; race.wrongWay = false
  }

  end() {
    if (this.state === 'idle') return
    this.clear()
    this.physics.reset()
    this.physics.setRaceBarriers(false)
    clock.scale = 1
    runtime.playerId = ''
  }

  update(dt: number) {
    if (this.state === 'idle' || dt <= 0) return
    this.t += dt
    if (this.state === 'roaming') { this.cruise(dt); return }
    const rules = this.rules!, race = runtime.race
    if (this.state === 'grid' || this.state === 'countdown') this.lights(rules)
    else if (race.countdown === 0 && rules.time > 1.2) race.countdown = -1
    const running = this.state === 'racing'

    for (const en of this.entrants) {
      const p = en.car.v.position
      en.car.progress.update(p.x, p.z, dt)
      en.sinceReset += dt
      observe(en.car)
    }
    rules.update(dt, running)
    this.playerStatus(dt, rules)
    this.slowTick += dt
    if (this.slowTick >= SLOW_TICK) { this.scanProps(); this.water.refresh(this.types, runtime.env.wetness, runtime.env.puddles); if (running) this.scanWrecks(this.slowTick); this.slowTick = 0 }
    if (running) this.pace()

    for (const en of this.entrants) {
      if (!en.driver) continue
      const done = rules.runner(en.car.v.id)!.entry.finished
      this.physics.setControls(en.car.v.id, en.driver.update(dt, this.cars, this.hazards, runtime.env, !running ? 'hold' : done ? 'cooldown' : 'race'))
      if (en.driver.wantsReset) this.putBack(en)
    }
  }

  /** Highway: keep score, and bring a car that ended up on its roof or outside the rails back to the road. */
  private cruise(dt: number) {
    const run = this.highway, me = runtime.player
    if (!run || !me) return
    this.t0 += dt
    run.update(dt, me)
    if (run.over) {
      // nobody is at the wheel any more, and the pedals would stay where the player left them
      if (useGame.getState().phase === 'roaming') { this.physics.setControls(PLAYER, { throttle: 0, brake: 0.6, steer: 0, handbrake: 0, clutch: 0, horn: false }); useGame.getState().set({ phase: 'finished' }) }
      return
    }
    const lost = me.upsideDown ? me.velocity.lengthSq() < 9 : Math.abs(runtime.highway.lat) > 17
    this.wrongFor = lost ? this.wrongFor + dt : 0
    if (this.wrongFor > 3) { if (undrivable(me)) run.finish(); else this.toLane(me) }
  }
  private t0 = 0
  /** Nearest lane of the player's own carriageway, wherever the car is. */
  private toLane(v: VehicleState) {
    const p = onHighway(v.position.x, v.position.z, this.onRoad); let lat: number = LANES[2]
    for (const l of LANES) if (Math.abs(l - p.lat) < Math.abs(lat - p.lat)) lat = l
    highwayPos(p.s, lat, this.xz)
    this.wrongFor = 0; this.t0 = 0
    this.place(v, this.xz.x, this.xz.z, highwayYaw(p.s))
  }
  private readonly onRoad = highwayHere()

  /* ───────── start procedure ───────── */
  private lights(rules: RaceRules) {
    if (this.state === 'grid') {
      if (this.t < GRID_SECONDS) return
      this.state = 'countdown'; this.t = 0; this.count = 4
      // with a real clutch pedal the driver holds the car, and can get it wrong
      const me = this.player().car.v
      if (me.transmission === 'manual' && !me.assists.autoClutch) this.physics.setHold(me.id, false)
    }
    this.falseStarts(rules)
    const n = 3 - Math.floor(this.t)
    if (n < this.count) {
      this.count = n
      runtime.race.countdown = Math.max(0, n)
      if (n > 0) events.emit('race:countdown', { n })
      else {
        this.state = 'racing'
        for (const en of this.entrants) this.physics.setHold(en.car.v.id, false)
        useGame.getState().set({ phase: 'racing' })
        events.emit('race:go', {})
      }
    }
  }
  /** Who leaves the box before the green light is put back in it, held there, and pays five seconds. */
  private falseStarts(rules: RaceRules) {
    for (const en of this.entrants) {
      const { v } = en.car, { slot } = en
      const forward = (v.position.x - slot.x) * Math.sin(slot.yaw) + (v.position.z - slot.z) * Math.cos(slot.yaw)
      if (forward < FALSE_START_M) continue
      if (!en.falseStart) { en.falseStart = true; const r = rules.runner(v.id)!; r.penalty += FALSE_START_PENALTY; r.entry.penalty = r.penalty; events.emit('race:falsestart', { vehicleId: v.id, penalty: FALSE_START_PENALTY }) }
      this.physics.teleport(v.id, slot, 0)
      this.physics.setHold(v.id, true)
      en.car.progress.place(slot.x, slot.z)
    }
  }

  private onFinish(vehicleId: string, position: number) {
    events.emit('race:finish', { vehicleId, position })
    if (vehicleId !== PLAYER) return
    const en = this.player()
    en.car.v.transmission = 'auto'
    en.driver ??= new AiDriver(en.car, CHAUFFEUR, 5, this.water)
    runtime.race.wrongWay = false
    useGame.getState().set({ phase: 'finished' })
  }

  /* ───────── running ───────── */
  private playerStatus(dt: number, rules: RaceRules) {
    const race = runtime.race
    race.time = rules.time
    const en = this.player(), r = en && rules.runner(PLAYER)
    if (!r) return
    race.lapTime = r.entry.finished ? r.entry.lastLap : rules.time - r.lapStart
    race.sector = r.sector
    if (this.state !== 'racing' || r.entry.finished) return
    const { car } = en
    if (car.along < -3) this.wrongFor += dt
    else if (car.along > 0.5) this.wrongFor = Math.min(this.wrongFor, 1.2) - dt * 3
    this.wrongFor = clamp(this.wrongFor, 0, 1.4)
    race.wrongWay = this.wrongFor > 1
    en.flipped = car.v.upsideDown && car.v.velocity.lengthSq() < 9 ? en.flipped + dt : 0
    // leaving the circuit altogether earns nothing, so do not make the player drive back
    if (en.flipped > 3 || car.progress.offTime > 4) this.putBack(en)
  }

  /**
   * Honest difficulty: the setting decides how much of its car a rival uses, and one well clear of the player saves its
   * tyres and drives up to 4 % below even that.
   * Nobody ever gets more grip or power than their car has.
   */
  private pace() {
    const me = this.player().car.progress.metres, level = SKILL[useGame.getState().difficulty]
    for (const en of this.entrants) if (en.driver && en.car.v.id !== PLAYER) en.driver.effort = level * (1 - 0.04 * clamp((en.car.progress.metres - me - 50) / 250, 0, 1))
  }

  /** A rival whose car is finished nurses it for a while, then gives up and comes back from the garage. */
  private scanWrecks(dt: number) {
    for (const en of this.entrants) {
      if (!en.driver) continue
      en.crippled = undrivable(en.car.v) ? en.crippled + dt : 0
      if (en.crippled > GIVE_UP) en.driver.wantsReset = true
    }
  }

  private scanProps() {
    let n = 0
    for (const p of runtime.props) {
      const radius = p.moved && n < this.hazards.length ? HAZARD_RADIUS[p.kind] : undefined
      if (!radius) continue
      project(p.x, p.z, -1, this.tmp)
      if (this.tmp.dist > 9) continue
      const h = this.hazards[n++]
      h.s = this.tmp.s; h.lateral = this.tmp.lateral; h.radius = radius; h.active = true
    }
    for (; n < this.hazards.length; n++) this.hazards[n].active = false
  }

  /* ───────── back on the road ───────── */
  /** The player's reset key during a race. Returns false in freeroam, where the input system's own nearest-road reset is right. */
  resetPlayer(): boolean {
    if (this.highway) {
      const me = runtime.player
      // a wreck is where a run ends: no free repairs
      if (me && undrivable(me)) this.highway.finish(); else if (me && !this.highway.over && this.t0 > RESET_COOLDOWN) this.toLane(me)
      return true
    }
    if (this.state === 'idle' || this.state === 'roaming') return false
    const en = this.player()
    if (this.state === 'racing' && en && !this.rules!.runner(PLAYER)!.entry.finished && en.sinceReset > RESET_COOLDOWN) this.putBack(en)
    return true
  }
  private player() { return this.entrants[this.entrants.length - 1] }

  /** Slightly behind where the car last was on the circuit, facing the right way, in a gap. */
  private putBack(en: Entrant) {
    const { car } = en, from = car.progress.metres
    let metres = from
    for (let k = 0; k < 14; k++) {
      metres = from - 3 - k * 6
      const s = wrapS(metres), lat = at(racingLine().e, s) * 0.7
      let free = true
      for (const c of this.cars) if (c !== car && Math.abs(deltaS(s, c.pos.s)) < 7 && Math.abs(c.pos.lateral - lat) < 2.8) free = false
      if (free) break
    }
    const s = wrapS(metres), p = worldAt(s, at(racingLine().e, s) * 0.7, this.xz)
    this.place(car.v, p.x, p.z, headingAt(s))
    car.progress.place(p.x, p.z, metres)
    observe(car)
    en.sinceReset = 0; en.flipped = 0; en.crippled = 0
    if (car.v.id === PLAYER) this.wrongFor = 0
    en.driver?.forget()
  }

  private place(v: VehicleState, x: number, z: number, yaw: number) {
    if (undrivable(v)) this.physics.repair(v.id)
    this.physics.teleport(v.id, { x, z, yaw }, 0)
    events.emit('vehicle:reset', { vehicleId: v.id })
  }
}
