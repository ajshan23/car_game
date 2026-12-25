import { budget } from '@/core/budget'
import { clamp, damp, lerp, smoothstep } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { CarId, VehicleState } from '@/core/types'
import { airCutoff, distanceGain, type Surroundings } from './acoustics'
import { Params, Tap, type Glide, type Graph } from './graph'
import { ear, facing, hearDoppler, Placed } from './listener'
import { PROFILE_OF, PROFILES, type EngineProfile } from './profiles'

type EngineKey = 'rpm' | 'load' | 'throttle' | 'limiter' | 'boost' | 'run' | 'misfire' | 'mesh' | 'meshLevel' | 'motor' | 'motorLevel' | 'doppler' | 'detail' | 'active'
type TyreKey = 'speed' | 'squealF' | 'squealR' | 'slideF' | 'slideR' | 'loadF' | 'loadR' | 'roll' | 'gravel' | 'grass' | 'kerb' | 'wet' | 'wind' | 'scrape' | 'scrapeSpeed' | 'brake' | 'flat' | 'wheelHz' | 'doppler' | 'active'
type TrafficKey = 'rpm' | 'load' | 'speed' | 'wet' | 'skid' | 'doppler' | 'active'
const TAU = Math.PI * 2
const HEAR = 420, HEAR_TRAFFIC = 170

/** Everything a full-fidelity car sounds like: engine worklet plus tyre worklet, shared by the player's and the rivals' chains. */
abstract class CarVoice {
  id = ''
  car: CarId | '' = ''
  /** set by collision events, fades by itself */
  scrape = 0
  scrapeSpeed = 0
  /** hardest suspension hit since it was last read, m/s of compression */
  bump = 0
  protected g: Graph
  protected engine: AudioWorkletNode
  protected tyres: AudioWorkletNode
  protected e: Params<EngineKey>
  protected t: Params<TyreKey>
  protected profile: EngineProfile
  private prev = new Float32Array(4)
  private settling = 0

  constructor(g: Graph, seed: number) {
    this.g = g
    this.profile = PROFILES.v8tt
    this.engine = g.worklet('engine', [2, 1, 1], { profile: this.profile, seed })
    this.tyres = g.worklet('tyres', [2, 2], { seed: seed + 50 })
    this.e = new Params(this.engine); this.t = new Params(this.tyres)
  }

  assign(v: VehicleState) {
    this.id = v.id; this.car = v.carId; this.bump = 0; this.settle()
    for (let i = 0; i < 4; i++) this.prev[i] = v.wheels[i].compression
    const p = PROFILES[PROFILE_OF[v.carId]]
    if (p !== this.profile) { this.profile = p; this.engine.port.postMessage({ t: 'profile', profile: p }) }
  }
  /** a car dropped somewhere new lands on its springs; that is not a bump worth hearing */
  settle() { this.settling = 1; this.scrape = 0 }
  release() { this.id = ''; this.car = ''; this.e.set('active', 0); this.t.set('active', 0) }

  ignition(on: boolean) { this.engine.port.postMessage({ t: 'ignition', on }) }
  /** unburnt fuel lighting off in the pipe */
  pop(level: number) { this.engine.port.postMessage({ t: 'pop', level }) }
  /** torque cut during a full-throttle shift */
  cut(time: number) { this.engine.port.postMessage({ t: 'cut', time }) }

