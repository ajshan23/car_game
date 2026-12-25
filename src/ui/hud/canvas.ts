/** Palette for everything painted on canvas; the same values as the CSS tokens. */
export const INK = { tar: '#0c0e10', asphalt: '#16191c', seam: '#33383c', grit: '#9ea2a0', chalk: '#f0ede4', sodium: '#ffa31f', kerb: '#d92b1c', flare: '#ff5038', go: '#54bd78', cold: '#7fa3b8' }
export const FACE = '"Archivo Variable", sans-serif', MONO = '"B612 Mono", monospace'

export interface Surface { ctx: CanvasRenderingContext2D; w: number; h: number; dpr: number; /** CSS pixels per design pixel, 1 at 1600×900: multiply line widths and dots by it */ u: number }
const surfaces = new WeakMap<HTMLCanvasElement, Surface>()
const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((list) => { for (const e of list) size(e.target as HTMLCanvasElement) })

function size(c: HTMLCanvasElement) {
  const s = surfaces.get(c)
  if (!s) return
  s.dpr = Math.min(window.devicePixelRatio || 1, 2); s.w = c.clientWidth; s.h = c.clientHeight
  s.u = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16
  c.width = Math.max(1, Math.round(s.w * s.dpr)); c.height = Math.max(1, Math.round(s.h * s.dpr))
}
/** The canvas' context in CSS pixels, cleared. Its size is observed rather than read each frame, which would force layout. */
export function surface(c: HTMLCanvasElement): Surface {
  let s = surfaces.get(c)
  if (!s) { s = { ctx: c.getContext('2d')!, w: 0, h: 0, dpr: 1, u: 1 }; surfaces.set(c, s); size(c); watcher?.observe(c) }
  s.ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
  s.ctx.clearRect(0, 0, s.w, s.h)
  return s
}
/** Bumps once the web fonts are in, so cached faces are repainted with the right letters. */
export const fonts = { version: 0 }
if (typeof document !== 'undefined') void Promise.all([document.fonts.load(`600 20px ${FACE}`), document.fonts.load(`400 20px ${MONO}`)]).then(() => { fonts.version++ })
