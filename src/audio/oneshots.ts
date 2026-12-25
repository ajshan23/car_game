import { events, type CollisionEvent } from '@/core/events'
import { clock } from '@/core/loop'
import { clamp, smoothstep } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { CarId } from '@/core/types'
import { arena } from '@/world/layout'
import { airCutoff, crashLevel, distanceGain } from './acoustics'
import type { Glide, Graph } from './graph'
import { ear, Placed } from './listener'
import type { VoicePool } from './voices'

const SLOTS = 6
/** A place in the world where one-shots ring out. It rides along with a car when the sound belongs to one. */
interface Slot { at: Placed; tone: Glide; x: number; y: number; z: number; car: string; ox: number; oy: number; oz: number; until: number; level: number }

/** two-note horns: small cars pitch high, trucks low; [low, high] Hz */
const HORNS: Record<CarId, [number, number]> = {
  meridian: [392, 494], fulgor: [415, 523], stahl: [370, 466], sedan: [415, 523], suv: [349, 440], taxi: [440, 554], van: [330, 415], bus: [233, 294],
}

/** Turns game events into sounds. */
export class OneShots {
  private world: AudioWorkletNode
  private own: AudioWorkletNode
  private ui: AudioWorkletNode
  private slots: Slot[]
  private voices: VoicePool
  private offs: (() => void)[] = []
  private lastHit = new Map<string, { t: number; level: number }>()
  private lastOf = new Map<string, number>()
  private place = 0
  private horn = false

  constructor(g: Graph, voices: VoicePool) {
    this.voices = voices
    this.world = g.worklet('fx', Array(SLOTS).fill(1)); this.own = g.worklet('fx', [2]); this.ui = g.worklet('fx', [2])
    this.own.connect(g.effects.in); this.ui.connect(g.ui.in)
    this.slots = Array.from({ length: SLOTS }, (_, i) => {
      const at = new Placed(g, 'equalpower', g.outside.effects), f = g.lowpass(18000, at.node)
      this.world.connect(f, i)
      return { at, tone: g.glide(f.frequency, 0.05, 0.02), x: 0, y: 0, z: 0, car: '', ox: 0, oy: 0, oz: 0, until: 0, level: 0 }
    })
    this.listen()
  }
  dispose() { for (const f of this.offs) f(); this.offs.length = 0 }

  /** a sound at a point in the world; `ref` is how far away it is still at full level, `life` how long it occupies its slot */
  at(kind: string, x: number, y: number, z: number, m: object, level: number, ref = 8, life = 1.2, car = '') {
    const d = Math.hypot(x - ear.x, y - ear.y, z - ear.z), gain = level * distanceGain(d, ref, 380, 0.9)
    if (gain < 0.004) return
    const now = clock.real
    let s = this.slots[0]
    for (const c of this.slots) if (c.until < now) { s = c; break } else if (c.until - now < s.until - now) s = c
    // every slot busy: only something louder may take one over
    if (s.until > now && s.level > gain * 1.5) return
    s.x = x; s.y = y; s.z = z; s.until = now + life; s.at.tap.set(true); s.level = gain; s.car = ''
    const v = car ? runtime.vehicles.get(car) : undefined
    if (v) { s.car = car; s.ox = x - v.position.x; s.oy = y - v.position.y; s.oz = z - v.position.z }
    s.at.at(x, y, z, true); s.tone.at(Math.min(18000, airCutoff(d)))
    this.world.port.postMessage({ t: kind, slot: this.slots.indexOf(s), gain, ...m })
  }
  /** a sound felt through the player's own car */
  inside(kind: string, m: object = {}, gain = 1) { this.own.port.postMessage({ t: kind, gain, ...m }) }
  interface(kind: string, m: object = {}, gain = 1) { this.ui.port.postMessage({ t: kind, gain, ...m }) }
  clear() { this.world.port.postMessage({ t: 'clear' }); this.own.port.postMessage({ t: 'clear' }); this.lastHit.clear(); this.lastOf.clear() }

  /** true at most once per `gap` seconds for a given key */
  private once(key: string, gap: number) {
    if (clock.time - (this.lastOf.get(key) ?? -9) < gap && clock.time >= (this.lastOf.get(key) ?? 0)) return false
    if (this.lastOf.size > 200) for (const [k, t] of this.lastOf) if (clock.time - t > 30) this.lastOf.delete(k)
    this.lastOf.set(key, clock.time)
    return true
  }

