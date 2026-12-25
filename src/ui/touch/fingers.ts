import { events } from '@/core/events'
import type { Action } from '@/input/bindings'
import { PRESS, letGo, padMiddle, pedalAt, roomLeft, steerAt, thumbs } from '@/input/touch'
import { click } from '../controls'
import { togglePause } from '../flow'

/** One finger on one control, from landing to lifting. */
interface Grip { move?(e: PointerEvent): void; up?(): void }
type Grab = (el: HTMLElement, e: PointerEvent) => Grip

/** The pad jumps under the thumb and slides home when it is let go; at rest its place comes from the style sheet. */
const steer: Grab = (zone, e) => {
  const pad = zone.firstElementChild as HTMLElement, knob = pad.lastElementChild as HTMLElement
  const box = zone.getBoundingClientRect(), left = roomLeft(e.clientX - box.left), homeX = box.left + pad.offsetLeft, homeY = box.top + pad.offsetTop
  let middle = e.clientX, last = NaN
  thumbs.steering = true
  const move = (m: PointerEvent) => {
    if (m.clientX === last) return
    last = m.clientX
    middle = padMiddle(middle, last, left)
    thumbs.steer = steerAt(last - middle, left)
    pad.style.transform = `translate(${middle - homeX}px, ${e.clientY - homeY}px)`
    knob.style.transform = `translateX(${last - middle}px)`
  }
  move(e)
  return { move, up() { thumbs.steer = 0; thumbs.steering = false; pad.style.transform = knob.style.transform = '' } }
}
const pedal = (k: 'throttle' | 'brake'): Grab => (el, e) => {
  const { top, bottom } = el.getBoundingClientRect()
  let shown = -1
  const put = (v: number) => { thumbs[k] = v; const n = Math.round(v * 40) / 40; if (n !== shown) { shown = n; el.style.setProperty('--v', String(n)) } }
  put(PRESS[k])
  return { move: (m) => put(pedalAt(m.clientY, e.clientY, top, bottom, PRESS[k])), up: () => put(0) }
}
const hold = (k: 'handbrake' | 'clutch'): Grab => () => { thumbs[k] = true; return { up() { thumbs[k] = false } } }
const tap = (a: Action): Grab => () => { thumbs.taps.push(a); return {} }

const GRABS: Record<string, Grab> = {
  steer, throttle: pedal('throttle'), brake: pedal('brake'), clutch: hold('clutch'), handbrake: hold('handbrake'),
  shiftUp: tap('shiftUp'), shiftDown: tap('shiftDown'), camera: tap('camera'), reset: tap('reset'),
  pause: () => { click(); togglePause(true); return {} },
}

/** Fingers on the controls inside `root`, each marked with `data-t`. Returns the way out, which also lets go of everything. */
export function attachThumbs(root: HTMLElement): () => void {
  const fingers = new Map<number, Grip & { el: HTMLElement }>()
  const lift = (id: number) => { const f = fingers.get(id); if (!f) return; fingers.delete(id); delete f.el.dataset.on; f.up?.() }
  const release = () => { fingers.forEach((_, id) => lift(id)); letGo() }
  const control = (e: Event) => (e.target as Element).closest<HTMLElement>('[data-t]')

  const down = (e: PointerEvent) => {
    const el = control(e)
    if (!el || e.button > 0) return
    // the newest finger has the control, so a lift that never arrived cannot leave it stuck
    fingers.forEach((f, id) => { if (f.el === el) lift(id) })
    el.dataset.on = ''
    fingers.set(e.pointerId, { el, ...GRABS[el.dataset.t!](el, e) })
    // from now on the finger may leave the control and come back; an event made by a test has no finger to follow
    if (e.isTrusted) el.setPointerCapture(e.pointerId)
  }
  const move = (e: PointerEvent) => fingers.get(e.pointerId)?.move?.(e)
  const up = (e: PointerEvent) => lift(e.pointerId)
  // only when the control itself lost the finger, not when it took it over from an icon inside
  const lost = (e: PointerEvent) => { if (e.target === fingers.get(e.pointerId)?.el) lift(e.pointerId) }
  const hidden = () => { if (document.hidden) release() }
  // Stops what the browser makes of a touch: scrolling, zooming, a click later on, and the swipe from the edge that leaves the page.
  const mine = (e: Event) => { if (e.cancelable) e.preventDefault() }
  // fingers never get here; a screen reader's or keyboard's click does
  const activate = (e: MouseEvent) => { const el = e.detail === 0 && control(e); if (el instanceof HTMLButtonElement) GRABS[el.dataset.t!](el, e as PointerEvent).up?.() }

  const own: [string, (e: any) => void][] = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up], ['lostpointercapture', lost], ['touchstart', mine], ['contextmenu', mine], ['click', activate]]
  for (const [type, fn] of own) root.addEventListener(type, fn, { passive: false })
  addEventListener('blur', release); addEventListener('pagehide', release); document.addEventListener('visibilitychange', hidden)
  const off = [events.on('session:start', release), events.on('session:end', release)]
  return () => {
    for (const [type, fn] of own) root.removeEventListener(type, fn)
    removeEventListener('blur', release); removeEventListener('pagehide', release); document.removeEventListener('visibilitychange', hidden)
    off.forEach((f) => f()); release()
  }
}
