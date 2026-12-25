import type { GameEvents } from '@/core/events'
import { gapText, thousands, type Units } from '../format'

/** Passes closer together than this share one line, s. Longer than it takes to read one, shorter than the gap between two groups of cars. */
const TOGETHER = 0.8
/** How long a line stays after its last change, s. A lost streak goes first: what was passed meanwhile is shown after it. */
const CLOSE = 1.7, QUIET = 1.1, BUST = 1.4

/**
 * The one line about overtaking. In dense traffic passes come faster than anybody reads, so the line counts them up instead of
 * changing its mind. Pure: fed with events and wall time, read once a frame.
 */
export class PassFeed {
  on = false
  tone: 'quiet' | 'close' | 'bust' = 'quiet'
  text = ''
  points = ''
  private n = 0
  private near = 0
  private sum = 0
  private at = -Infinity
  private lost = -Infinity
  private line = ''
  private worth = ''

  reset() { this.on = false; this.n = this.near = this.sum = 0; this.at = this.lost = -Infinity }

  pass(e: Pick<GameEvents['highway:pass'], 'gap' | 'close' | 'points'>, units: Units, now: number) {
    if (now - this.at > TOGETHER) this.n = this.near = this.sum = 0
    this.at = now; this.n++; this.sum += e.points
    if (e.close) this.near++
    const { n, near } = this
    this.line = n === 1 ? (near ? `Close pass ${gapText(e.gap, units)}` : 'Passed') : near === n ? `${n} close passes` : near ? `${n} passed, ${near} close` : `${n} passed`
    this.worth = `+${thousands(this.sum)}`
  }
  bust(now: number) { this.lost = now; this.at = -Infinity }

  /** Text and tone stay as they are when the line goes out, so it can fade. */
  update(now: number) {
    if (now - this.lost < BUST) { this.on = true; this.tone = 'bust'; this.text = 'Streak lost'; this.points = ''; return }
    this.on = now - this.at < (this.near ? CLOSE : QUIET)
    if (this.on) { this.tone = this.near ? 'close' : 'quiet'; this.text = this.line; this.points = this.worth }
  }
}