  protected drive(v: VehicleState, dt: number, doppler: number) {
    const e = this.e, t = this.t, p = this.profile, spec = v.spec, w = v.wheels, env = runtime.env
    const speed = Math.abs(v.speed), load = v.engineLoad, c = v.controls, d = v.damage
    const spinR = (Math.abs(w[2].omega) + Math.abs(w[3].omega)) / 2 / TAU, spinF = (Math.abs(w[0].omega) + Math.abs(w[1].omega)) / 2 / TAU
    const rate = ear.rate
    e.set('active', 1); t.set('active', 1)
    e.set('rpm', v.rpm); e.set('load', load); e.set('throttle', c.throttle); e.set('limiter', v.limiter ? 1 : 0); e.set('boost', v.boost)
    e.set('run', v.engineOn ? 1 : 0); e.set('misfire', smoothstep(0.6, 0.1, d.engine) * 0.5)
    const reverse = v.gear < 0
    // reverse is a pair of straight-cut idlers in every gearbox, hence its howl
    e.set('mesh', spinR * spec.gearbox.final * (reverse ? 17 : p.gear.teeth))
    e.set('meshLevel', v.gear === 0 ? 0 : (reverse ? 1.6 : 1) * p.gear.level * (0.3 + 0.7 * Math.abs(load)) * smoothstep(1, 14, speed) * (1 - 0.5 * smoothstep(55, 85, speed)))
    if (spec.hybrid) { e.set('motor', spinF * 9.2 * 12); e.set('motorLevel', smoothstep(0.4, 4, speed) * (0.2 + 0.8 * Math.abs(load)) * (1 - 0.6 * smoothstep(30, 75, speed))) } else e.set('motorLevel', 0)
    e.set('doppler', doppler * rate); t.set('doppler', doppler * rate)

    let squealF = 0, squealR = 0, slideF = 0, slideR = 0, loadF = 0, loadR = 0, roll = 0, gravel = 0, grass = 0, kerb = 0, flat = 0, hit = 0
    const nominal = (spec.mass * 9.81) / 4
    for (let i = 0; i < 4; i++) {
      const wh = w[i], front = i < 2, r = front ? spec.wheels.radiusF : spec.wheels.radiusR
      const rise = dt > 0 ? (wh.compression - this.prev[i]) / dt : 0
      this.prev[i] = wh.compression
      if (rise > hit) hit = rise
      if (!wh.onGround) continue
      const s = wh.surface, hard = s === 'asphalt' || s === 'kerb' || s === 'sidewalk' || s === 'paved'
      if (s === 'asphalt') roll += 0.25
      else if (s === 'sidewalk' || s === 'paved') { roll += 0.25; kerb += 0.05 }
      else if (s === 'kerb') { roll += 0.2; kerb += 0.3 }
      else if (s === 'gravel' || s === 'sand') gravel += 0.25
      else if (s === 'grass') grass += 0.25
      const n = clamp(wh.load / nominal, 0, 2.5)
      if (front) loadF += n / 2; else loadR += n / 2
      if (d.blown[i] && !d.wheelOff[i]) flat = 1
      if (!hard) { if (wh.slip > 1) gravel += 0.1 * Math.min(2, wh.slip - 1); continue }
      // rubber only sings when it is really sliding, not when a slow car shows a large slip ratio
      const along = wh.omega * r - v.speed, across = speed * Math.tan(clamp(wh.slipAngle, -1.2, 1.2))
      const slid = smoothstep(0.5, 3.2, Math.hypot(along, across)), sq = smoothstep(0.78, 1.3, wh.slip) * slid * Math.min(1.2, 0.25 + 0.75 * n) * (1 - 0.85 * env.wetness)
      const past = clamp(wh.slip - 1.1, 0, 2)
      if (front) { squealF = Math.max(squealF, sq); slideF = Math.max(slideF, past) } else { squealR = Math.max(squealR, sq); slideR = Math.max(slideR, past) }
    }
    this.settling = Math.max(0, this.settling - dt * 4)
    if (this.settling === 0 && hit > this.bump) this.bump = hit
    t.set('speed', speed); t.set('squealF', squealF); t.set('squealR', squealR); t.set('slideF', slideF); t.set('slideR', slideR); t.set('loadF', loadF); t.set('loadR', loadR)
    t.set('roll', Math.min(1, roll)); t.set('gravel', Math.min(1, gravel)); t.set('grass', Math.min(1, grass)); t.set('kerb', Math.min(1, kerb)); t.set('wet', env.wetness * Math.min(1, roll))
    this.scrape = damp(this.scrape, 0, 9, dt)
    t.set('scrape', this.scrape); t.set('scrapeSpeed', this.scrapeSpeed)
    // pads sing at low speed and light pressure, more so when hot
    const hot = smoothstep(120, 420, Math.max(w[0].brakeTemp, w[1].brakeTemp))
    t.set('brake', smoothstep(0.08, 0.3, c.brake) * smoothstep(0.4, 1.5, speed) * (1 - smoothstep(4, 9, speed)) * (0.35 + 0.65 * hot))
    t.set('flat', flat); t.set('wheelHz', spinR || spinF)
  }
}

