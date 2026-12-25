/**
 * How fast each car can go at every point of a line: grip-limited corner speeds, then a backward pass for braking and a
 * forward pass for acceleration, with friction-ellipse sharing, downforce, drag, gradient and crests.
 */
import { clamp, smoothstep } from '@/core/rng'
import type { CarSpec } from '@/core/types'
import { aquaplane, waterDepth } from '@/physics/surfaces'
import type { RacingLine } from './line'
import { N } from './track'

const G = 9.81, RHO = 1.225
/** crank to contact patch */
const DRIVELINE = 0.92
/** electric front axle, motor to wheel */
const FRONT_REDUCTION = 4.2
const ROLLING = 0.013
/** Fraction of the theoretical peak a car can hold in steady state: load transfer, camber and balance eat the rest. */
const REAL_GRIP = 0.89

export interface CarPerf {
  spec: CarSpec
  /** drive force in N at each whole m/s, best gear, before traction limits */
  force: Float32Array
  vMax: number
  mu: number
}

export function carPerf(spec: CarSpec): CarPerf {
  const force = new Float32Array(130)
  const tq = spec.engine.torque, r = spec.wheels.radiusR
  const torqueAt = (rpm: number) => {
    if (rpm <= tq[0][0]) return tq[0][1]
    for (let i = 1; i < tq.length; i++) if (rpm <= tq[i][0]) { const [a, ta] = tq[i - 1], [b, tb] = tq[i]; return ta + ((tb - ta) * (rpm - a)) / (b - a) }
    return 0
  }
  for (let v = 0; v < force.length; v++) {
    let best = 0
    // the motors run out of revs towards 300 km/h
    const electric = 1 - smoothstep(60, 84, v)
    for (const ratio of spec.gearbox.ratios) {
      const rpm = Math.max((v / r) * ratio * spec.gearbox.final * 9.5493, 3500 * Math.max(0, 1 - v / 12))
      if (rpm < spec.engine.redline) best = Math.max(best, ((torqueAt(rpm) + electric * (spec.hybrid?.rearPeakNm ?? 0)) * ratio * spec.gearbox.final * DRIVELINE) / r)
    }
    if (spec.hybrid && best > 0) best += Math.min((spec.hybrid.frontPeakNm * FRONT_REDUCTION) / spec.wheels.radiusF, (spec.hybrid.peakKW * 1000) / Math.max(v, 3)) * electric
    force[v] = best
  }
  let vMax = 20
  while (vMax < force.length - 1 && force[vMax] > drag(spec, vMax) + ROLLING * spec.mass * G) vMax++
  return { spec, force, vMax, mu: Math.min(spec.tyre.muF, spec.tyre.muR) }
}

const drag = (spec: CarSpec, v: number) => 0.5 * RHO * spec.aero.cdA * v * v
export const driveForce = (p: CarPerf, v: number) => { const c = Math.min(Math.max(v, 0), p.force.length - 2), i = Math.floor(c); return p.force[i] + (p.force[i + 1] - p.force[i]) * (c - i) }
/** Aerodynamic drag plus rolling resistance as a deceleration. */
export const dragAccel = (p: CarPerf, v: number) => drag(p.spec, v) / p.spec.mass + ROLLING * G

/**
 * Cornering acceleration available at speed v (m/s²), given vertical curvature and a grip factor: whichever axle runs out
 * first decides, and a car whose downforce sits on its rear wing runs out of front.
 */
export function gripAccel(p: CarPerf, v: number, kv = 0, grip = 1): number {
  const { spec } = p, q = (0.5 * RHO * v * v) / spec.mass, base = G + v * v * kv, share = spec.frontWeight
  const axle = (mu: number, lift: number) => {
    const load = Math.max(1.5, base + lift)
    return mu * load * (1 - spec.tyre.loadSensitivity * (load / G - 1))
  }
  return REAL_GRIP * grip * Math.min(axle(spec.tyre.muF, (q * spec.aero.clAF) / share), axle(spec.tyre.muR, (q * spec.aero.clAR) / (1 - share)))
}

