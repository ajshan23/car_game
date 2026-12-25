import type { PointerEvent } from 'react'
import { orbitBy, orbitZoom } from '@/camera/orbit'

const at = new Map<number, { x: number; y: number }>()
const spread = () => { const [a, b] = [...at.values()]; return Math.hypot(a.x - b.x, a.y - b.y) }
const lift = (e: PointerEvent) => { at.delete(e.pointerId) }

/** The garage under fingers: one turns the car, two bring it nearer. Positions are kept here because browsers disagree about `movementX` of a touch. */
export const turntable = {
  onPointerDown(e: PointerEvent) {
    if (e.isPrimary) at.clear()
    at.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture(e.pointerId)
  },
  onPointerMove(e: PointerEvent) {
    const p = at.get(e.pointerId)
    if (!p) return
    const dx = e.clientX - p.x, dy = e.clientY - p.y, before = at.size === 2 ? spread() : 0
    p.x = e.clientX; p.y = e.clientY
    if (at.size === 1) orbitBy(dx * 0.006, dy * 0.004)
    else if (before > 0) orbitZoom(before / Math.max(1, spread()) - 1)
  },
  onPointerUp: lift, onPointerCancel: lift,
}
