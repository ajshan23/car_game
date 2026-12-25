import { useEffect } from 'react'
import { touch } from '@/core/device'
import { skipIntro, useUi } from '../flow'

/** Shown over the opening. The name starts condensed and pulls out to full width, like a car leaving the line. */
export function Title() {
  const title = useUi((s) => s.title)
  useEffect(() => {
    // the key that started the opening may still be held down: its repeats must not skip it
    const go = (e: Event) => { if (!(e instanceof KeyboardEvent) || (!e.repeat && !['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key))) skipIntro() }
    addEventListener('keydown', go); addEventListener('pointerdown', go)
    return () => { removeEventListener('keydown', go); removeEventListener('pointerdown', go) }
  }, [])
  return (
    <div className="screen intro">
      <i className="bar top" data-open={title || undefined} /><i className="bar bottom" data-open={title || undefined} />
      {title && <h1 className="title-reveal">Apex City</h1>}
      {!title && <p className="skip">{touch ? 'Tap to skip' : <><kbd>Space</kbd>Skip</>}</p>}
    </div>
  )
}
