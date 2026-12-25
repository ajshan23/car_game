/**
 * The rules of a highway run: distance, points for overtaking, a multiplier for doing it again soon, and the end of the run when
 * the car is finished. No rendering and no React; the display reads `runtime.highway`.
 */
import { events, type CollisionEvent } from '@/core/events'
import { clamp } from '@/core/rng'
import { runtime } from '@/core/runtime'
import type { VehicleState } from '@/core/types'
import { isTestRun } from '@/ui/flags'
import { PAVED, deltaH, highwayAt, highwayHere, highwayPoint, onHighway } from '@/world/highway/layout'

const KMH = 1 / 3.6
/** A pass needs this much speed, and this much more of it than the other car. */
const MIN_SPEED = 80 * KMH, MIN_CLOSING = 20 * KMH
/** Less air than this between the two cars, in metres, is a close pass. */
export const CLOSE_GAP = 1.1
/** How long a streak lasts without another pass, s, and the most it multiplies by. */
export const COMBO_TIME = 5, COMBO_MAX = 5
/** Closing speed above which a contact is a crash and not a scrape, m/s. */
const CRASH = 4
/** Points per metre up to 200 km/h, three times as many from 260 on. */
const PER_METRE = 0.05
/** Only cars this near are watched, m: at 60 frames a second the fastest closing speed covers two. */
const WATCH = 60
/** Seconds before a wreck that has come to rest, or an engine that is dead or burning, ends the run. */
const REST_TIME = 2.5, DEAD_TIME = 4
/** Under this many metres the other driver may lean on the horn. */
const RUDE = 0.6

/** What a pass is worth before the multiplier: more with speed, and a bonus that gets steeper the less air there was. */
export const passPoints = (speed: number, gap: number, close: boolean) => 50 * Math.pow(speed / (100 * KMH), 1.3) + (close ? 100 + 300 * (1 - gap / CLOSE_GAP) ** 2 : 0)

/** Damage nobody could drive home with; a reset then also counts as a visit to the mechanics. */
export function undrivable(v: VehicleState): boolean {
  const d = v.damage
  return d.engine < 0.25 || d.gearbox < 0.2 || d.steering < 0.3 || d.onFire || d.wheelOff.includes(true) || d.blown.includes(true) || d.toe.some((t) => Math.abs(t) > 0.09)
}

/* ───────── best score ───────── */
const KEY = 'apex-city.highway'
/** Test runs neither read nor write it, and without storage it lasts as long as the page. */
function load(): number {
  if (isTestRun) return 0
  try { const n = JSON.parse(localStorage.getItem(KEY) ?? 'null')?.best; return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0 } catch { return 0 }
}
function save(best: number) {
  if (isTestRun) return
  try { localStorage.setItem(KEY, JSON.stringify({ best })) } catch { /* private mode: the page remembers it until it closes */ }
}

// the menu shows it before the first run
runtime.highway.best = load()

/** A phone may throw the page away once it is out of sight, in the middle of the best run ever. */
function keepWhenHidden(keep: () => void): (() => void)[] {
  if (typeof document === 'undefined') return []
  const hidden = () => { if (document.hidden) keep() }
  document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', keep)
  return [() => document.removeEventListener('visibilitychange', hidden), () => window.removeEventListener('pagehide', keep)]
}

/** One car near the player, as it was when last looked at. */
interface Seen { frame: number; /** metres ahead of the player, middle to middle, and air between the sides */ ahead: number; side: number; /** counted, or crashed into */ done: boolean; touched: boolean }

/** How a car lies on the road: half the width it takes up, and how far its middle is ahead of its origin. */
const lie = { across: 0, middle: 0 }
function measure(v: VehicleState, tx: number, tz: number) {
  const q = v.quaternion, d = v.spec.dims, fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y), c = fx * tx + fz * tz, s = Math.abs(fx * tz - fz * tx)
  lie.across = (Math.abs(c) * d.width + s * d.length) / 2; lie.middle = c * (d.wheelbase / 2 + d.frontOverhang - d.length / 2)
}

/** The run whose handlers are on the bus. A new one retires it, in case its session ended without a word. */
let current: HighwayRun | null = null

export class HighwayRun {
  over = false
  private readonly pos = highwayHere()
  private readonly other = highwayHere()
  private readonly road = highwayPoint()
  /** keyed by the state itself, so a car that is recycled under its old name counts as a new one */
  private readonly seen = new WeakMap<VehicleState, Seen>()
  private frame = 0
  /** seconds the streak has left */
  private left = 0
  private fraction = 0
  private resting = 0
  private dying = 0
  /** the score to beat, and the one in storage */
  private readonly before: number
  private saved: number
  private readonly off: (() => void)[]

  constructor(private readonly rnd: () => number = Math.random) {
    const h = runtime.highway
    this.saved = load(); this.before = Math.max(h.best, this.saved)
    Object.assign(h, { s: 0, lat: 0, distance: 0, time: 0, topSpeed: 0, score: 0, combo: 1, comboLeft: 0, passes: 0, close: 0, best: this.before, record: false })
    current?.dispose(); current = this
    this.off = [
      events.on('collision', (e) => this.onCollision(e)),
      // whoever was put somewhere else passed nobody on the way there
      events.on('vehicle:reset', (e) => { if (e.vehicleId === runtime.playerId) this.frame += 2; else { const v = runtime.vehicles.get(e.vehicleId); if (v) this.seen.delete(v) } }),
      events.on('session:end', () => this.dispose()),
      ...keepWhenHidden(() => this.keep()),
    ]
  }
  /** Stops listening and keeps the best score. Called by itself at the end of the run or of the session. */
  dispose() {
    for (const f of this.off) f()
    this.off.length = 0
    if (current === this) current = null
    this.keep()
  }

