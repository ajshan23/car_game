import { useLayoutEffect } from 'react'
import { create } from 'zustand'
import { touch } from '@/core/device'
import { useGame } from '@/core/store'
import type { Phase } from '@/core/types'
import { togglePause } from '../flow'

const SETTLE_MS = 450
const portrait = touch ? matchMedia('(orientation: portrait)') : null
export const useTurn = create(() => ({ upright: portrait?.matches ?? false }))
/** the session was stopped by turning the phone, not by the player */
let stopped = false, timer = 0
portrait?.addEventListener('change', () => {
  clearTimeout(timer)
  if (portrait.matches) useTurn.setState({ upright: true })
  // by then the picture has its new size and the thumbs are back
  else timer = window.setTimeout(() => useTurn.setState({ upright: false }), SETTLE_MS)
})
// whoever leaves the game with the phone upright comes back to the pause screen
if (touch) document.addEventListener('visibilitychange', () => { if (document.hidden) stopped = false })

/** True while the phone is held upright. A running session waits for it to be turned and then goes on by itself. */
export function useUpright(phase: Phase): boolean {
  const upright = useTurn((s) => s.upright)
  useLayoutEffect(() => {
    if (upright && !useGame.getState().paused) { togglePause(true); stopped = useGame.getState().paused }
    else if (!upright && stopped) { stopped = false; togglePause(false) }
  }, [upright, phase])
  return upright
}

export function Turn() {
  // a tap here must not start or skip the opening behind it
  return (
    <div className="turn" role="alert" onPointerDown={(e) => e.stopPropagation()}>
      <svg viewBox="0 0 96 96" aria-hidden><rect x="28" y="10" width="40" height="76" rx="7" /><path d="M43 77h10" /></svg>
      <p>Turn your {Math.min(screen.width, screen.height) < 700 ? 'phone' : 'tablet'} sideways</p>
    </div>
  )
}