/**
 * Drive acceleration at speed v while cornering at `lat` out of a possible `limit` (m/s²). Three things can stop it:
 * the engine, the driven tyres, and the front tyres, which lose the weight that moves backwards and wash wide.
 */
export function driveAccel(p: CarPerf, v: number, limit: number, lat = 0): number {
  const { spec } = p
  const avail = Math.sqrt(Math.max(0, limit * limit - lat * lat))
  const front = ((limit - lat) / p.mu) * ((spec.frontWeight * spec.dims.wheelbase) / spec.cgHeight)
  const engine = Math.min(driveForce(p, v) / spec.mass, Math.max(0, front))
  if (spec.drive === 'awd') return Math.min(engine, avail * 0.95)
  // a = mu * (rear share + a h / (g L)), solved for a
  const share = 1 - spec.frontWeight, h = spec.cgHeight / spec.dims.wheelbase
  const traction = (avail * share) / Math.max(0.3, 1 - (avail / G) * h)
  return Math.min(engine, traction * 0.95)
}

/** What the tyres must supply sideways at point i: the turn itself plus holding the car up on a slope that falls away from it. */
export const sideLoad = (line: RacingLine, i: number, v: number) => Math.abs(v * v * line.k[i] + G * line.bank[i])

export interface SpeedProfile { v: Float32Array; lapTime: number; grip: number }

/** Share of its grip a tyre keeps when it floats completely. */
const FLOATING = 0.14

/** @param water depth of standing water on the line, m, when there is any */
export function speedProfile(line: RacingLine, p: CarPerf, grip = 1, water?: ArrayLike<number>): SpeedProfile {
  const hold = (i: number, u: number) => gripAccel(p, u, line.kv[i], grip) * (water ? 1 - (1 - FLOATING) * aquaplane(water[i], u) : 1)
  const v = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const k = Math.abs(line.k[i])
    let u = p.vMax
    // the limit appears on both sides (downforce, crests), so relax towards the fixed point
    const slope = G * line.bank[i] * Math.sign(line.k[i])
    if (k > 1e-5) for (let it = 0; it < 12; it++) u += 0.6 * (Math.min(p.vMax, Math.sqrt(Math.max(4, gripAccel(p, u, line.kv[i], grip) - slope) / k)) - u)
    if (water && water[i] > 0) {
      // grip drops off a cliff once a tyre starts to float, so search for the edge instead of iterating towards it
      let a = 8, b = u
      if (sideLoad(line, i, u) > hold(i, u)) { for (let it = 0; it < 12; it++) { const m = (a + b) / 2; if (sideLoad(line, i, m) > hold(i, m)) b = m; else a = m } u = a }
    }
    v[i] = u
  }
  const spare = (i: number, u: number) => {
    const a = hold(i, u), lat = sideLoad(line, i, u)
    return Math.sqrt(Math.max(0, a * a - lat * lat))
  }
  // two laps each way so the values wrap cleanly across the start line
  for (let q = 2 * N - 1; q >= 0; q--) {
    const i = q % N, j = (i + 1) % N, u = v[j]
    const brakeCap = ((p.spec.brakes.frontNm / p.spec.wheels.radiusF + p.spec.brakes.rearNm / p.spec.wheels.radiusR) * 2) / p.spec.mass
    const a = Math.min(spare(j, u) * 0.93, brakeCap) + dragAccel(p, u) + G * line.grade[i]
    v[i] = Math.min(v[i], Math.sqrt(u * u + 2 * Math.max(0.5, a) * line.ds[i]))
  }
  for (let q = 0; q < 2 * N; q++) {
    const i = q % N, j = (i + 1) % N, u = v[i]
    const a = driveAccel(p, u, hold(i, u), sideLoad(line, i, u)) - dragAccel(p, u) - G * line.grade[i]
    v[j] = Math.min(v[j], Math.sqrt(Math.max(4, u * u + 2 * a * line.ds[i])))
  }
  let t = 0
  for (let i = 0; i < N; i++) t += (2 * line.ds[i]) / (v[i] + v[(i + 1) % N])
  return { v, lapTime: t, grip }
}

