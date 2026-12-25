import { useEffect } from 'react'
import { events } from '@/core/events'
import { registerSystem } from '@/core/loop'
import { resetHook } from '@/input/reset'
import { physics } from '@/physics/index'
import { racingLine } from './line'
import { CHAUFFEUR, RaceSession } from './session'

/** Hooks the race director into the loop and the event bus. All logic lives in session.ts. `?autopilot=1` races the player's car too. */
export function RaceSystem() {
  useEffect(() => {
    const demo = new URLSearchParams(location.search).get('autopilot') === '1'
    const session = new RaceSession(physics, Date.now() % 1000, demo ? CHAUFFEUR : null)
    // solving the line takes a tenth of a second: do it behind the loading screen, not at the green light
    racingLine()
    resetHook.run = () => session.resetPlayer()
    const off = [
      events.on('session:start', (e) => session.start(e)),
      events.on('session:end', () => session.end()),
      registerSystem('ai', (dt) => session.update(dt)),
    ]
    return () => { resetHook.run = null; for (const f of off) f(); session.end() }
  }, [])
  return null
}
