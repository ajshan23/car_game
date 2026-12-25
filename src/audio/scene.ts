import { events } from '@/core/events'
import { clock } from '@/core/loop'
import { clamp, damp, lerp, smoothstep } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { Phase, VehicleState } from '@/core/types'
import { highwayY } from '@/world/highway/layout'
import { arena, cityMask, districtAt, LAKE, SEA_Z, STANDS, type Stand } from '@/world/layout'
import { BUILDINGS } from '@/world/placements'
import { airCutoff, distanceGain, SOUND_SPEED, Surroundings } from './acoustics'
import { Params, Tap, type Glide, type Graph } from './graph'
import { ear, Placed } from './listener'

const HEAR_STAND = 340
type AmbKey = 'city' | 'birds' | 'crickets' | 'sea' | 'lake' | 'rain' | 'roof' | 'wind' | 'gulls' | 'active'
const SCORE: Record<Phase, string> = { boot: 'off', intro: 'intro', menu: 'menu', garage: 'garage', grid: 'grid', racing: 'race', finished: 'finish', roaming: 'roam' }
/** how much of the city is heard in each phase: menus are quiet, not dead */
const PRESENCE: Record<Phase, number> = { boot: 0, intro: 0.6, menu: 0.4, garage: 0.12, grid: 1, racing: 1, finished: 1, roaming: 1 }

/** One grandstand's worth of people. Two of these follow the listener round the circuit. */
class StandVoice {
  stand: Stand | null = null
  private n: AudioWorkletNode
  private p: Params<'excite' | 'active'>
  private at: Placed
  private gain: Glide
  private tone: Glide
  constructor(g: Graph, seed: number) {
    this.n = g.worklet('crowd', [2], { seed }); this.p = new Params(this.n)
    this.at = new Placed(g, 'equalpower', g.outside.ambience)
    const f = g.lowpass(12000, this.at.node), a = g.gain(0, f); this.n.connect(a)
    this.gain = g.glide(a.gain, 0.12); this.tone = g.glide(f.frequency, 0.12, 0.02)
  }
  send(m: object) { this.n.port.postMessage(m) }
  update(excite: number, presence: number) {
    const s = this.stand
    if (!s) { this.gain.to(0); this.p.set('active', 0); this.at.tap.set(false); return }
    this.at.tap.set(true)
    // a stand is 60 m wide: listen to its nearest part, not its centre
    const c = Math.cos(s.yaw), n = Math.sin(s.yaw), along = clamp((ear.x - s.x) * c - (ear.z - s.z) * n, -s.length / 2, s.length / 2)
    const d = this.at.at(s.x + along * c, 4, s.z - along * n)
    this.p.set('active', 1); this.p.set('excite', excite); this.gain.to(distanceGain(d, 20, HEAR_STAND, 0.9) * presence); this.tone.to(airCutoff(d) * 0.8)
  }
}

/** Everything that is not a vehicle or an event: weather, places, people, echoes, music. */
export class Scene {
  private readonly streets = new Surroundings(BUILDINGS)
  /** nothing on the ring road throws a sound back */
  private readonly fields = new Surroundings([])
  get surroundings() { return arena.highway ? this.fields : this.streets }
  private g: Graph
  private amb: AudioWorkletNode
  private a: Params<AmbKey>
  private bed: Glide
  private roofNode: AudioWorkletNode
  private roofTap: Tap
  private roof: Params<AmbKey>
  private crowd: StandVoice[]
  private heat = new Float32Array(STANDS.length)
  private music: AudioWorkletNode
  private m: Params<'energy' | 'muffle'>
  private musicState = 'off'
  private wait = 0
  /** true while the player sits in a car, false in menus and the intro */
  driving = false
  private offs: (() => void)[]

  constructor(g: Graph) {
    this.g = g
    this.amb = g.worklet('ambience', [2]); this.a = new Params(this.amb)
    const bed = g.gain(0, g.outside.ambience); this.amb.connect(bed); this.bed = g.glide(bed.gain, 0.2)
    // rain on the roof is inside with the driver, so it bypasses the windscreen filter
    this.roofNode = g.worklet('ambience', [2]); this.roof = new Params(this.roofNode); this.roofTap = new Tap(this.roofNode, g.ambience.in)
    this.crowd = [new StandVoice(g, 31), new StandVoice(g, 77)]
    this.music = g.worklet('music', [2]); this.m = new Params(this.music); this.music.connect(g.music.in)
    this.offs = [
      events.on('crowd:react', (e) => {
        let best = 0, bd = Infinity
        for (let i = 0; i < STANDS.length; i++) { const d = Math.hypot(STANDS[i].x - e.x, STANDS[i].z - e.z); if (d < bd) { bd = d; best = i } }
        if (bd > 160) return
        const v = this.crowd.find((c) => c.stand === STANDS[best])
        if (e.kind === 'gasp') { this.heat[best] *= 0.4; v?.send({ t: 'gasp', level: e.level }) } else this.heat[best] = Math.max(this.heat[best], e.kind === 'wave' ? 0.55 * e.level : e.level)
        if (e.kind === 'wave') v?.send({ t: 'clap', level: 0.6 * e.level })
      }),
      events.on('lightning', (e) => this.amb.port.postMessage({ t: 'thunder', delay: Math.min(14, e.distance / SOUND_SPEED), distance: e.distance, level: clamp(0.4 + 0.6 * e.intensity, 0, 1) })),
      events.on('race:finish', () => { for (let i = 0; i < 5; i++) this.heat[i] = 1; for (const c of this.crowd) c.send({ t: 'clap', level: 1 }) }),
      events.on('race:go', () => { for (let i = 0; i < 5; i++) this.heat[i] = 1 }),
    ]
  }
  dispose() { for (const f of this.offs) f() }