/** One figure for each seat: in the cabin, on the bonnet, behind the car. */
const mix = (cabin: number, hood: number, chase: number) => { const c = ear.cabin, h = ear.hood * (1 - c); return cabin * c + hood * h + chase * (1 - c - h) }

/** The player's car. Exhaust, intake and mechanics are mixed separately because each camera hears a different car. */
export class PlayerVoice extends CarVoice {
  private exhaust: Glide
  private intake: Glide
  private mech: Glide
  private road: Glide
  private wind: Glide
  private exhaustTone: Glide
  private intakeTone: Glide
  private roadTone: Glide
  private windTone: Glide
  private boom: Glide
  private rear: Placed
  private front: Placed
  private under: Placed
  private slap: { delay: Glide; gain: Glide }[]
  private on: Glide
  private taps: Tap[]
  private shut = 0

  constructor(g: Graph) {
    super(g, 1)
    const { ctx } = g, bus = g.engine.in, on = g.gain(0)
    this.on = g.glide(on.gain, 0.04)
    this.rear = new Placed(g, 'equalpower', on); this.front = new Placed(g, 'equalpower', on)
    this.under = new Placed(g, 'equalpower', g.effects.in)

    // a closed cabin booms around 90 Hz and loses almost everything above 1 kHz
    const boom = ctx.createBiquadFilter(); boom.type = 'peaking'; boom.frequency.value = 92; boom.Q.value = 1.1; boom.gain.value = 0; boom.connect(this.rear.node)
    const exF = g.lowpass(20000, boom), ex = g.gain(1, exF); this.engine.connect(ex, 0)
    const inF = g.lowpass(20000, this.front.node), inn = g.gain(0.5, inF), me = g.gain(0.5, inF); this.engine.connect(inn, 1); this.engine.connect(me, 2)
    const rdF = g.lowpass(20000, this.under.node), rd = g.gain(1, rdF); this.tyres.connect(rd, 0)
    const wiF = g.lowpass(20000), wi = g.gain(0, wiF); this.tyres.connect(wi, 1)
    this.exhaust = g.glide(ex.gain); this.intake = g.glide(inn.gain); this.mech = g.glide(me.gain); this.road = g.glide(rd.gain); this.wind = g.glide(wi.gain)
    this.exhaustTone = g.glide(exF.frequency, 0.05, 0.01); this.intakeTone = g.glide(inF.frequency, 0.05, 0.01); this.roadTone = g.glide(rdF.frequency, 0.05, 0.01); this.windTone = g.glide(wiF.frequency, 0.05, 0.01); this.boom = g.glide(boom.gain, 0.05, 0.05)

    this.taps = [new Tap(on, bus), new Tap(wiF, g.effects.in), this.under.tap]; this.rear.tap.set(true); this.front.tap.set(true)

    // the exhaust note thrown back by walls on either side
    this.slap = [-0.85, 0.85].map((pan) => {
      const d = ctx.createDelay(0.5), f = g.lowpass(2600), a = g.gain(0), p = ctx.createStereoPanner()
      p.pan.value = pan; exF.connect(d); d.connect(f); f.connect(a); a.connect(p); p.connect(on)
      return { delay: g.glide(d.delayTime, 0.09, 5e-4), gain: g.glide(a.gain, 0.06) }
    })
  }

