import { useFrame } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import { isTestRun } from '@/ui/flags'
import { watchPace } from './device'
import { useGame } from './store'
import { tier } from './tier'
import type { Quality } from './types'

const STEP = 0.84, LEAST = 0.5
const adaptive = !isTestRun || new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('adapt') === '1'

/** Device pixel ratio for the canvas: what the quality allows, times whatever the machine turns out to manage. */
export function useResolution(quality: Quality): { dpr: number; Governor: () => null } {
  const [size, setSize] = useState(() => ({ w: innerWidth, h: innerHeight })), [scale, setScale] = useState(1)
  useEffect(() => { const on = () => setSize({ w: innerWidth, h: innerHeight }); addEventListener('resize', on); return () => removeEventListener('resize', on) }, [])
  useEffect(() => setScale(1), [quality])
  const now = useRef({ scale, setScale }); now.current = { scale, setScale }
  const [Governor] = useState(() => () => { useGovernor(now); return null })
  // the first keeps large screens affordable, the second small ones
  const { pixels, density } = tier(quality), full = Math.min(density, devicePixelRatio, Math.sqrt((pixels * 1e6) / Math.max(1, size.w * size.h)))
  return { dpr: Math.max(0.4, full * scale), Governor }
}

/**
 * Lowers the resolution while frames take too long and raises it again when there is room. A step that did not help is taken back:
 * then the processor is the limit, or the phone is saving power and caps every page at 30 frames a second.
 */
function useGovernor(now: React.RefObject<{ scale: number; setScale: (s: number) => void }>) {
  const s = useRef({ n: 0, sum: 0, wait: 4, before: 0, good: 0, ceiling: 1, retries: 3, done: false })
  useFrame((_, dt) => {
    const g = s.current
    if (!adaptive || dt > 0.25 || document.hidden) return
    if (g.wait > 0) { g.wait -= dt; return }
    g.sum += dt; g.n++
    if (g.sum < 2) return
    const frame = g.sum / g.n, { scale, setScale } = now.current
    g.sum = g.n = 0
    const { phase, quality, paused } = useGame.getState()
    if (!paused && (phase === 'racing' || phase === 'roaming')) watchPace(quality, frame, scale)
    const go = (to: number) => { g.wait = 1.5; setScale(to) }
    if (g.before) {
      const helped = frame < g.before * 0.93
      g.before = 0
      if (!helped) { g.done = true; go(Math.min(1, scale / STEP)); return }
    }
    if (frame > 1 / 42 && scale > LEAST && !g.done) { g.before = frame; g.good = 0; g.ceiling = scale * STEP; go(scale * STEP) }
    else if (frame < 1 / 57 && scale < g.ceiling) { if (++g.good >= 5) { g.good = 0; go(Math.min(g.ceiling, scale / STEP)) } } else if (frame < 1 / 57 && scale < 1 && g.retries > 0 && !g.done) {
      // one bad moment, while something was loading, should not cost sharpness for the rest of the visit
      if (++g.good >= 8) { g.good = 0; g.retries--; g.ceiling = Math.min(1, g.ceiling / STEP); go(g.ceiling) }
    } else g.good = 0
  })
}