  /** a car at speed warms up the stand it passes */
  private pass = (v: VehicleState) => {
    if (v.kind === 'traffic' || v.fidelity === 'simple') return
    const s = Math.hypot(v.velocity.x, v.velocity.z)
    if (s < 12) return
    for (let i = 0; i < STANDS.length; i++) {
      const t = STANDS[i], d = Math.hypot(t.x - v.position.x, t.z - v.position.z)
      if (d < 75) this.heat[i] = Math.max(this.heat[i], (1 - d / 75) * smoothstep(12, 60, s) * (v.id === runtime.playerId ? 0.9 : 0.65))
    }
  }

  update(dt: number, real: number) {
    const st = useGame.getState(), e = runtime.env, phase = st.phase, presence = PRESENCE[phase], { x, y, z } = ear
    const s = this.surroundings
    if ((this.wait -= real) <= 0) {
      this.wait = 0.25
      s.refresh(x, y, z)
      runtime.vehicles.forEach(this.pass)
      // the two nearest stands, each keeping its voice while it stays among them
      let a = -1, b = -1, da = HEAR_STAND, dbb = HEAR_STAND
      for (let i = 0; i < STANDS.length; i++) { const d = Math.hypot(STANDS[i].x - x, STANDS[i].z - z); if (d < da) { dbb = da; b = a; da = d; a = i } else if (d < dbb) { dbb = d; b = i } }
      const A = a < 0 ? null : STANDS[a], B = b < 0 ? null : STANDS[b], [p, q] = this.crowd
      if (p.stand === B || q.stand === A) { p.stand = B; q.stand = A } else { p.stand = A; q.stand = B }
    }
    s.sides(x, z, ear.fx, ear.fz)
    this.driving = phase === 'racing' || phase === 'roaming' || phase === 'grid'
    const racing = phase === 'racing' || phase === 'grid' || phase === 'finished'
    for (let i = 0; i < this.heat.length; i++) this.heat[i] = damp(this.heat[i], racing ? 0.26 : 0.06, 0.55, dt)
    for (const c of this.crowd) c.update(c.stand ? this.heat[c.stand.id] : 0, presence)

    /* places; around the ring road there is open country, whatever the city's map says about these coordinates */
    const open = arena.highway, city = open ? 0 : cityMask(x, z), high = smoothstep(120, 20, open ? y - highwayY(runtime.highway.s) : y), day = 1 - e.night, dry = 1 - smoothstep(0.05, 0.35, e.rain), district = districtAt(x, z)
    const sea = open ? 0 : smoothstep(150, 8, SEA_Z - z), lake = open ? 0 : smoothstep(70, 0, (Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) - 1) * 60)
    const p = this.a, wind = clamp(Math.hypot(e.windX, e.windZ) / 11, 0, 1)
    p.set('active', presence > 0 ? 1 : 0)
    p.set('city', city * (district === 'downtown' ? 1 : 0.6) * lerp(1, 0.6, e.night)); p.set('birds', clamp((1 - city) + (district === 'residential' ? 0.35 : 0.08), 0, 1) * day * dry * high)
    p.set('crickets', (1 - city) * e.night * dry * high); p.set('sea', sea); p.set('gulls', sea * day * dry * 0.8); p.set('lake', lake * high)
    p.set('rain', e.rain); p.set('wind', clamp((open ? 0.4 : 0.15) + wind + (1 - high) * 0.4, 0, 1)); this.bed.to(presence * lerp(1, 0.75, ear.attached))
    const onRoof = e.rain * ear.cabin
    this.roofTap.set(onRoof > 0.004); this.roof.set('roof', onRoof)

    /* echoes: facades close in, or nothing but trees */
    const enclosed = clamp(1.15 * (1 - s.openness), 0, 1), inside = 1 - 0.75 * ear.cabin
    this.g.street.to(0.34 * enclosed * inside); this.g.open.to(0.11 * (1 - enclosed) * inside)

    /* score */
    const run = open && phase === 'roaming', want = run ? 'race' : SCORE[phase]
    if (want !== this.musicState) { this.musicState = want; this.music.port.postMessage({ t: 'state', state: want, now: phase === 'finished' }) }
    const v = runtime.player, r = runtime.race
    let last = false
    for (let i = 0; i < r.entries.length; i++) if (r.entries[i].id === runtime.playerId) last = r.laps > 1 && r.entries[i].lap >= r.laps
    const pace = smoothstep(10, 75, v ? Math.abs(v.speed) : 0)
    // on the highway the lead comes in with the streak, most of it with the first few cars
    this.m.set('energy', run ? 0.3 + 0.25 * pace + 0.4 * (1 - 1 / Math.max(1, runtime.highway.combo)) : phase === 'racing' ? clamp(0.35 + 0.35 * pace + (last ? 0.3 : 0), 0, 1) : phase === 'intro' ? 0.55 : 0.3)
    this.m.set('muffle', clock.paused ? 0.85 : 0)
  }
}