  assign(v: VehicleState) { super.assign(v); for (const t of this.taps) t.set(true) }
  release() { super.release(); for (const t of this.taps) t.set(false) }
  fade(dt: number) { this.on.to(0); this.road.to(0); this.wind.to(0); if ((this.shut += dt) > 0.25) this.release() }

  update(v: VehicleState, dt: number, s: Surroundings) {
    const c = ear.cabin, a = ear.attached
    this.shut = 0
    this.drive(v, dt, lerp(hearDoppler(v), 1, a))
    this.on.to(1)
    const d = this.rear.at(v.position.x, v.position.y + 0.4, v.position.z)
    this.front.at(v.position.x, v.position.y + 0.6, v.position.z); this.under.at(v.position.x, v.position.y, v.position.z)
    // seen from outside the car obeys distance like any other
    const far = lerp(distanceGain(d, 9, HEAR, 0.8), 1, a), air = airCutoff(lerp(d, 0, a)), face = lerp(facing(v), -0.6, a)
    this.exhaust.to(mix(0.62, 0.72, 0.95) * far * lerp(1.05, 0.6, (face + 1) / 2)); this.intake.to(mix(0.95, 1.05, 0.5) * far); this.mech.to(mix(0.95, 0.8, 0.55) * far)
    this.exhaustTone.to(Math.min(air, mix(1250, 6500, 20000))); this.intakeTone.to(Math.min(air, mix(3000, 15000, 14000))); this.boom.to(7 * c)
    this.road.to(mix(0.45, 0.65, 0.55) * far); this.roadTone.to(Math.min(air, mix(1500, 14000, 18000)))
    // wind is the listener's own: it blows wherever the camera moves with the car
    this.t.set('wind', a); this.wind.to(mix(0.3, 0.55, 0.22) * a); this.windTone.to(mix(850, 9000, 5200))
    for (let i = 0; i < 2; i++) {
      const w = i ? s.right : s.left, near = w < 45 ? (1 - w / 45) ** 1.5 : 0
      this.slap[i].gain.to(near * 0.42 * (1 - 0.8 * c) * a); if (near > 0) this.slap[i].delay.to(Math.min(0.45, (2 * w) / 343))
    }
  }
}

/** A rival: one binaural source, brighter and louder from behind. */
export class RivalVoice extends CarVoice {
  private at: Placed
  private exhaust: Glide
  private front: Glide
  private road: Glide
  private tone: Glide
  private shut = 0
  private look = 0
  private hidden = 0
  private fresh = true
  constructor(g: Graph, seed: number) {
    super(g, seed)
    this.at = new Placed(g, budget().voices < 5 ? 'equalpower' : 'HRTF', g.outside.engine)
    const f = g.lowpass(18000, this.at.node); f.channelCount = 1; f.channelCountMode = 'explicit'
    const ex = g.gain(0, f), fr = g.gain(0, f), rd = g.gain(0, f)
    this.engine.connect(ex, 0); this.engine.connect(fr, 1); this.engine.connect(fr, 2); this.tyres.connect(rd, 0); this.tyres.connect(rd, 1)
    this.exhaust = g.glide(ex.gain); this.front = g.glide(fr.gain); this.road = g.glide(rd.gain); this.tone = g.glide(f.frequency, 0.08, 0.02)
  }
  assign(v: VehicleState) { super.assign(v); this.at.tap.set(true); this.fresh = true; this.look = 0; this.hidden = 0; this.shut = 0 }
  release() { super.release(); this.at.tap.set(false) }
  /** fade out, then free the voice for another car */
  fade(dt: number) { this.exhaust.to(0); this.front.to(0); this.road.to(0); if ((this.shut += dt) > 0.2) this.release() }
  update(v: VehicleState, dt: number, s: Surroundings) {
    this.shut = 0
    this.drive(v, dt, hearDoppler(v))
    const d = this.at.at(v.position.x, v.position.y + 0.5, v.position.z, this.fresh)
    this.fresh = false
    if ((this.look -= dt) <= 0) { this.look = 0.22; this.hidden = d < 260 && s.blocked(ear.x, ear.z, v.position.x, v.position.z, ear.y) ? 1 : 0 }
    const close = smoothstep(80, 45, d)
    this.e.set('detail', close > 0 ? 1 : 0)
    const g = 1.25 * distanceGain(d, 8, HEAR, 0.7) * (1 - 0.55 * this.hidden), f = (facing(v) + 1) / 2, vol = useGame.getState().volume
    // tyres share the engine's panner, so the effects slider is applied here instead of at the bus
    this.exhaust.to(g * lerp(1, 0.5, f) * 0.85); this.front.to(g * lerp(0.2, 0.65, f) * close); this.road.to(g * 0.8 * Math.min(4, vol.effects / Math.max(0.05, vol.engine)))
    this.t.set('wind', 0.7)
    this.tone.to(airCutoff(d, this.hidden) * lerp(1, 0.6, f))
  }
}