  update() {
    for (const s of this.slots) {
      // leave room for the longest ring before taking the slot out of the graph
      if (s.until < clock.real) { if (s.until < clock.real - 3) s.at.tap.set(false); continue }
      const v = s.car ? runtime.vehicles.get(s.car) : undefined
      if (v) { s.x = v.position.x + s.ox; s.y = v.position.y + s.oy; s.z = v.position.z + s.oz }
      s.at.at(s.x, s.y, s.z)
    }
    const p = runtime.player, voice = this.voices.player
    if (voice.bump > 0.9 && p && this.once('bump', 0.11)) this.inside('bump', { level: clamp((voice.bump - 0.7) / 3.2, 0.06, 1) }, 0.75)
    voice.bump = 0
    const horn = !!p?.controls.horn && !clock.paused
    if (horn !== this.horn) {
      this.horn = horn
      if (horn && p) this.inside('horn', { id: 'own', notes: HORNS[p.carId], level: 0.42, hold: 8 }); else this.own.port.postMessage({ t: 'stop', id: 'own' })
    }
  }

  private collision = (c: CollisionEvent) => {
    const v = runtime.vehicles.get(c.vehicleId), voice = this.voices.find(c.vehicleId), mine = c.vehicleId === runtime.playerId
    if (voice && c.tangential > 1.2) {
      const s = clamp(c.tangential / 9, 0, 1) * clamp((c.impulse / (v?.spec.mass ?? 1500)) * 3.5 + 0.12, 0, 1)
      voice.scrape = Math.max(voice.scrape, s); voice.scrapeSpeed = c.tangential
    }
    // leaning on a wall is a scrape, not a string of blows
    const level = crashLevel(c.energy) * (0.25 + 0.75 * smoothstep(0.4, 3, c.closing))
    if (level < 0.03 || c.closing < 0.35) return
    // both cars of a pair report the same contact, and a grinding contact reports many times a second
    const key = c.other === 'vehicle' && c.otherId ? (c.vehicleId < c.otherId ? c.vehicleId + c.otherId : c.otherId + c.vehicleId) : c.vehicleId
    const last = this.lastHit.get(key)
    if (last && clock.time - last.t < 0.14 && clock.time >= last.t && level < last.level * 1.35) return
    if (last) { last.t = clock.time; last.level = level } else this.lastHit.set(key, { t: clock.time, level })
    // the rails of the highway are steel, its median is not
    const mat = c.other === 'barrier' ? (arena.highway && c.otherMaterial === 'metal' ? 'metal' : 'concrete') : c.other === 'vehicle' ? 'metal' : c.other === 'ground' ? 'ground' : (c.otherMaterial ?? 'concrete')
    this.at('crash', c.x, c.y, c.z, { level, sharp: clamp(c.closing / 22, 0, 1), mat: c.other === 'vehicle' ? 'car' : mat }, (mine ? 1.2 : 1) + 1.6 * level, 9, 0.5 + 1.6 * level, c.vehicleId)
    // a guard rail is the only long run of steel on either map
    if (c.other !== 'vehicle' && c.other !== 'prop' && mat === 'metal') this.at('rail', c.x, c.y, c.z, { level: level * 0.9 }, 0.85, 8, 2)
  }

