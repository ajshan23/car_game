/** Lap and sector bookkeeping for the display. Pure: fed with positions and times once a frame. */
const BIN = 20
export type Mark = 'none' | 'best' | 'slower'

export class Timing {
  private now: Float32Array
  private best: Float32Array
  private hasBest = false
  private lap = 0
  private sector = 0
  private sectorStart = 0
  private prevS = 0
  private prevT = 0
  /** seconds against the best lap at this spot; NaN when there is nothing to compare with */
  delta = NaN
  readonly sectors = new Float32Array(3)
  readonly bestSectors = new Float32Array(3)
  readonly marks: [Mark, Mark, Mark] = ['none', 'none', 'none']

  constructor(length: number) { const n = Math.ceil(length / BIN) + 2; this.now = new Float32Array(n); this.best = new Float32Array(n) }

  reset() {
    this.now.fill(0); this.best.fill(0); this.sectors.fill(0); this.bestSectors.fill(0)
    this.marks.fill('none'); this.hasBest = false; this.lap = 0; this.sector = 0; this.sectorStart = 0; this.delta = NaN
  }

  update(lap: number, sector: number, s: number, lapTime: number, lastLap: number, bestLap: number) {
    if (lap !== this.lap) {
      if (this.lap > 0 && lap > this.lap) {
        this.close(this.sector, lastLap - this.sectorStart)
        if (lastLap > 0 && lastLap <= bestLap + 1e-4) { this.best.set(this.now); this.hasBest = true }
      }
      this.lap = lap; this.sector = 0; this.sectorStart = 0; this.prevS = this.prevT = 0
      this.now.fill(0)
    }
    // a new lap starts with a clean board, but the old one stays readable for a few seconds
    if (this.sectorStart === 0 && sector === 0 && lapTime > 6 && this.sectors[1] > 0) { this.sectors.fill(0); this.marks.fill('none') }
    if (sector === this.sector + 1) { this.close(this.sector, lapTime - this.sectorStart); this.sector = sector; this.sectorStart = lapTime }
    const i = Math.min(this.now.length - 1, Math.max(0, Math.floor(s / BIN)))
    // the time at the start of the bin, between this frame and the last
    if (this.now[i] === 0) { const step = s - this.prevS, back = s - i * BIN; this.now[i] = step > 0 && back < step ? lapTime - (lapTime - this.prevT) * (back / step) : lapTime }
    this.prevS = s; this.prevT = lapTime
    if (!this.hasBest || i === 0) { this.delta = NaN; return }
    const a = this.best[i], b = this.best[Math.min(i + 1, this.best.length - 1)] || a
    if (a > 0) this.delta = lapTime - (a + (b - a) * Math.min(1, s / BIN - i))
  }

  private close(i: number, time: number) {
    if (!(time > 0) || i > 2) return
    this.sectors[i] = time
    const b = this.bestSectors[i]
    this.marks[i] = b === 0 || time <= b ? 'best' : 'slower'
    if (b === 0 || time < b) this.bestSectors[i] = time
  }
}
