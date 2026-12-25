import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { distanceIn, distanceUnit, speedIn, speedUnit, thousands, type Units } from '../format'
import { PassFeed } from './passes'
import { Text, flag } from './text'

/** The highway's share of the display: score and streak on the left, distance on the right, the last pass above the road. */
export const passes = new PassFeed()

export const RunScore = () => (
  <div className="hud-tl highway-only">
    <div className="hud-score"><b data-r="score">0</b><i data-r="factor" data-on="0" /></div>
    <div className="hud-streak"><i data-r="streak" /></div>
    <div className="hud-best" data-r="top-score" data-on="0"><span data-r="best-label">Best</span> <b data-r="best-score" /></div>
  </div>
)
export const RunDistance = () => (
  <div className="hud-tr highway-only">
    <div className="hud-now"><b className="mono" data-r="dist">0.0</b> <small data-r="dist-unit">km</small></div>
    <div className="hud-fastest">Top speed <b className="mono" data-r="fastest">0</b> <span data-r="fastest-unit">km/h</span></div>
  </div>
)
export const PassLine = () => <div className="hud-pass highway-only" data-r="pass" data-on="0" data-tone="quiet"><span data-r="pass-text" /><b className="mono" data-r="pass-points" /></div>

const tenths = (n: number) => (n / 10).toFixed(1), factorText = (n: number) => `×${n / 100}`, unlessNone = (n: number) => (n > 0 ? thousands(n) : '')

/** Called every frame of a run. */
export function attachRun(root: HTMLElement) {
  const $ = (k: string) => root.querySelector<HTMLElement>(`[data-r="${k}"]`)!, t = (k: string) => new Text($(k))
  const score = t('score'), factor = t('factor'), factorEl = $('factor'), streak = $('streak'), topEl = $('top-score'), label = t('best-label'), best = t('best-score')
  const dist = t('dist'), distUnit = t('dist-unit'), fastest = t('fastest'), fastestUnit = t('fastest-unit'), line = $('pass'), text = t('pass-text'), points = t('pass-points')
  let left = -1
  return (units: Units) => {
    const h = runtime.highway, alive = h.combo > 1
    score.num(Math.round(h.score), thousands)
    // a streak that has just ended keeps its figure while it fades
    if (alive) factor.num(Math.round(h.combo * 100), factorText)
    flag(factorEl, 'on', alive ? '1' : '0')
    // the first pass starts the clock, the second one the multiplier
    const n = Math.ceil(h.comboLeft * 100)
    if (n !== left) { left = n; streak.style.transform = `scaleX(${n / 100})` }
    // once beaten, and on the very first run, the best is the score itself: no need to show it twice
    label.set(h.record ? 'New best' : 'Best'); best.num(h.best > h.score ? Math.round(h.best) : 0, unlessNone)
    flag(topEl, 'on', h.record || h.best > h.score ? '1' : '0')
    dist.num(Math.floor(distanceIn(h.distance, units) * 10), tenths); distUnit.set(distanceUnit(units))
    fastest.num(Math.round(speedIn(h.topSpeed, units))); fastestUnit.set(speedUnit(units))
    passes.update(clock.real)
    text.set(passes.text); points.set(passes.points); flag(line, 'tone', passes.tone); flag(line, 'on', passes.on ? '1' : '0')
  }
}
