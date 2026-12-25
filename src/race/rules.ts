/** Race rules without physics or rendering: progress, laps, positions, gaps, penalties. Everything is driven by positions and time. */
import type { CarId, RaceEntry } from '@/core/types'
import { LENGTH, STEP, deltaS, project, trackPos, type TrackPos } from './track'

/** Further than this from the centreline a car is off the course and earns no progress. Guard rails stand at 12 m. */
export const OFF_COURSE = 20
/** A car that rejoins must do so near the place where it left. */
const REJOIN_WINDOW = 60
/** Sector lines: end of the city, end of the parkway. */
export const SECTORS = [1040, 2800]
export const sectorAt = (s: number) => (s < SECTORS[0] ? 0 : s < SECTORS[1] ? 1 : 2)

/**
 * Unwrapped distance along the race. It can only grow by driving the circuit forwards: reversing over the line takes the
 * distance away again, and a short cut to another leg leaves the car off course at the point where it left.
 */
export class Progress {
  readonly pos: TrackPos = trackPos()
  /** metres since the start line, negative on the grid */
  metres = 0
  previous = 0
  offCourse = false
  offTime = 0
  private x = 0
  private z = 0

  place(x: number, z: number, metres?: number) {
    project(x, z, metres === undefined ? -1 : ((metres % LENGTH) + LENGTH) % LENGTH, this.pos, metres === undefined ? 0 : 40)
    // the back half of a lap counts as "before the line"
    this.metres = metres === undefined ? (this.pos.s > LENGTH / 2 ? this.pos.s - LENGTH : this.pos.s) : metres + deltaS(((metres % LENGTH) + LENGTH) % LENGTH, this.pos.s)
    this.previous = this.metres
    this.x = x; this.z = z
    this.offCourse = false; this.offTime = 0
  }

  update(x: number, z: number, dt: number) {
    const moved = Math.hypot(x - this.x, z - this.z)
    this.x = x; this.z = z
    this.previous = this.metres
    project(x, z, this.pos.s, this.pos, 8 + Math.ceil(moved / STEP))
    const d = deltaS(((this.metres % LENGTH) + LENGTH) % LENGTH, this.pos.s)
    if (this.pos.dist > OFF_COURSE || (this.offCourse && Math.abs(d) > REJOIN_WINDOW)) { this.offCourse = true; this.offTime += dt; return }
    if (this.offCourse) { this.offCourse = false; this.offTime = 0; this.metres += d; return }
    // inside a bend a metre driven can be worth up to three on the centreline, never more
    const cap = moved * 3 + 0.05
    this.metres += Math.abs(d) <= cap ? d : Math.sign(d) * cap
  }
}

export interface Runner {
  entry: RaceEntry
  progress: Progress
  lapStart: number
  penalty: number
  finishOrder: number
  sector: number
  /** seconds a newly gained position has been held; flickering side by side is not an overtake */
  held: number
  announced: number
}

export interface RaceListener {
  lap(id: string, lap: number, time: number, best: boolean): void
  finish(id: string, position: number): void
  overtake(id: string, position: number): void
}

/** The leader's times are noted every 10 m, starting behind the last grid box so that gaps exist from the first second. */
const TRACE_STEP = 10, TRACE_FROM = -100
const ahead = (a: Runner, b: Runner) => (a.finishOrder && b.finishOrder ? a.finishOrder < b.finishOrder : a.finishOrder ? true : b.finishOrder ? false : a.entry.progress > b.entry.progress)

export class RaceRules {
  readonly runners: Runner[] = []
  /** same objects as in `runners`, always sorted by position */
  readonly entries: RaceEntry[] = []
  time = 0
  finished = 0
  /** when the first car reached each 10 m of the race; gaps are read against it */
  private trace: Float64Array
  private traced = 0

  constructor(readonly laps: number, private readonly on: RaceListener) {
    this.trace = new Float64Array(Math.ceil((laps * LENGTH - TRACE_FROM) / TRACE_STEP) + 2)
  }