/** Profiles over a range of grip, so rain, damage and driver pace only need an interpolation at run time. */
export interface ProfileSet { perf: CarPerf; levels: number[]; profiles: SpeedProfile[] }
const LEVELS = [0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95, 1.05]
const sets = new Map<string, ProfileSet>()
export function profileSet(line: RacingLine, spec: CarSpec): ProfileSet {
  let s = sets.get(spec.id)
  if (!s) { const perf = carPerf(spec); sets.set(spec.id, (s = { perf, levels: LEVELS, profiles: LEVELS.map((g) => speedProfile(line, perf, g)) })) }
  return s
}
/** Target speed at point i for a grip level. */
export function profileSpeed(set: ProfileSet, i: number, grip: number): number {
  const l = set.levels, g = Math.min(Math.max(grip, l[0]), l[l.length - 1])
  let k = 0
  while (k < l.length - 2 && l[k + 1] < g) k++
  const t = (g - l[k]) / (l[k + 1] - l[k])
  return set.profiles[k].v[i] + (set.profiles[k + 1].v[i] - set.profiles[k].v[i]) * t
}
export function lapTimeAt(set: ProfileSet, grip: number): number {
  const l = set.levels, g = Math.min(Math.max(grip, l[0]), l[l.length - 1])
  let k = 0
  while (k < l.length - 2 && l[k + 1] < g) k++
  return set.profiles[k].lapTime + ((set.profiles[k + 1].lapTime - set.profiles[k].lapTime) * (g - l[k])) / (l[k + 1] - l[k])
}

/** Dry-patch grip of a wet road. Standing water is handled separately, where it stands. */
export const dampGrip = (wetness: number) => 1 - 0.28 * clamp(wetness, 0, 1)

/**
 * What the drivers know about the puddles: speed profiles over the water as it lies on the racing line right now.
 * One car type is refreshed per call, and only when conditions have changed enough to matter.
 */
export class WaterWatch {
  private readonly depth = new Float32Array(N)
  private seen = -1
  private readonly built = new Map<string, { wetness: number; puddles: number; v: Float32Array }>()

  constructor(private readonly line: RacingLine) {}

  /** Speeds at full pace, or null on a road without puddles. */
  speeds(id: string): Float32Array | null { return this.built.get(id)?.v ?? null }

  refresh(sets: Iterable<ProfileSet>, wetness: number, puddles: number) {
    if (puddles < 0.05) { this.built.clear(); this.seen = -1; return }
    for (const { perf } of sets) {
      const b = this.built.get(perf.spec.id)
      if (b && Math.abs(b.puddles - puddles) < 0.08 && Math.abs(b.wetness - wetness) < 0.1) continue
      if (Math.abs(this.seen - puddles) > 0.02) { this.look(puddles); this.seen = puddles }
      this.built.set(perf.spec.id, { wetness, puddles, v: speedProfile(this.line, perf, dampGrip(wetness), this.depth).v })
      return
    }
  }

  /** The deeper of the two wheel tracks at every point, spread a little because nobody drives to the centimetre. */
  private look(puddles: number) {
    const { x, z, yaw } = this.line
    for (let i = 0; i < N; i++) {
      const lx = Math.cos(yaw[i]), lz = -Math.sin(yaw[i])
      let d = 0
      for (const o of [-1.1, -0.6, 0.6, 1.1]) d = Math.max(d, waterDepth(x[i] + lx * o, z[i] + lz * o, puddles))
      this.depth[i] = d
    }
  }
}