/** speed at the top of each gear of an ordinary car, m/s */
const GEARS = [4.5, 9, 14.5, 21, 29, 70]
export class TrafficVoice {
  id = ''
  private n: AudioWorkletNode
  private p: Params<TrafficKey>
  private at: Placed
  private gain: Glide
  private tone: Glide
  private profile: EngineProfile = PROFILES.i4
  private gear = 0
  private v = 0
  private load = 0
  private shut = 0
  private look = 0
  private hidden = 0
  private fresh = true
  constructor(g: Graph, seed: number) {
    this.n = g.worklet('traffic', [1], { profile: this.profile, seed }); this.p = new Params(this.n)
    this.at = new Placed(g, 'equalpower', g.outside.engine)
    const f = g.lowpass(9000, this.at.node), a = g.gain(0, f); this.n.connect(a)
    this.gain = g.glide(a.gain); this.tone = g.glide(f.frequency, 0.08, 0.02)
  }
  assign(v: VehicleState) {
    this.id = v.id; this.at.tap.set(true); this.fresh = true; this.shut = 0; this.v = Math.abs(v.speed); this.gear = 0; this.load = 0.2; this.look = 0; this.hidden = 0
    const p = PROFILES[PROFILE_OF[v.carId]]
    if (p !== this.profile) { this.profile = p; this.n.port.postMessage({ profile: p }) }
  }
  release() { this.id = ''; this.p.set('active', 0); this.at.tap.set(false) }
  fade(dt: number) { this.gain.to(0); if ((this.shut += dt) > 0.2) this.release() }
  update(c: VehicleState, dt: number, s: Surroundings) {
    this.shut = 0
    const v = Math.abs(c.speed), p = this.p, pr = this.profile
    // traffic has no drivetrain in the simulation: infer gear, revs and load from how it moves
    const acc = dt > 0 ? (v - this.v) / dt : 0
    this.v = v; this.load = damp(this.load, clamp(0.12 + v / 70 + acc * 0.35, 0.05, 1), 5, dt)
    while (this.gear < 5 && v > GEARS[this.gear] * (this.load > 0.6 ? 1.15 : 1)) this.gear++
    while (this.gear > 0 && v < GEARS[this.gear - 1] * 0.8) this.gear--
    const top = pr.red * lerp(0.42, 0.62, this.load)
    p.set('active', 1); p.set('rpm', c.engineOn === false ? 0 : Math.max(pr.idle, (v / GEARS[this.gear]) * top)); p.set('load', this.load); p.set('speed', v); p.set('wet', runtime.env.wetness)
    p.set('skid', smoothstep(5.5, 9, -acc) * smoothstep(2, 6, v)); p.set('doppler', hearDoppler(c) * ear.rate)
    const d = this.at.at(c.position.x, c.position.y + 0.6, c.position.z, this.fresh)
    this.fresh = false
    if ((this.look -= dt) <= 0) { this.look = 0.3; this.hidden = s.blocked(ear.x, ear.z, c.position.x, c.position.z, ear.y) ? 1 : 0 }
    this.gain.to(distanceGain(d, 5, HEAR_TRAFFIC, 1) * (1 - 0.6 * this.hidden) * 0.75); this.tone.to(Math.min(12000, airCutoff(d, this.hidden)))
  }
}

