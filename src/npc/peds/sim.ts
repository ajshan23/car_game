/**
 * Pedestrians: individual agents who follow pavements and zebra crossings, avoid furniture and each other, live small
 * lives (chat, phone, shop windows, benches) and look after themselves when a car comes at them. Headless.
 */
import { clamp, damp, mulberry32, smoothstep, wrapAngle } from '@/core/rng'
import { signalColor, canWalkAcross } from '@/core/signals'
import type { CollisionEvent, GameEvents } from '@/core/events'
import type { Env, GameMode, Obstacle, PropState, VehicleState } from '@/core/types'
import { CIRCUIT, STANDS, projectToCircuit, roadSDF, surfaceHeight } from '@/world/layout'
import { OBSTACLES, PROPS } from '@/world/placements'
import { newSample } from '../path'
import { SolidGrid } from '../solids'
import type { Walkers } from '../walkers'
import { PED_HOOD, PED_PHONE, PED_UMBRELLA } from '../people/rig.glsl'
import { WALK_LINKS, WALK_NODES, type WalkLink } from './graph'
import { JOINTS, cycleLength, gestureJoints, type Gesture, type PoseInput } from './pose'

export type PedMode =
  | 'walk' | 'wait' | 'idle' | 'talk' | 'shop' | 'sit' | 'watch' // everyday life
  | 'back' | 'run' | 'dive' | 'air' | 'lie' | 'rise' // in danger
  | 'shout' | 'film' | 'flee' | 'shelter' | 'gawk'
export interface Ped {
  i: number; variant: number; seed: number; scale: number; colors: [number, number, number, number]
  x: number; y: number; z: number; yaw: number
  /** signed speed along the heading; ballistic velocity while airborne */
  speed: number; turn: number; vx: number; vy: number; vz: number
  mode: PedMode; t: number; until: number
  link: WalkLink | null; dir: 1 | -1; s: number; lat: number; pace: number
  /** where to look, NaN = nowhere special */
  fx: number; fy: number; fz: number; focus: number
  gesture: Gesture; umbrella: boolean; hasUmbrella: boolean; onPhone: boolean
  alarm: number; escX: number; escZ: number; closest: number; scareSpeed: number; screamCd: number
  avoidX: number; avoidZ: number
  phase: number; tilt: number; tiltX: number; tiltZ: number; lift: number; air: number; hunch: number; sit: number
  seat: number; group: number
  /** chosen next link while waiting at a node, -1 = undecided; the direction to face meanwhile; circuit hint for watchers */
  plan: number; waitYaw: number; s2: number
  joints: Float32Array
}
export interface PedView { x: number; z: number; visible: (x: number, z: number) => boolean }
export interface PedHooks { emit: <K extends 'npc:scream' | 'npc:nearmiss' | 'crowd:react'>(k: K, e: GameEvents[K]) => void }
export interface PedWorld { vehicles: ReadonlyMap<string, VehicleState>; playerId: string; env: Pick<Env, 'rain' | 'wetness'>; mode: GameMode; props: readonly PropState[] }
export type Colorist = (rnd: () => number) => [number, number, number, number]

const PROP_R: Partial<Record<string, number>> = { lamp: 0.16, trafficlight: 0.2, bin: 0.35, bench: 0.75, hydrant: 0.2, bollard: 0.14, sign: 0.1, barrel: 0.35, tyrestack: 0.45, cafe_table: 0.75, mailbox: 0.4, cone: 0.2 }
const RADIUS = 0.27
const NEAR_KEEP = 150, NEAR_SPAWN = 125
/** Predicted path of a car: sampled every LOOK seconds. */
const LOOK = 0.25, LOOKS = 9
interface Fast { v: VehicleState; x: Float32Array; z: Float32Array; fx: number; fz: number; sp: number; halfW: number; front: number; rear: number; civil: boolean }

const smp = newSample()
const p2 = { x: 0, z: 0 }

export class PedSim {
  readonly peds: Ped[] = []
  readonly solids: SolidGrid
  /** furniture as obstacles, indexed by prop id */
  private readonly posts: Obstacle[]
  private readonly rnd: () => number
  private readonly fast: Fast[] = []
  private fastCount = 0
  private nearLinks: WalkLink[] = []
  private nearT = 0
  private spawnT = 0
  private filled = false
  private lastX = 0
  private lastZ = 0
  private frame = 0
  private groupSerial = 1
  private readonly benchTaken = new Set<number>()
  private readonly scenes: { x: number; z: number; t: number; heat: number }[] = []
  time = 0

  constructor(private readonly capacity: number, private readonly walkers: Walkers, private readonly hooks: PedHooks, private readonly colorist: Colorist, seed = 3) {
    this.rnd = mulberry32(seed)
    this.posts = PROPS.map((p) => ({ shape: 'cylinder', x: p.x, y: 0.8, z: p.z, yaw: 0, hx: PROP_R[p.kind] ?? 0.3, hy: 0.8, hz: 0.3, material: 'metal' }))
    this.solids = new SolidGrid([...OBSTACLES, ...this.posts])
  }
  knockedOver(prop: number) { const o = this.posts[prop]; if (o) this.solids.gone.add(o) }
  clear() { this.solids.gone.clear(); this.peds.length = 0; this.walkers.count = 0; this.filled = false; this.benchTaken.clear(); this.scenes.length = 0 }

  /* ───────── frame ───────── */
  update(dt: number, time: number, target: number, view: PedView, w: PedWorld) {
    if (dt <= 0) return
    this.time = time; this.frame++
    this.population(dt, Math.min(target, this.capacity), view, w)
    this.predictCars(w)
    for (const s of this.scenes) s.t += dt
    while (this.scenes.length && this.scenes[0].t > 45) this.scenes.shift()
    for (const p of this.peds) this.step(p, dt, w)
    const out = this.walkers
    out.count = this.peds.length
    for (let i = 0; i < this.peds.length; i++) {
      const p = this.peds[i], s = Math.sin(p.yaw), c = Math.cos(p.yaw), flying = p.mode === 'air' || p.mode === 'dive'
      out.x[i] = p.x; out.z[i] = p.z; out.vx[i] = flying ? p.vx : s * p.speed; out.vz[i] = flying ? p.vz : c * p.speed
      out.onRoad[i] = roadSDF(p.x, p.z) < 0.35 ? 1 : 0
    }
  }

