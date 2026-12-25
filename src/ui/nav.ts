import { useEffect, useRef, type RefObject } from 'react'
import { events } from '@/core/events'
import { registerSystem } from '@/core/loop'
import { clock } from '@/core/loop'
import { useUi } from './flow'

/**
 * Arrow keys and gamepad move a real DOM focus between elements marked `data-nav`, so screen readers, Tab and the mouse
 * all agree on what is selected. Screens stack; only the top one listens.
 */
interface Layer { root: HTMLElement; back?: () => void }
const layers: Layer[] = []
type Dir = 'up' | 'down' | 'left' | 'right'

const items = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-nav]')].filter((e) => !e.hasAttribute('disabled') && e.offsetParent !== null)

function move(root: HTMLElement, dir: Dir) {
  const all = items(root), cur = document.activeElement as HTMLElement | null
  if (!cur || !root.contains(cur) || cur === root) { (root.querySelector<HTMLElement>('[data-nav][data-first]') ?? all[0])?.focus(); return }
  const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2
  let best: HTMLElement | null = null, score = Infinity, far: HTMLElement | null = null, farthest = 0
  for (const e of all) {
    if (e === cur) continue
    const b = e.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2
    const vertical = dir === 'up' || dir === 'down', sg = dir === 'down' || dir === 'right' ? 1 : -1
    const along = (vertical ? by - ay : bx - ax) * sg
    // overlap on the other axis counts as straight ahead
    const side = vertical ? Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right)) : Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom))
    if (along < 4) { if (vertical && side === 0 && -along > farthest) { farthest = -along; far = e } continue }
    const s = along + side * 3
    if (s < score) { score = s; best = e }
  }
  // off the end of a column: round to its other end
  best ??= far
  if (best) { best.focus({ preventScroll: true }); best.scrollIntoView({ block: 'nearest' }); events.emit('ui:hover', {}) }
}
const ARROWS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

function onKey(e: KeyboardEvent) {
  const top = layers[layers.length - 1]
  if (!top || e.defaultPrevented) return
  if (e.isTrusted) useUi.getState().pad && useUi.setState({ pad: false })
  const d = ARROWS[e.key]
  if (d) { e.preventDefault(); move(top.root, d) }
  else if (e.key === 'Escape' && top.back) { e.preventDefault(); e.stopImmediatePropagation(); events.emit('ui:click', {}); top.back() }
}
addEventListener('keydown', onKey)

/** Registers a screen as the active layer while mounted, focuses its first item, and gives focus back afterwards. */
export function useLayer(back?: () => void): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null), cb = useRef(back)
  cb.current = back
  useEffect(() => {
    const root = ref.current!, before = document.activeElement as HTMLElement | null
    const layer: Layer = { root, back: back ? () => cb.current?.() : undefined }
    layers.push(layer)
    ;(root.querySelector<HTMLElement>('[data-nav][data-first]') ?? items(root)[0])?.focus({ preventScroll: true })
    return () => { layers.splice(layers.indexOf(layer), 1); if (before?.isConnected) before.focus({ preventScroll: true }) }
  }, [])
  return ref
}

/* ───────── gamepad ───────── */
const was: boolean[] = []
let repeatAt = 0, heldDir = ''
const send = (key: string) => (document.activeElement && document.activeElement !== document.body ? document.activeElement : window).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
const pressed = (p: Gamepad, i: number) => { const now = !!p.buttons[i]?.pressed, edge = now && !was[i]; was[i] = now; return edge }

/** Phase 'input'. `onStart` is called for the menu button whatever is on screen. */
export function pollPad(onStart: () => void, onAny: () => void) {
  const p = navigator.getGamepads?.().find((g) => g?.connected)
  if (!p) return
  const a = pressed(p, 0), b = pressed(p, 1), start = pressed(p, 9)
  if (start) onStart()
  if (a || start) onAny()
  const top = layers[layers.length - 1]
  if (!top) return
  const x = p.axes[0] ?? 0, y = p.axes[1] ?? 0, btn = (i: number) => p.buttons[i]?.pressed
  const dir = btn(12) || y < -0.6 ? 'ArrowUp' : btn(13) || y > 0.6 ? 'ArrowDown' : btn(14) || x < -0.6 ? 'ArrowLeft' : btn(15) || x > 0.6 ? 'ArrowRight' : ''
  if (dir !== heldDir) { heldDir = dir; repeatAt = clock.real + 0.38; if (dir) { useUi.getState().pad || useUi.setState({ pad: true }); send(dir) } }
  else if (dir && clock.real > repeatAt) { repeatAt = clock.real + 0.11; send(dir) }
  if (a) { useUi.getState().pad || useUi.setState({ pad: true }); (document.activeElement as HTMLElement | null)?.click?.() }
  if (b) send('Escape')
}
export const registerPad = (onStart: () => void, onAny: () => void) => registerSystem('input', () => pollPad(onStart, onAny), -10)
