import type { Quality } from './types'

/**
 * What this machine can take, decided once before anything is loaded. Phones and small laptops do not refuse a page that is too
 * big for them: they kill it, often while it is still loading. So the first guess is careful, and a run that was killed makes the
 * next one lighter.
 */
const q = new URLSearchParams(typeof location === 'undefined' ? '' : location.search)
const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number })
const media = (s: string) => typeof matchMedia !== 'undefined' && matchMedia(s).matches
// iPads call themselves Macs; no Mac has a touch screen
const ipad = /Mac/.test(nav?.userAgent ?? '') && (nav?.maxTouchPoints ?? 0) > 1

/** Steered with thumbs on glass: no keyboard to be expected. ?touch=1 forces it for tests. */
export const touch = q.get('touch') === '1' || (q.get('touch') !== '0' && (media('(hover: none) and (pointer: coarse)') || ipad))

/** GB as the browser reports it (never more than 8), or undefined where it keeps quiet: Safari and Firefox. */
const memory = nav?.deviceMemory

function gpuName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2'), info = gl?.getExtension('WEBGL_debug_renderer_info')
    const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return name
  } catch { return '' }
}
const PACE = 'apex-city.pace'
/** What earlier runs on this phone have shown. Its browser will not say how strong it is, so the only way to know is to have tried. */
interface Pace { quality: Quality; /** the better picture was tried and was too much */ failed: boolean; /** the player has been told about the change */ told: boolean }
const pace: Pace = (() => {
  try { const p = JSON.parse(localStorage.getItem(PACE) ?? 'null'); if (p && (p.quality === 'low' || p.quality === 'medium')) return { quality: p.quality, failed: p.failed === true, told: p.told === true } } catch { /* nothing known */ }
  return { quality: 'low', failed: false, told: false }
})()
const learn = (p: Partial<Pace>) => { Object.assign(pace, p); try { localStorage.setItem(PACE, JSON.stringify(pace)) } catch { /* private mode: every visit is the first */ } }

export const promotionShown = () => learn({ told: true })

let ease = 0, strain = 0
/**
 * Called every two seconds of driving with the mean time of a frame and the share of the full resolution it took. A phone that runs the
 * light picture without effort starts with the better one next time; one that cannot hold that goes back and is not asked again. A run
 * after a crash proves nothing: it leaves out most of what weighs.
 */
export function watchPace(quality: Quality, frame: number, scale: number) {
  if (!touch || device.killed || device.bare) return
  ease = quality === 'low' && scale === 1 && frame < 1 / 55 ? ease + 1 : 0
  // slower than the 30 a second of a phone that saves power: then fewer pixels have not helped, and the resolution is back at full
  strain = quality === 'medium' && (frame > 1 / 28 || (scale < 0.75 && frame > 1 / 38)) ? strain + 1 : 0
  if (ease === 10 && !pace.failed && pace.quality === 'low') learn({ quality: 'medium' })
  if (strain === 4) learn({ quality: 'low', failed: true })
}

/** Only a machine known to be strong starts high; everything unknown starts in the middle. */
function firstGuess(): Quality {
  if (typeof document === 'undefined') return 'high'
  if (touch) return pace.quality
  if ((memory ?? 8) <= 4 || (nav?.hardwareConcurrency ?? 8) <= 4) return 'low'
  const gpu = gpuName()
  if (/SwiftShader|llvmpipe|Basic Render|Intel.*(HD|UHD|Iris) Graphics/i.test(gpu)) return 'low'
  return /Apple M\d|RTX|Radeon (RX|Pro) [5-9]\d{3}|Arc\(TM\) [AB]\d/.test(gpu) ? 'high' : 'medium'
}

const LADDER: Quality[] = ['low', 'medium', 'high', 'ultra'], KEY = 'apex-city.run'
const lighter = (x: Quality): Quality => LADDER[Math.max(0, LADDER.indexOf(x) - 1)]
interface Run { quality: Quality; bare: boolean }
const read = (): Run | null => { try { const r = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return r && LADDER.includes(r.quality) ? r : null } catch { return null } }
const write = (r: Run | null) => { try { if (r) localStorage.setItem(KEY, JSON.stringify(r)); else localStorage.removeItem(KEY) } catch { /* private mode: no memory of the last run */ } }

/** The note is written while the game is on screen and taken back on every normal way out. Still there: the last run was killed. */
const killed = typeof document === 'undefined' ? null : read()
if (killed && touch) learn({ quality: 'low', failed: true })

export const device = {
  touch,
  /** starting quality for a player who has not chosen one */
  first: firstGuess(),
  /** this phone has earned the better picture, and nobody has told the player yet */
  promoted: touch && pace.quality === 'medium' && !pace.told,
  /** the last run ended because the browser stopped it */
  killed: killed !== null,
  /** most this run should use after such an end; undefined when all is well */
  ceiling: killed ? (touch ? 'low' as Quality : lighter(killed.quality)) : undefined,
  /** killed even at the lowest quality: leave out whatever the game can do without */
  bare: q.get('bare') === '1' || (killed?.quality === 'low'),
}

let failing = false
/** The graphics gave up: leave the note standing, so the next start is a lighter one. */
export function giveUp(quality: Quality) { failing = true; write({ quality, bare: device.bare }) }

/** Call once the quality for this run is known; the result is to be called again whenever it changes. */
export function watchRun(quality: () => Quality) {
  if (typeof document === 'undefined') return () => undefined
  const mark = () => failing || write(document.hidden ? null : { quality: quality(), bare: device.bare })
  const clear = () => failing || write(null)
  mark()
  document.addEventListener('visibilitychange', mark)
  addEventListener('pagehide', clear); addEventListener('pageshow', mark)
  return mark
}