  add(id: string, name: string, carId: CarId, x: number, z: number): Runner {
    const progress = new Progress()
    progress.place(x, z)
    const entry: RaceEntry = { id, name, carId, lap: 1, s: progress.pos.s, progress: progress.metres, position: 0, finished: false, lastLap: 0, bestLap: 0, totalTime: 0, gap: 0, penalty: 0 }
    const r: Runner = { entry, progress, lapStart: 0, penalty: 0, finishOrder: 0, sector: 0, held: 0, announced: 0 }
    this.runners.push(r)
    this.entries.push(entry)
    this.rank(0)
    for (const q of this.runners) q.announced = q.entry.position
    return r
  }
  runner(id: string) { for (let i = 0; i < this.runners.length; i++) if (this.runners[i].entry.id === id) return this.runners[i]; return undefined }

  /** Positions are fed through Runner.progress first; this settles laps, order and gaps. `running` is false on the grid. */
  update(dt: number, running: boolean) {
    if (running) this.time += dt
    for (const r of this.runners) {
      const { entry, progress } = r
      entry.s = progress.pos.s
      entry.progress = progress.metres
      if (!running) continue
      r.sector = progress.metres < 0 ? 0 : sectorAt(entry.s)
      while (!entry.finished && progress.metres >= entry.lap * LENGTH) {
        // the exact crossing lies between two frames
        const back = progress.metres - entry.lap * LENGTH, step = progress.metres - progress.previous
        const at = this.time - (step > 1e-6 ? Math.min(1, back / step) * dt : 0)
        const time = at - r.lapStart, best = entry.bestLap === 0 || time < entry.bestLap
        r.lapStart = at
        entry.lastLap = time
        if (best) entry.bestLap = time
        const lap = entry.lap
        if (lap >= this.laps) this.finish(r, at)
        else entry.lap++
        this.on.lap(entry.id, lap, time, best)
        if (entry.finished) this.on.finish(entry.id, entry.position)
      }
      if (!entry.finished) entry.totalTime = this.time + r.penalty
    }
    this.rank(running ? dt : 0)
    this.gaps()
  }

  private finish(r: Runner, at: number) {
    r.entry.finished = true
    r.entry.totalTime = at + r.penalty
    this.finished++
    // penalties count: slot the car among those already home by total time
    let place = 1
    for (const q of this.runners) if (q !== r && q.finishOrder) { if (q.entry.totalTime <= r.entry.totalTime) place++; else q.finishOrder++ }
    r.finishOrder = place
    this.rank(0)
  }

  /** Insertion sort: nearly sorted already, and no garbage. */
  private rank(dt: number) {
    const a = this.runners
    for (let i = 1; i < a.length; i++) { const r = a[i]; let j = i - 1; while (j >= 0 && ahead(r, a[j])) { a[j + 1] = a[j]; j-- } a[j + 1] = r }
    for (let i = 0; i < a.length; i++) { a[i].entry.position = i + 1; this.entries[i] = a[i].entry }
    if (dt <= 0) return
    for (const r of a) {
      const p = r.entry.position
      if (p > r.announced || r.entry.finished) { r.announced = p; r.held = 0 }
      else if (p < r.announced) { r.held += dt; if (r.held > 0.4) { r.announced = p; r.held = 0; this.on.overtake(r.entry.id, p) } }
      else r.held = 0
    }
  }

  private gaps() {
    const lead = this.runners[0]
    if (!lead) return
    while (this.traced < this.trace.length && this.traced * TRACE_STEP + TRACE_FROM <= lead.entry.progress) this.trace[this.traced++] = this.time
    for (const r of this.runners) {
      const e = r.entry
      if (r === lead) e.gap = 0
      else if (e.finished) e.gap = e.totalTime - lead.entry.totalTime
      else {
        const f = Math.min((e.progress - TRACE_FROM) / TRACE_STEP, this.traced - 1), i = Math.max(0, Math.floor(f)), j = Math.min(i + 1, this.traced - 1)
        e.gap = Math.max(0, this.time - (this.trace[i] + (this.trace[j] - this.trace[i]) * Math.max(0, f - i)))
      }
    }
  }
}