  private listen() {
    const on: typeof events.on = (k, fn) => { const off = events.on(k, fn); this.offs.push(off); return off }
    const isMe = (id: string) => id !== '' && id === runtime.playerId
    on('collision', this.collision)
    on('shift', (e) => {
      const v = runtime.vehicles.get(e.vehicleId), voice = this.voices.find(e.vehicleId)
      if (!v || !voice) return
      const revs = v.rpm / v.spec.engine.redline
      if (e.to > e.from && e.from > 0 && v.engineLoad > 0.5 && revs > 0.55) { voice.cut(Math.min(0.09, v.spec.gearbox.shiftTime)); voice.pop(0.3 + 0.5 * revs) }
      if (isMe(e.vehicleId) && !e.missed) this.inside('clunk', { kind: v.transmission === 'manual' ? 2 : v.carId === 'stahl' ? 1 : 0, level: 0.35 + 0.3 * revs }, 0.45 + 0.4 * ear.cabin)
    })
    on('grind', (e) => { if (isMe(e.vehicleId) && this.once('grind', 0.3)) this.inside('grind', { hz: clamp((runtime.player?.rpm ?? 3000) / 28, 60, 260) }, 0.6) })
    on('stall', (e) => { if (isMe(e.vehicleId)) this.inside('bump', { level: 0.5 }, 0.7) })
    on('ignition', (e) => this.voices.find(e.vehicleId)?.ignition(e.on))
    on('vehicle:reset', (e) => this.voices.find(e.vehicleId)?.settle())
    on('backfire', (e) => { if (this.once('bf' + e.vehicleId, 0.05)) this.voices.find(e.vehicleId)?.pop(1.1) })
    on('glass:break', (e) => this.at('glass', e.x, e.y, e.z, { level: 0.85 }, 0.7, 6, 1.2, e.vehicleId))
    on('part:detach', (e) => this.at('part', e.x, e.y, e.z, { level: /Bumper|Door|Hood|Wing/.test(e.part) ? 1 : 0.45 }, 0.75, 6, 1.8))
    on('tyre:blow', (e) => { const v = runtime.vehicles.get(e.vehicleId); if (!v) return; const w = v.wheels[e.wheel]; this.at('blowout', w.cx, w.cy, w.cz, {}, 0.9, 10, 1, e.vehicleId) })
    on('prop:hit', (e) => this.at('prop', e.x, e.y, e.z, { kind: e.kind, level: clamp(Math.log10(1 + e.impulse) / 4, 0.12, 1) }, 0.85, 8, 1.5))
    on('splash', (e) => { if (this.once('splash', 0.12)) this.at('splash', e.x, e.y, e.z, { level: clamp(e.speed / 26, 0.1, 1) }, 0.75, 7, 1) })
    on('npc:horn', (e) => {
      const v = runtime.vehicles.get(e.vehicleId)
      if (!this.once('horn' + e.vehicleId, 0.6)) return
      // hands differ: a tap, a double tap or a long lean on the button
      const r = Math.random(), notes = HORNS[v?.carId ?? 'sedan'], k = 0.97 + 0.06 * ((e.vehicleId.length * 7 + e.vehicleId.charCodeAt(e.vehicleId.length - 1)) % 10) / 10
      this.at('horn', e.x, e.y + 0.8, e.z, { notes: [notes[0] * k, notes[1] * k], level: 0.6, hold: r < 0.45 ? 0.16 + 0.12 * Math.random() : 0.5 + 0.9 * Math.random() }, 0.7, 9, 1.4, e.vehicleId)
    })
    on('npc:nearmiss', (e) => { if (this.once('shout', 0.35)) this.at('shout', e.x, e.y + 1.6, e.z, { level: 0.8 }, 0.8, 5, 0.9) })
    on('npc:scream', (e) => { if (this.once('scream', 0.5)) this.at('shout', e.x, e.y + 1.6, e.z, { kind: 'scream', level: 0.8 }, 0.8, 6, 1.2) })
    on('race:countdown', (e) => { if (e.n > 0) this.interface('beep') })
    on('race:go', () => { this.place = runtime.race.entries.find((x) => x.id === runtime.playerId)?.position ?? 0; this.interface('go') })
    on('race:lap', (e) => {
      if (!isMe(e.vehicleId) || e.lap >= runtime.race.laps) return
      this.interface('stinger', { kind: e.lap === runtime.race.laps - 1 ? 'final' : e.best ? 'best' : 'lap' }, 0.7)
    })
    on('race:finish', (e) => { if (isMe(e.vehicleId)) this.interface('stinger', { kind: e.position === 1 ? 'win' : 'finish' }, 0.8) })
    on('race:overtake', (e) => {
      if (!isMe(e.vehicleId)) return
      const was = this.place
      this.place = e.position
      if (was && was !== e.position && useGame.getState().phase === 'racing') this.interface('stinger', { kind: e.position < was ? 'up' : 'down' }, 0.55)
    })
    on('highway:pass', (e) => {
      const me = runtime.player, car = runtime.vehicles.get(e.vehicleId), rush = clamp(((me?.speed ?? 0) - (car?.speed ?? 0)) / 40, 0.2, 1)
      // the air between two cars has to go somewhere: the less room, the harder it slaps
      this.at('whoosh', e.x, e.y + 0.8, e.z, { level: rush * (0.35 + 0.65 * smoothstep(4, 0.4, e.gap)) }, 2.8, 8, 0.5, e.vehicleId)
      if (e.close && this.once('pass', 0.3)) this.interface('stinger', { kind: 'up' }, 0.4)
    })
    on('highway:bust', () => this.interface('stinger', { kind: 'down' }, 0.5))
    on('highway:over', (e) => this.interface('stinger', { kind: e.record ? 'best' : 'finish' }, 0.6))
    on('ui:click', () => this.interface('click', {}, 0.5)); on('ui:hover', () => this.interface('hover', {}, 0.5))
    on('session:end', () => this.clear())
  }
}
