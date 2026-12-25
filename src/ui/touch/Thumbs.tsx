import { useEffect, useRef } from 'react'
import { useGame } from '@/core/store'
import { attachThumbs } from './fingers'

const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden><path d={d} /></svg>
const PAUSE = 'M8.5 5.5v13M15.5 5.5v13', CAMERA = 'M3.5 8.2h3.8l1.7-2.7h6l1.7 2.7h3.8v10.3h-17zM15.2 13.1a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 0 1 6.4 0', RESET = 'M5.6 9a7.4 7.4 0 1 1-1 4.4M5.2 4.4V9.2H10'
const UP = 'M5.5 15 12 8.5l6.5 6.5', DOWN = 'M5.5 9 12 15.5 18.5 9'
/** The lamp every car has on its dashboard. */
const PARK = 'M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0M4.6 5.4a9.7 9.7 0 0 0 0 13.2M19.4 5.4a9.7 9.7 0 0 1 0 13.2M10.5 15.2V8.9h2.1a1.9 1.9 0 0 1 0 3.8h-2.1'

/** Two thumbs on a phone held sideways: steering on the left, pedals on the right. What they do is in fingers.ts, outside React. */
export function Thumbs() {
  const root = useRef<HTMLDivElement>(null), gears = useGame((s) => s.transmission !== 'auto'), clutch = useGame((s) => s.transmission === 'manual' && !s.assists.autoClutch)
  useEffect(() => attachThumbs(root.current!), [])
  return (
    <div className="thumbs" ref={root} data-gears={gears || undefined}>
      <div className="steer" data-t="steer" aria-hidden><div className="steer-pad"><i /><b /></div></div>
      <div className="feet">
        <button type="button" className="tap hand" data-t="handbrake" aria-label="Handbrake"><Icon d={PARK} /></button>
        {gears && <button type="button" className="tap down" data-t="shiftDown" aria-label="Shift down"><Icon d={DOWN} /></button>}
        {gears && <button type="button" className="tap up" data-t="shiftUp" aria-label="Shift up"><Icon d={UP} /></button>}
        {clutch && <button type="button" className="pedal clutch" data-t="clutch"><i />Clutch</button>}
        <button type="button" className="pedal brake" data-t="brake"><i />Brake</button>
        <button type="button" className="pedal gas" data-t="throttle"><i />Throttle</button>
      </div>
      <div className="tops">
        <button type="button" className="tap" data-t="reset" aria-label="Back on the road"><Icon d={RESET} /></button>
        <button type="button" className="tap" data-t="camera" aria-label="Camera"><Icon d={CAMERA} /></button>
        <button type="button" className="tap" data-t="pause" aria-label="Pause"><Icon d={PAUSE} /></button>
      </div>
    </div>
  )
}