  /** Called once a frame while the player drives. */
  update(dt: number, me: VehicleState) {
    const h = runtime.highway, { pos } = this
    onHighway(me.position.x, me.position.z, pos)
    h.s = pos.s; h.lat = pos.lat
    if (this.over || dt <= 0) return
    this.frame++
    const road = highwayAt(pos.s, this.road), along = me.velocity.x * road.tx + me.velocity.z * road.tz
    h.time += dt; h.distance += Math.max(0, along) * dt; h.topSpeed = Math.max(h.topSpeed, me.speed)
    this.left = Math.max(0, this.left - dt)
    if (this.left === 0 && h.combo > 1) { h.combo = 1; this.keep() }
    // on the player's own carriageway, on the tarmac, on its wheels, the right way
    const earning = pos.lat > 0 && pos.lat < PAVED && !me.upsideDown && along > 0
    if (earning) this.earn(along * dt * PER_METRE * (1 + 2 * clamp((along - 200 * KMH) / (60 * KMH), 0, 1)))
    this.look(me, along, earning)
    h.comboLeft = this.left / COMBO_TIME
    this.condition(dt, me)
  }

  private look(me: VehicleState, along: number, earning: boolean) {
    const { frame, other, road } = this
    measure(me, road.tx, road.tz)
    const across = lie.across, middle = lie.middle, x = me.position.x, z = me.position.z
    for (const v of runtime.vehicles.values()) {
      const dx = v.position.x - x, dz = v.position.z - z
      if (v === me || dx * dx + dz * dz > WATCH * WATCH) continue
      onHighway(v.position.x, v.position.z, other)
      measure(v, road.tx, road.tz)
      const ahead = deltaH(this.pos.s, other.s) + lie.middle - middle, side = Math.abs(other.lat - this.pos.lat) - lie.across - across
      let c = this.seen.get(v)
      if (!c) this.seen.set(v, (c = { frame: 0, ahead: 0, side: 0, done: false, touched: false }))
      if (c.frame === frame - 1 && c.ahead > 0 && ahead <= 0 && earning && !c.done && other.lat > 0) {
        const theirs = v.velocity.x * road.tx + v.velocity.z * road.tz
        // going our way or as good as standing: a wreck that still rolls backwards counts, nobody drives like that
        if (theirs > -5 && along > MIN_SPEED && along - theirs > MIN_CLOSING) { c.done = true; this.pass(v, along, Math.max(0, c.side + ((side - c.side) * c.ahead) / (c.ahead - ahead)), c.touched) }
      }
      c.frame = frame; c.ahead = ahead; c.side = side
    }
  }

  private pass(v: VehicleState, speed: number, gap: number, touched: boolean) {
    // paint on paint is not a close shave: that car counts, but without the bonus
    const h = runtime.highway, close = gap < CLOSE_GAP && !touched, points = Math.round((passPoints(speed, gap, close) * h.combo) / 5) * 5, combo = h.combo, p = v.position
    this.earn(points)
    h.passes++; if (close) h.close++
    if (this.left > 0) h.combo = Math.min(COMBO_MAX, h.combo + (close ? 0.5 : 0.25))
    this.left = COMBO_TIME
    events.emit('highway:pass', { vehicleId: v.id, gap, close, points, combo, x: p.x, y: p.y, z: p.z })
    if (gap < RUDE && this.rnd() < 0.5) events.emit('npc:horn', { x: p.x, y: p.y + 1, z: p.z, vehicleId: v.id })
  }

  /** Whole points only: that is what the display shows and what is kept. */
  private earn(points: number) {
    const h = runtime.highway
    this.fraction += points
    const whole = Math.floor(this.fraction)
    this.fraction -= whole; h.score += whole
    if (h.score > h.best) { h.best = h.score; if (this.before > 0) h.record = true }
  }
  private keep() { const { best } = runtime.highway; if (best > this.saved) { this.saved = best; save(best) } }

  private onCollision(e: CollisionEvent) {
    if (e.vehicleId !== runtime.playerId || e.other === 'ground' || e.other === 'prop') return
    const h = runtime.highway, v = e.otherId ? runtime.vehicles.get(e.otherId) : undefined, c = v && this.seen.get(v)
    if (c) { c.touched = true; if (e.closing > CRASH) c.done = true }
    if (e.closing <= CRASH) return
    if (h.combo > 1) events.emit('highway:bust', { combo: h.combo })
    h.combo = 1; h.comboLeft = this.left = 0
    this.keep()
  }

  /** The run lasts as long as the car can carry on. */
  private condition(dt: number, me: VehicleState) {
    const d = me.damage
    this.resting = undrivable(me) && me.velocity.lengthSq() < 9 ? this.resting + dt : 0
    this.dying = d.engine <= 0.02 || d.onFire ? this.dying + dt : 0
    if (this.resting >= REST_TIME || this.dying >= DEAD_TIME) this.finish()
  }
  /** Ends the run here and now. */
  finish() {
    if (this.over) return
    const h = runtime.highway
    this.over = true
    // the very first score is a record too, but nothing to announce while driving
    h.record = h.score > this.before
    h.combo = 1; h.comboLeft = 0
    this.dispose()
    events.emit('highway:over', { score: h.score, record: h.record })
  }
}
