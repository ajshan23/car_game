import { useEffect, useRef } from 'react'
import { touch } from '@/core/device'
import { registerSystem } from '@/core/loop'
import { drawSweep } from '../hud/tach'
import { boot, playIntro, useUi } from '../flow'
import { surface } from '../hud/canvas'
import { damp } from '@/core/rng'
import { useTurn } from '../touch/Turn'

/** The rev counter wakes up: its needle is the loading bar and reaches the kerb when everything is in. */
export function Loading() {
  const ready = useUi((s) => s.ready), upright = useTurn((s) => s.upright), dial = useRef<HTMLCanvasElement>(null), text = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let shown = 0, last = -1
    return registerSystem('ui', (dt) => {
      const c = dial.current
      if (!c) return
      shown = damp(shown, boot.progress, 5, dt)
      drawSweep(surface(c), shown)
      const p = Math.round(boot.progress * 100)
      if (p !== last && text.current) {
        last = p; text.current.textContent = `${p}%`
        // everything has arrived; what is left is the graphics card compiling its shaders
        if (p === 100) text.current.nextElementSibling!.textContent = 'Warming up'
      }
    }, 10)
  }, [])
  useEffect(() => {
    // the opening waits until the phone is turned sideways
    if (!ready || upright) return
    const go = () => playIntro()
    addEventListener('keydown', go); addEventListener('pointerdown', go)
    // nobody at the keys: the opening plays anyway, only without sound until the browser gets a gesture
    const t = setTimeout(go, 9000)
    return () => { removeEventListener('keydown', go); removeEventListener('pointerdown', go); clearTimeout(t) }
  }, [ready, upright])
  return (
    <div className="screen loading" role="status" aria-live="polite">
      <div className="loading-dial"><canvas ref={dial} aria-hidden /><div className="loading-read">{ready ? <i>N</i> : <><span className="mono" ref={text}>0%</span><small>Loading the city</small></>}</div>{ready && <b className="loading-go">{touch ? 'Tap to start' : 'Press any key'}</b>}</div>
    </div>
  )
}