/** Hands the few synth voices to the cars that matter most: the player, then the nearest. */
export class VoicePool {
  readonly player: PlayerVoice
  readonly rivals: RivalVoice[]
  readonly traffic: TrafficVoice[]
  private bestR: string[]
  private bestT: string[]
  private distR: Float64Array
  private distT: Float64Array
  private wait = 0
  constructor(g: Graph, rivals = 5, traffic = 7) {
    this.player = new PlayerVoice(g)
    this.rivals = Array.from({ length: rivals }, (_, i) => new RivalVoice(g, 11 + i * 7)); this.traffic = Array.from({ length: traffic }, (_, i) => new TrafficVoice(g, 101 + i * 13))
    this.bestR = Array(rivals).fill(''); this.bestT = Array(traffic).fill(''); this.distR = new Float64Array(rivals); this.distT = new Float64Array(traffic)
  }
  /** the detailed voice of a vehicle, if it has one at the moment */
  find(id: string): PlayerVoice | RivalVoice | undefined {
    if (!id) return undefined
    if (this.player.id === id) return this.player
    for (let i = 0; i < this.rivals.length; i++) if (this.rivals[i].id === id) return this.rivals[i]
    return undefined
  }

  private rank = (v: VehicleState) => {
    if (v.id === runtime.playerId) return
    const simple = v.fidelity === 'simple', ids = simple ? this.bestT : this.bestR, ds = simple ? this.distT : this.distR
    let d = Math.hypot(v.position.x - ear.x, v.position.y - ear.y, v.position.z - ear.z)
    if (d > (simple ? HEAR_TRAFFIC : HEAR)) return
    // whoever already has a voice keeps it unless clearly beaten
    if (this.has(simple ? this.traffic : this.rivals, v.id)) d *= 0.82
    let i = ids.length - 1
    if (d >= ds[i]) return
    while (i > 0 && ds[i - 1] > d) { ds[i] = ds[i - 1]; ids[i] = ids[i - 1]; i-- }
    ds[i] = d; ids[i] = v.id
  }
  private has(vs: { id: string }[], id: string) { for (let i = 0; i < vs.length; i++) if (vs[i].id === id) return true; return false }
  private seat(vs: (RivalVoice | TrafficVoice)[], want: string[]) {
    for (let k = 0; k < want.length; k++) {
      const id = want[k]
      if (!id || this.has(vs, id)) continue
      const v = runtime.vehicles.get(id)
      if (v) for (let i = 0; i < vs.length; i++) if (!vs[i].id) { vs[i].assign(v); break }
    }
  }
  update(dt: number, s: Surroundings) {
    const p = runtime.player
    if (!p) { if (this.player.id) this.player.fade(dt || 0.016) } else {
      if (this.player.id !== p.id || this.player.car !== p.carId) this.player.assign(p)
      this.player.update(p, dt, s)
    }
    if ((this.wait -= dt) <= 0) {
      this.wait = 0.2
      this.bestR.fill(''); this.bestT.fill(''); this.distR.fill(Infinity); this.distT.fill(Infinity)
      runtime.vehicles.forEach(this.rank)
      this.seat(this.rivals, this.bestR); this.seat(this.traffic, this.bestT)
    }
    this.run(this.rivals, this.bestR, dt, s); this.run(this.traffic, this.bestT, dt, s)
  }
  private run(vs: (RivalVoice | TrafficVoice)[], want: string[], dt: number, s: Surroundings) {
    for (let i = 0; i < vs.length; i++) {
      const x = vs[i]
      if (!x.id) continue
      const v = runtime.vehicles.get(x.id)
      if (!v || !want.includes(x.id)) x.fade(dt || 0.016); else x.update(v, dt, s)
    }
  }
}