  /* ───────── population ───────── */
  private population(dt: number, target: number, view: PedView, w: PedWorld) {
    // the camera cut or the car was put back on the road: start over around the new place instead of trickling in
    if (Math.hypot(view.x - this.lastX, view.z - this.lastZ) > 70 && this.filled) {
      for (let i = this.peds.length - 1; i >= 0; i--) if (Math.hypot(this.peds[i].x - view.x, this.peds[i].z - view.z) > NEAR_KEEP) this.remove(i)
      this.filled = false
    }
    this.lastX = view.x; this.lastZ = view.z
    if ((this.nearT -= dt) <= 0 || !this.filled) {
      this.nearT = 1
      this.nearLinks = WALK_LINKS.filter((l) => l.kind !== 'cross' && !(w.mode === 'race' && l.onTrack && !(l.kind === 'side' && l.wall !== 0)) && Math.hypot(l.path.x[l.path.n >> 1] - view.x, l.path.z[l.path.n >> 1] - view.z) < NEAR_SPAWN + l.len / 2)
    }
    if (!this.filled) { this.filled = true; for (let k = 0; k < target * 5 && this.peds.length < target; k++) this.spawn(view, w, true) }
    if ((this.spawnT -= dt) > 0) return
    this.spawnT = 0.1
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i], d = Math.hypot(p.x - view.x, p.z - view.z)
      if (d < (this.peds.length > target ? 60 : NEAR_KEEP) || view.visible(p.x, p.z)) continue
      this.remove(i)
      break
    }
    if (this.peds.length < target) for (let k = 0; k < 3; k++) if (this.spawn(view, w, false)) break
  }

  private remove(i: number) {
    const p = this.peds[i]
    if (p.seat >= 0) this.benchTaken.delete(p.seat)
    this.peds.splice(i, 1)
    for (let k = i; k < this.peds.length; k++) this.peds[k].i = k
  }

  private spawn(view: PedView, w: PedWorld, evenIfSeen: boolean): boolean {
    if (!this.nearLinks.length) return false
    // length-weighted, so people spread evenly
    let l = this.nearLinks[(this.rnd() * this.nearLinks.length) | 0]
    for (let k = 0; k < 2; k++) { const m = this.nearLinks[(this.rnd() * this.nearLinks.length) | 0]; if (m.len > l.len && this.rnd() < 0.6) l = m }
    const s = this.rnd() * l.len
    l.path.at(s, smp)
    const x = smp.x, z = smp.z, d = Math.hypot(x - view.x, z - view.z)
    if (d > NEAR_SPAWN || (d < 9 && evenIfSeen) || (!evenIfSeen && view.visible(x, z))) return false
    const watcher = w.mode === 'race' && l.onTrack
    if (watcher && STANDS.some((q) => Math.hypot(q.x - x, q.z - z) < q.length / 2 + 9)) return false // would block the view from the seats
    if (watcher) {
      // spectators on the pavement keep their backs to the wall; they can still jump out of the way
      const p = this.make(x - smp.tz * l.wall * 0.75, z + smp.tx * l.wall * 0.75, l, s, 1)
      if (!p) return false
      const q = CIRCUIT[projectToCircuit(p.x, p.z).index]
      p.yaw = Math.atan2(q.x - p.x, q.z - p.z); p.mode = 'watch'; p.until = 1e9; p.lat = l.wall * 0.75
      return true
    }
    const r = this.rnd()
    if (r < 0.1 && l.wall) { // a few friends talking, out of the way
      const n = this.rnd() < 0.35 ? 3 : 2, g = this.groupSerial++, a0 = this.rnd() * 6.28, cx = x - smp.tz * l.wall * 0.55, cz = z + smp.tx * l.wall * 0.55, until = 15 + this.rnd() * 60
      let made = 0
      for (let k = 0; k < n && this.peds.length < this.capacity; k++) {
        const a = a0 + (k / n) * Math.PI * 2, p = this.make(cx + Math.sin(a) * 0.52, cz + Math.cos(a) * 0.52, l, s, this.rnd() < 0.5 ? 1 : -1)
        if (!p) continue
        p.yaw = a + Math.PI; p.mode = 'talk'; p.until = until; p.group = g; made++
      }
      return made > 0
    }
    if (r < 0.2) { // a free bench nearby
      for (let k = 0; k < PROPS.length; k += 1) {
        const b = PROPS[(k + ((this.rnd() * 400) | 0)) % PROPS.length]
        if (b.kind !== 'bench' || this.benchTaken.has(b.id) || Math.hypot(b.x - x, b.z - z) > 26 || w.props[b.id]?.moved || w.env.rain > 0.1) continue
        if (!evenIfSeen && view.visible(b.x, b.z)) return false
        const side = (this.rnd() < 0.5 ? -1 : 1) * 0.36
        const p = this.make(b.x + Math.cos(b.yaw) * side, b.z - Math.sin(b.yaw) * side, l, s, 1, true)
        if (!p) return false
        p.yaw = b.yaw; p.mode = 'sit'; p.sit = 1; p.seat = b.id; p.until = 25 + this.rnd() * 90; this.benchTaken.add(b.id)
        return true
      }
    }
    const lat = (this.rnd() * 2 - 1) * l.half
    const p = this.make(x - smp.tz * lat, z + smp.tx * lat, l, s, this.rnd() < 0.5 ? 1 : -1)
    if (!p) return false
    p.lat = lat; p.yaw = Math.atan2(smp.tx * p.dir, smp.tz * p.dir); p.speed = p.pace
    if (r > 0.93 && l.wall) { p.mode = 'shop'; p.until = 6 + this.rnd() * 14 }
    return true
  }

  private make(x: number, z: number, link: WalkLink, s: number, dir: 1 | -1, onSeat = false): Ped | null {
    if (this.peds.length >= this.capacity || (!onSeat && !this.solids.free(x, z, 0.3))) return null
    for (const q of this.peds) if ((q.x - x) ** 2 + (q.z - z) ** 2 < 0.2) return null
    const r = this.rnd
    const p: Ped = {
      i: this.peds.length, variant: (r() * 6) | 0, seed: r(), scale: 0.93 + r() * 0.11, colors: this.colorist(r),
      x, y: surfaceHeight(x, z), z, yaw: 0, speed: 0, turn: 0, vx: 0, vy: 0, vz: 0, mode: 'walk', t: 0, until: 0,
      link, dir, s, lat: 0, pace: 1.08 + r() * 0.55, fx: 0, fy: 0, fz: 0, focus: 0, gesture: 'none', umbrella: false, hasUmbrella: r() < 0.45, onPhone: r() < 0.16,
      alarm: 0, escX: 0, escZ: 0, closest: 9, scareSpeed: 0, screamCd: 0, avoidX: 0, avoidZ: 0, phase: r(), tilt: 0, tiltX: 1, tiltZ: 0, lift: 0, air: 0, hunch: 0, sit: 0,
      seat: -1, group: 0, plan: -1, waitYaw: 0, s2: projectToCircuit(x, z).s, joints: new Float32Array(JOINTS),
    }
    this.peds.push(p)
    return p
  }

  /* ───────── cars, seen by people ───────── */
  private predictCars(w: PedWorld) {
    let n = 0
    for (const v of w.vehicles.values()) {
      const sp = Math.hypot(v.velocity.x, v.velocity.z)
      if (sp < 3) continue
      const f = this.fast[n] ?? (this.fast[n] = { v, x: new Float32Array(LOOKS), z: new Float32Array(LOOKS), fx: 0, fz: 0, sp: 0, halfW: 1, front: 2, rear: 2, civil: false })
      const d = v.spec.dims
      f.v = v; f.sp = sp; f.fx = v.velocity.x / sp; f.fz = v.velocity.z / sp; f.halfW = d.width / 2; f.front = d.wheelbase / 2 + d.frontOverhang; f.rear = d.length - f.front; f.civil = v.kind === 'traffic'
      let x = v.position.x, z = v.position.z, a = Math.atan2(f.fx, f.fz), s = sp
      const om = clamp(v.angularVelocity.y, -1.5, 1.5), brake = f.civil ? clamp(v.longG * 9.8, -8, 0) - 0.6 : clamp(v.longG * 9.8, -9, 0) * 0.6
      for (let k = 0; k < LOOKS; k++) { f.x[k] = x; f.z[k] = z; x += Math.sin(a) * s * LOOK; z += Math.cos(a) * s * LOOK; a += om * LOOK; s = Math.max(0, s + brake * LOOK) }
      n++
    }
    this.fastCount = n
  }

  /** Time until some car would hit this person if nothing changes; Infinity when safe. Leaves the escape side in p.esc*. */
  private threat(p: Ped): number {
    let best = Infinity
    for (let i = 0; i < this.fastCount; i++) {
      const f = this.fast[i], dx = p.x - f.x[0], dz = p.z - f.z[0], r2 = dx * dx + dz * dz
      if (r2 > (f.sp * 2.6 + 6) ** 2) continue
      const pad = f.halfW + (f.civil ? 0.35 : 0.85)
      // traffic keeping its lane brushes past benches all day: only count it when it is really on top of you
      if (r2 < 64) { const d = Math.sqrt(r2) - f.halfW + (f.civil ? 1.9 : 0); if (d < p.closest) { p.closest = d; p.scareSpeed = f.sp } }
      for (let k = 0; k + 1 < LOOKS; k++) {
        const ax = f.x[k], az = f.z[k], bx = f.x[k + 1] - ax, bz = f.z[k + 1] - az, l2 = bx * bx + bz * bz
        if (l2 < 0.01) break
        const t = ((p.x - ax) * bx + (p.z - az) * bz) / l2
        if (t < 0 || t > 1) continue
        const l = Math.sqrt(l2), lat = ((p.x - ax) * -bz + (p.z - az) * bx) / l
        if (Math.abs(lat) < pad) {
          const time = Math.max(0, (k + t) * LOOK - f.front / f.sp)
          if (time < best && !(f.civil && time > 1.1)) {
            best = time
            const side = Math.sign(lat) || 1
            p.escX = (-bz / l) * side; p.escZ = (bx / l) * side
            p.scareSpeed = f.sp; p.fx = f.x[0]; p.fy = 0.7; p.fz = f.z[0]
            this.need = pad + 0.35 - Math.abs(lat)
          }
        }
        break
      }
    }
    return best
  }
  private need = 0

  onCollision(e: CollisionEvent, vehicles: ReadonlyMap<string, VehicleState>) {
    if (e.other === 'ground' || e.closing < 5) return
    const v = vehicles.get(e.vehicleId)
    if (this.scenes.some((s) => s.t < 2 && Math.hypot(s.x - e.x, s.z - e.z) < 12)) return
    this.scenes.push({ x: e.x, z: e.z, t: 0, heat: v?.damage.onFire ? 1 : 0 })
    let shouted = false
    for (const p of this.peds) {
      const d = Math.hypot(p.x - e.x, p.z - e.z)
      if (d > 45 || !this.calm(p)) continue
      this.look(p, e.x, 0.8, e.z, 6)
      if (d < 26) { this.enter(p, 'gawk', 0.7 + this.rnd() * 1.2); p.gesture = 'gasp'; p.speed = 0; if (!shouted && d < 20) { shouted = true; this.scream(p) } }
    }
  }

  private calm(p: Ped) { return p.mode === 'walk' || p.mode === 'wait' || p.mode === 'idle' || p.mode === 'talk' || p.mode === 'shop' || p.mode === 'watch' || p.mode === 'film' || p.mode === 'gawk' || p.mode === 'shelter' }
  private look(p: Ped, x: number, y: number, z: number, secs: number) { p.fx = x; p.fy = y; p.fz = z; p.focus = Math.max(p.focus, secs) }
  private enter(p: Ped, mode: PedMode, until: number) { p.mode = mode; p.t = 0; p.until = until; if (p.seat >= 0 && mode !== 'sit') { this.benchTaken.delete(p.seat); p.seat = -1 } }
  private scream(p: Ped) { if (p.screamCd > 0) return; p.screamCd = 4; this.hooks.emit('npc:scream', { x: p.x, y: p.y, z: p.z }) }

  /* ───────── one person ───────── */
  private step(p: Ped, dt: number, w: PedWorld) {
    p.t += dt; p.focus = Math.max(0, p.focus - dt); p.screamCd -= dt
    const rain = w.env.rain
    p.umbrella = p.hasUmbrella && rain > 0.08 && p.mode !== 'air' && p.mode !== 'lie' && p.mode !== 'dive' && p.mode !== 'rise'
    p.hunch = damp(p.hunch, rain > 0.08 && !p.hasUmbrella ? 1 : 0, 2, dt)
    const down = p.mode === 'air' || p.mode === 'lie' || p.mode === 'rise' || p.mode === 'dive'
    if (down) this.tumble(p, dt)
    else {
      this.alertness(p, dt)
      this.decide(p, dt, w)
    }
    if (p.mode !== 'air' && p.mode !== 'dive' && p.mode !== 'lie') this.contact(p, w)
    p.sit = damp(p.sit, p.mode === 'sit' ? 1 : 0, 4, dt)
    p.phase += ((Math.abs(p.speed) / p.scale) * dt) / cycleLength(p.speed / p.scale) + (Math.abs(p.speed) < 0.3 ? Math.abs(p.turn) * dt * 0.16 : 0)
  }

  /** Danger first: notice, judge the time left, choose between stepping back, running and diving. */
  private alertness(p: Ped, dt: number) {
    const tt = this.threat(p)
    if (tt < Infinity) {
      p.alarm += dt
      const reaction = 0.12 + 0.28 * p.seed
      this.look(p, p.fx, p.fy, p.fz, 1.5)
      if (p.alarm < reaction) return
      const speed = this.need / Math.max(tt - 0.1, 0.05)
      const fleeing = p.mode === 'run'
      if (tt < 0.55 && speed > 2.6 && !(fleeing && speed < 5)) this.dive(p)
      else if (speed > 1.1 || tt < 1.2 || fleeing) { if (!fleeing) { this.enter(p, 'run', 0.9); this.scream(p) } p.until = p.t + 0.5 }
      else if (p.mode !== 'back') this.enter(p, 'back', 0.9)
      else p.until = p.t + 0.4
      return
    }
    p.alarm = Math.max(0, p.alarm - dt * 2)
    // the car is past: was that close?
    if (p.closest < 9 && this.gone(p)) {
      if (p.closest < 2.6 && p.scareSpeed > 7) {
        this.hooks.emit('npc:nearmiss', { x: p.x, y: p.y, z: p.z, speed: p.scareSpeed })
        if (p.mode === 'run' || p.mode === 'back' || this.calm(p)) { if (p.scareSpeed > 10 || p.mode === 'run') { this.enter(p, 'shout', 2 + this.rnd() * 2.2); p.gesture = p.seed < 0.35 ? 'fist' : p.seed < 0.7 ? 'hands' : 'shake' } }
      }
      p.closest = 9
    }
  }
  private gone(p: Ped) {
    for (let i = 0; i < this.fastCount; i++) { const f = this.fast[i], dx = p.x - f.x[0], dz = p.z - f.z[0]; if (dx * f.fx + dz * f.fz > -2 && dx * dx + dz * dz < 900) return false }
    return true
  }
  private dive(p: Ped) {
    this.scream(p)
    this.enter(p, 'dive', 0.42)
    const v = 4.6
    p.vx = p.escX * v; p.vz = p.escZ * v; p.vy = 2.1; p.speed = 0; p.air = 0.3; p.gesture = 'dive'; p.lift = 0.85
    this.tiltTowards(p, p.escX, p.escZ)
  }
  /** Tilt axis so that the body falls along the world direction (dx, dz). */
  private tiltTowards(p: Ped, dx: number, dz: number) { const s = Math.sin(p.yaw), c = Math.cos(p.yaw), lx = dx * c - dz * s, lz = dx * s + dz * c, l = Math.hypot(lx, lz) || 1; p.tiltX = lz / l; p.tiltZ = -lx / l }

  /** Hit by a car after all: thrown clear, tumble, lie winded, get up. */
  private contact(p: Ped, w: PedWorld) {
    for (const v of w.vehicles.values()) {
      const dx = p.x - v.position.x, dz = p.z - v.position.z
      if (dx * dx + dz * dz > 64) continue
      const q = v.quaternion, fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y), d = v.spec.dims
      const front = d.wheelbase / 2 + d.frontOverhang, mid = front - d.length / 2, hl = d.length / 2 + RADIUS, hw = d.width / 2 + RADIUS
      const along = dx * fx + dz * fz - mid, side = dx * fz - dz * fx
      if (Math.abs(along) > hl || Math.abs(side) > hw) continue
      const px = hl - Math.abs(along), ps = hw - Math.abs(side), ends = px < ps
      const nx = ends ? fx * Math.sign(along) : fz * Math.sign(side), nz = ends ? fz * Math.sign(along) : -fx * Math.sign(side)
      const push = Math.min(px, ps)
      p.x += nx * push; p.z += nz * push
      const into = v.velocity.x * nx + v.velocity.z * nz, sp = Math.hypot(v.velocity.x, v.velocity.z)
      if (into > 1.8 || (sp > 6 && !ends)) {
        const carry = Math.min(9, sp * 0.55)
        p.vx = (v.velocity.x / Math.max(sp, 0.1)) * carry * 0.8 + nx * 2.2; p.vz = (v.velocity.z / Math.max(sp, 0.1)) * carry * 0.8 + nz * 2.2; p.vy = 1.4 + Math.min(2, sp * 0.1)
        this.enter(p, 'air', 5); p.lift = 0.9; p.air = 1; p.gesture = 'limp'; p.speed = 0
        this.tiltTowards(p, p.vx, p.vz); this.scream(p)
        this.hooks.emit('npc:nearmiss', { x: p.x, y: p.y, z: p.z, speed: sp })
      } else if (this.calm(p) && p.mode !== 'gawk') { this.look(p, v.position.x, 1, v.position.z, 3); this.enter(p, 'back', 0.8); p.escX = nx; p.escZ = nz }
      return
    }
  }

  private tumble(p: Ped, dt: number) {
    if (p.mode === 'air' || p.mode === 'dive') {
      p.vy -= 9.81 * dt; p.x += p.vx * dt; p.z += p.vz * dt; p.lift += p.vy * dt
      const flat = 0.17
      p.tilt = Math.min(1.52, p.tilt + dt * (p.mode === 'dive' ? 4.2 : 5))
      if (p.lift < flat) { // sliding to a stop on the ground
        p.lift = flat; p.vy = Math.abs(p.vy) > 1.6 ? -p.vy * 0.22 : 0
        const v = Math.hypot(p.vx, p.vz), k = Math.max(0, 1 - (7.5 * dt) / Math.max(v, 0.01)); p.vx *= k; p.vz *= k
        if (v < 0.25) { this.enter(p, 'lie', p.gesture === 'dive' ? 0.5 + this.rnd() * 0.5 : 1.4 + this.rnd() * 1.3); p.vx = p.vz = p.vy = 0 }
      }
      if (this.solidsPush(p, 0.3)) { p.vx *= 0.4; p.vz *= 0.4 }
      p.air = p.lift > 0.25 ? Math.min(1, p.air + dt * 4) : Math.max(0, p.air - dt * 3)
    } else if (p.mode === 'lie') {
      p.air = Math.max(0, p.air - dt * 3); p.tilt = 1.52; p.lift = 0.17; p.gesture = 'lap'
      if (p.t > p.until && this.threat(p) === Infinity) this.enter(p, 'rise', 1.5)
    } else {
      // up through a crouch: hands push, knees come under, then straighten
      const u = clamp(p.t / p.until, 0, 1)
      p.gesture = u < 0.55 ? 'push' : 'limp'
      p.tilt = 1.52 * (1 - smoothstep(0.05, 0.75, u)); p.lift = 0.17 + 0.95 * smoothstep(0.15, 1, u); p.air = 0
      if (u >= 1) { p.tilt = 0; p.lift = 0; this.enter(p, 'shout', 2.5 + this.rnd() * 2); p.gesture = p.seed < 0.5 ? 'hands' : 'fist'; this.reattach(p) }
    }
    p.y = damp(p.y, surfaceHeight(p.x, p.z), 14, dt); p.turn = 0
  }

  private solidsPush(p: Ped, r: number) { p2.x = p.x; p2.z = p.z; const hit = this.solids.resolve(p2, r); p.x = p2.x; p.z = p2.z; return hit }

  /** Back to the nearest pavement after an adventure. */
  private reattach(p: Ped) {
    let best: WalkLink | null = null, bd = 40, bs = 0
    for (const l of WALK_LINKS) {
      if (l.kind === 'cross') continue
      const m = l.path.n >> 1
      if (Math.hypot(l.path.x[m] - p.x, l.path.z[m] - p.z) > l.len / 2 + 40) continue
      const s = clamp(l.path.project(p.x, p.z), 0, l.len); l.path.at(s, smp)
      const d = Math.hypot(smp.x - p.x, smp.z - p.z)
      if (d < bd) { bd = d; best = l; bs = s }
    }
    if (best) { p.link = best; p.s = bs; p.dir = this.rnd() < 0.5 ? 1 : -1; p.lat = (this.rnd() * 2 - 1) * best.half }
  }

  /* ───────── everyday life and aftermath ───────── */
  private decide(p: Ped, dt: number, w: PedWorld) {
    let face = NaN, want = 0, run = false
    p.gesture = p.mode === 'shout' || (p.mode === 'gawk' && p.gesture === 'gasp') ? p.gesture : 'none'
    const me = w.vehicles.get(w.playerId)
    // heads follow an interesting car, and any horn
    if (p.focus <= 0 && me) {
      const d = Math.hypot(me.position.x - p.x, me.position.z - p.z), interest = me.controls.horn ? 32 : 11 + 12 * p.seed + Math.min(12, Math.abs(me.speed) * 0.4)
      if (d < interest) this.look(p, me.position.x, 0.8, me.position.z, 0.3)
    }
    switch (p.mode) {
      case 'walk': case 'wait': {
        const g = this.follow(p, dt, w)
        want = g.speed; face = g.yaw
        if (p.mode === 'wait') p.gesture = p.onPhone ? 'phoneRead' : p.seed < 0.3 ? 'pockets' : p.seed < 0.45 ? 'folded' : 'none'
        else if (p.onPhone && w.env.rain < 0.2) p.gesture = p.seed < 0.5 ? 'phoneCall' : 'phoneRead'
        if (w.env.rain > 0.12 && !p.hasUmbrella) { want *= 1.32; if (p.link?.wall && p.link.kind === 'side' && p.seed > 0.55 && w.env.rain > 0.3 && this.rnd() < dt * 0.15) this.enter(p, 'shelter', 1e9) }
        if (p.mode === 'walk' && this.rnd() < dt * 0.012 && p.link?.wall && w.env.rain < 0.1) { const r = this.rnd(); this.enter(p, r < 0.55 ? 'shop' : 'idle', 4 + this.rnd() * 9) }
        if (p.mode === 'walk' && me && Math.abs(me.speed) < 9 && p.seed > 0.7 && this.rnd() < dt * 0.35 && Math.hypot(me.position.x - p.x, me.position.z - p.z) < 14 && me.spec.engine.cylinders > 5) this.enter(p, 'film', 4 + this.rnd() * 6)
        break
      }
      case 'idle': p.gesture = p.onPhone ? 'phoneRead' : p.seed < 0.5 ? 'pockets' : 'folded'; if (p.t > p.until) this.enter(p, 'walk', 0); break
      case 'talk': {
        let cx = 0, cz = 0, n = 0, k = 0
        for (const q of this.peds) if (q.group === p.group && q !== p && q.mode === 'talk') { cx += q.x; cz += q.z; n++; if (q.i < p.i) k++ }
        if (!n || p.t > p.until) { p.group = 0; this.enter(p, 'walk', 0); break }
        const size = n + 1, speaker = Math.floor(this.time / 3.7 + p.group * 1.7) % size
        face = Math.atan2(cx / n - p.x, cz / n - p.z); p.gesture = speaker === k ? 'talkA' : p.seed < 0.35 ? 'folded' : p.seed < 0.6 ? 'pockets' : 'talkB'
        break
      }
      case 'shop': { // window shopping: walk up to the glass, look in
        const l = p.link
        if (!l || p.t > p.until) { this.enter(p, 'walk', 0); break }
        l.path.at(p.s, smp)
        const tx = smp.x - smp.tz * l.wall * 1.0, tz = smp.z + smp.tx * l.wall * 1.0, d = Math.hypot(tx - p.x, tz - p.z)
        if (d > 0.3 && p.t < 4) { face = Math.atan2(tx - p.x, tz - p.z); want = Math.min(1, d) } else { face = Math.atan2(-smp.tz * l.wall, smp.tx * l.wall); p.gesture = p.seed < 0.5 ? 'pockets' : 'none' }
        break
      }
      case 'sit': p.gesture = p.onPhone ? 'phoneRead' : 'lap'; if (p.t > p.until || w.env.rain > 0.15) { this.enter(p, 'walk', 0); this.reattach(p) } break
      case 'watch': { // trackside spectator
        let near = 0
        for (let i = 0; i < this.fastCount; i++) { const f = this.fast[i], d = Math.hypot(f.x[0] - p.x, f.z[0] - p.z); if (d < 55) { near = Math.max(near, 1 - d / 55); if (d < 45 + 20 * p.seed) this.look(p, f.x[0], 0.8, f.z[0], 0.25) } }
        p.gesture = near > 0.25 + p.seed * 0.3 ? (p.seed < 0.3 ? 'clap' : p.seed < 0.6 ? 'cheer' : p.seed < 0.8 ? 'film' : 'wave') : p.seed < 0.3 ? 'folded' : p.seed < 0.5 ? 'pockets' : 'none'
        const q = CIRCUIT[projectToCircuit(p.x, p.z, p.s2).index]; p.s2 = q.s; face = Math.atan2(q.x - p.x, q.z - p.z)
        break
      }
      case 'back': face = Math.atan2(-p.escX, -p.escZ); want = -1.7; p.gesture = 'brace'; if (p.t > p.until) this.enter(p, 'gawk', 1.2); break
      case 'run': {
        let ex = p.escX, ez = p.escZ
        // a wall in the way: slide along it
        if (!this.solids.free(p.x + ex * 1.1, p.z + ez * 1.1, 0.3)) { const a = this.solids.free(p.x - ez * 1.2, p.z + ex * 1.2, 0.3) ? 1 : -1; const tx = -ez * a, tz = ex * a; ex = ex * 0.25 + tx; ez = ez * 0.25 + tz }
        face = Math.atan2(ex, ez); want = 5.4; run = true
        if (p.t > p.until) {
          // having to run for it counts as a close shave, however well it went
          if (p.scareSpeed > 7) { this.hooks.emit('npc:nearmiss', { x: p.x, y: p.y, z: p.z, speed: p.scareSpeed }); p.closest = 9 }
          this.enter(p, p.scareSpeed > 7 ? 'shout' : 'gawk', 2 + this.rnd() * 2); p.gesture = p.seed < 0.5 ? 'fist' : 'hands'; this.reattach(p)
        }
        break
      }
      case 'shout': { face = Math.atan2(p.fx - p.x, p.fz - p.z); const v = this.nearestFast(p); if (v) { p.fx = v.x[0]; p.fz = v.z[0] } p.focus = 0.3; if (p.t > p.until) { this.enter(p, 'walk', 0); if (roadSDF(p.x, p.z) < 0.5) this.reattach(p) } break }
      case 'gawk': face = Math.atan2(p.fx - p.x, p.fz - p.z); p.focus = 0.3; if (p.t > p.until) { const s = this.scene(p); this.enter(p, s && p.seed > 0.35 ? 'film' : 'walk', 8 + this.rnd() * 14) } break
      case 'film': {
        const s = this.scene(p)
        if (s) { this.look(p, s.x, 0.6, s.z, 0.3); const d = Math.hypot(s.x - p.x, s.z - p.z); if (d > 9 + 6 * p.seed && d < 40 && roadSDF(p.x + (s.x - p.x) / d, p.z + (s.z - p.z) / d) > 0.8) want = 1.3 } else if (me) this.look(p, me.position.x, 0.8, me.position.z, 0.3)
        face = Math.atan2(p.fx - p.x, p.fz - p.z); p.gesture = want ? 'none' : 'film'
        if (p.t > p.until) this.enter(p, 'walk', 0)
        break
      }
      case 'flee': { const dx = p.x - p.fx, dz = p.z - p.fz, d = Math.hypot(dx, dz); face = Math.atan2(dx, dz); want = 4.4; run = true; if (d > 30 || p.t > 9) { this.enter(p, 'gawk', 1); this.reattach(p) } break }
      case 'shelter': {
        const l = p.link
        if (!l || w.env.rain < 0.08) { this.enter(p, 'walk', 0); break }
        l.path.at(p.s, smp)
        const tx = smp.x - smp.tz * l.wall * 1.15, tz = smp.z + smp.tx * l.wall * 1.15, d = Math.hypot(tx - p.x, tz - p.z)
        if (d > 0.35 && p.t < 6) { face = Math.atan2(tx - p.x, tz - p.z); want = 1.9 } else { face = Math.atan2(smp.tz * l.wall, -smp.tx * l.wall); p.gesture = 'folded' }
        break
      }
      default: break
    }
    // a burning car clears the pavement
    if (this.calm(p) && ((this.frame + p.i) & 15) === 0) for (const v of w.vehicles.values()) if (v.damage.onFire && Math.hypot(v.position.x - p.x, v.position.z - p.z) < 16) { this.enter(p, 'flee', 9); p.fx = v.position.x; p.fz = v.position.z; this.scream(p) }

    this.move(p, dt, face, want, run)
  }
  private scene(p: Ped) { let b = null, bd = 42; for (const s of this.scenes) { const d = Math.hypot(s.x - p.x, s.z - p.z); if (d < bd) { bd = d; b = s } } return b }
  private nearestFast(p: Ped) { let b: Fast | null = null, bd = 60; for (let i = 0; i < this.fastCount; i++) { const f = this.fast[i], d = Math.hypot(f.x[0] - p.x, f.z[0] - p.z); if (d < bd && f.sp > 7) { bd = d; b = f } } return b }

  private readonly go = { speed: 0, yaw: NaN }
  /** Walk the graph: heading and speed for the next moment. */
  private follow(p: Ped, dt: number, w: PedWorld) {
    const g = this.go, l = p.link
    g.speed = 0; g.yaw = NaN
    if (!l) { this.reattach(p); return g }
    p.s = clamp(l.path.project(p.x, p.z, p.s - 2, p.s + 3), 0, l.len)
    const rest = p.dir > 0 ? l.len - p.s : p.s
    if (rest < 0.7) {
      const next = this.nextLink(p, l, w)
      if (next === 'wait') { p.mode = 'wait'; g.yaw = p.waitYaw; return g }
      p.mode = 'walk'
      if (next) { const node = p.dir > 0 ? l.b : l.a; p.link = next; p.dir = next.a === node ? 1 : -1; p.s = p.dir > 0 ? 0 : next.len; p.lat = clamp(p.lat * -1 * (next.kind === 'corner' || l.kind === 'corner' ? -1 : 1), -next.half, next.half) }
      else { p.dir = -p.dir as 1 | -1; p.lat = -p.lat }
      return this.follow2(p, g)
    }
    p.mode = 'walk'
    return this.follow2(p, g)
  }
  private follow2(p: Ped, g: { speed: number; yaw: number }) {
    const l = p.link!, ahead = clamp(p.s + p.dir * 1.7, 0, l.len)
    l.path.at(ahead, smp)
    // lateral offset fades towards the ends, where paths meet
    const lat = p.lat * p.dir * smoothstep(0, 3, Math.min(ahead, l.len - ahead) + 1)
    const tx = smp.x - smp.tz * lat, tz = smp.z + smp.tx * lat
    g.yaw = Math.atan2(tx - p.x, tz - p.z)
    g.speed = p.pace
    if (l.kind === 'cross') { g.speed = Math.max(1.75, p.pace * 1.2); if (this.hurry(l, p.dir > 0 ? l.len - p.s : p.s)) g.speed = 2.9 }
    return g
  }
  /** The light will change before the far kerb at this pace. */
  private hurry(l: WalkLink, rest: number) { const c = signalColor(l.node, l.axis, this.time + (rest - 3) / 1.75); return c === 'green' || c === 'amber' }

  private nextLink(p: Ped, l: WalkLink, w: PedWorld): WalkLink | 'wait' | null {
    const node = WALK_NODES[p.dir > 0 ? l.b : l.a]
    if (p.plan < 0) {
      let total = 0
      const weigh = (id: number) => { const m = WALK_LINKS[id]; return m === l || (w.mode === 'race' && m.onTrack) ? 0 : m.kind === 'cross' ? (l.kind === 'cross' ? 0 : 0.55) : 1 }
      for (const id of node.links) total += weigh(id)
      if (total <= 0) return null
      let r = this.rnd() * total
      for (const id of node.links) if ((r -= weigh(id)) <= 0 && weigh(id) > 0) { p.plan = id; break }
      if (p.plan < 0) return null
    }
    const m = WALK_LINKS[p.plan]
    if (m.kind === 'cross') {
      const far = WALK_NODES[m.a === node.id ? m.b : m.a]
      p.waitYaw = Math.atan2(far.x - p.x, far.z - p.z)
      // the road part is about 6 m shorter than the link; only start when it can be finished on red
      const time = (m.len - 5) / 1.65
      const color = signalColor(m.node, m.axis, this.time, w.mode === 'race')
      const ok = color === 'flash' ? this.roadClear(m) : canWalkAcross(m.node, m.axis, this.time) && signalColor(m.node, m.axis, this.time + time) === 'red' && this.roadClear(m)
      if (!ok) { if (p.mode === 'wait' && p.t > 45) p.plan = -1; return 'wait' }
    }
    p.plan = -1
    return m
  }
  /** Nobody is about to drive over this crossing. */
  private roadClear(m: WalkLink): boolean {
    const i = m.path.n >> 1, x = m.path.x[i], z = m.path.z[i]
    for (let k = 0; k < this.fastCount; k++) {
      const f = this.fast[k]
      for (let j = 0; j < LOOKS; j += 2) if (Math.hypot(f.x[j] - x, f.z[j] - z) < 7.5) return false
    }
    return true
  }

  private move(p: Ped, dt: number, face: number, want: number, run: boolean) {
    const moving = Math.abs(want) > 0.05
    if (moving && want > 0) {
      if (((this.frame + p.i) & 1) === 0) this.avoid(p, face, want)
      const s = Math.sin(face) + p.avoidX, c = Math.cos(face) + p.avoidZ
      face = Math.atan2(s, c)
    }
    let err = Number.isNaN(face) ? 0 : wrapAngle(face - p.yaw)
    const rate = run ? 9 : moving ? 3.4 : 2.6
    const turn = clamp(err * (run ? 12 : 5), -rate, rate)
    p.turn = damp(p.turn, turn, 14, dt)
    p.yaw = wrapAngle(p.yaw + p.turn * dt)
    err = Math.abs(err)
    if (want > 0) want *= run ? 1 : clamp(1.25 - err * 0.9, 0.12, 1)
    const acc = run ? 11 : 2.6
    p.speed += clamp(want - p.speed, -acc * 1.4 * dt, acc * dt)
    if (!moving && Math.abs(p.speed) < 0.04) p.speed = 0
    p.x += Math.sin(p.yaw) * p.speed * dt; p.z += Math.cos(p.yaw) * p.speed * dt
    if (p.mode !== 'sit') this.solidsPush(p, RADIUS)
    p.y = damp(p.y, surfaceHeight(p.x, p.z), 16, dt)
  }

  /** Sidestep people and posts that would be in the way within a second or two. */
  private avoid(p: Ped, face: number, want: number) {
    const hx = Math.sin(face), hz = Math.cos(face)
    let ax = 0, az = 0
    for (const q of this.peds) {
      if (q === p) continue
      const dx = q.x - p.x, dz = q.z - p.z, r2 = dx * dx + dz * dz
      if (r2 > 14) continue
      const ahead = dx * hx + dz * hz
      if (ahead < -0.2) continue
      const rvx = hx * want - Math.sin(q.yaw) * q.speed, rvz = hz * want - Math.cos(q.yaw) * q.speed, rv2 = rvx * rvx + rvz * rvz
      const t = rv2 > 0.02 ? clamp((dx * rvx + dz * rvz) / rv2, 0, 2.2) : 0
      const cx = dx - rvx * t, cz = dz - rvz * t, d = Math.hypot(cx, cz)
      if (d > 0.72) continue
      const side = -dx * hz + dz * hx // where they are: positive = right
      const k = (0.9 * (1 - d / 0.72) * (1.1 - t / 2.4)) * (Math.abs(side) < 0.08 ? -1 : -Math.sign(side))
      ax += -hz * k; az += hx * k
    }
    for (const reach of [0.75, 1.6]) {
      const x = p.x + hx * reach, z = p.z + hz * reach
      p2.x = x; p2.z = z
      if (!this.solids.resolve(p2, 0.42)) continue
      const px = p2.x - x, pz = p2.z - z, side = -px * hz + pz * hx
      const k = Math.abs(side) > 0.03 ? Math.sign(side) : p.lat >= 0 ? -1 : 1
      ax += -hz * k * (reach < 1 ? 1.5 : 0.6); az += hx * k * (reach < 1 ? 1.5 : 0.6)
      break
    }
    const l = p.link
    if (l && l.wall && p.mode === 'walk') { // stay off the carriageway, whatever pushes
      const d = roadSDF(p.x + hx * 0.6, p.z + hz * 0.6)
      if (d < 1.1) { l.path.at(p.s, smp); const k = (1.1 - d) * 1.5 * l.wall; ax += -smp.tz * k; az += smp.tx * k }
    }
    p.avoidX = p.avoidX * 0.55 + clamp(ax, -1.6, 1.6) * 0.45; p.avoidZ = p.avoidZ * 0.55 + clamp(az, -1.6, 1.6) * 0.45
  }

  /* ───────── posing ───────── */
  private readonly input: PoseInput = { t: 0, seed: 0, dt: 0, gesture: 'none', umbrella: false, speed: 0, turn: 0, phase: 0, lookYaw: NaN, lookPitch: 0, hunch: 0, sit: 0, tiltX: 1, tiltZ: 0, tilt: 0, lift: 0, air: 0 }
  pose(p: Ped, dt: number): PoseInput {
    const o = this.input
    o.t = this.time; o.seed = p.seed; o.dt = dt; o.gesture = p.gesture; o.umbrella = p.umbrella; o.speed = p.speed; o.turn = p.turn; o.phase = p.phase; o.hunch = p.hunch; o.sit = p.sit
    o.tiltX = p.tiltX; o.tiltZ = p.tiltZ; o.tilt = p.tilt; o.lift = p.lift; o.air = p.air
    if (p.focus > 0 && p.tilt < 0.3) {
      const dx = p.fx - p.x, dz = p.fz - p.z
      o.lookYaw = wrapAngle(Math.atan2(dx, dz) - p.yaw); o.lookPitch = clamp((p.y + 1.5 - p.fy) / Math.max(1.5, Math.hypot(dx, dz)), -0.4, 0.6)
      if (Math.abs(o.lookYaw) > 2.3) o.lookYaw = NaN
    } else o.lookYaw = NaN
    gestureJoints(o, p.joints, 0)
    return o
  }
  flags(p: Ped) { return (p.umbrella ? PED_UMBRELLA : 0) | (p.gesture === 'film' || p.gesture === 'phoneCall' || p.gesture === 'phoneRead' ? PED_PHONE : 0) | (p.hunch > 0.3 ? PED_HOOD : 0) }
}
