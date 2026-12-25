import { useState } from 'react'
import { SUPERCARS } from '@/cars/specs'
import { useGame } from '@/core/store'
import { CIRCUIT_LENGTH } from '@/world/layout'
import { Button, Hints } from '../controls'
import { openGarage, startSession, useUi } from '../flow'
import { useLayer } from '../nav'
import { WEATHER_NAME, TRANSMISSION } from '../words'
import { clockTime } from '../format'

/** Coming back from a screen lands on the item that opened it. */
let left = 0

export function Menu() {
  const ref = useLayer(), g = useGame(), pad = useUi((s) => s.pad), car = SUPERCARS[g.carId]
  const [at, setAt] = useState(left)
  const items = [
    { name: 'Race', what: `${g.laps} ${g.laps === 1 ? 'lap' : 'laps'} of the ${(CIRCUIT_LENGTH / 1000).toFixed(1)} km circuit against ${g.rivals} ${g.rivals === 1 ? 'rival' : 'rivals'}.`, go: () => startSession('race') },
    { name: 'Free roam', what: 'The whole city with its traffic, lights and people. No clock.', go: () => startSession('freeroam') },
    { name: 'Garage', what: `${car.maker} ${car.name}, ${TRANSMISSION[g.transmission].name.toLowerCase()} gearbox. Pick a car, a colour and how it shifts.`, go: openGarage },
    { name: 'Settings', what: 'Driving aids, weather, picture, sound and controls.', go: () => useUi.setState({ settings: true }) },
  ]
  return (
    <div className="screen menu" ref={ref}>
      <h1 className="menu-title">Apex City</h1>
      <nav aria-label="Main menu" className="menu-list">
        {items.map((m, i) => (
          <div key={m.name} onFocus={() => { left = i; setAt(i) }} onPointerEnter={(e) => (e.currentTarget.firstElementChild as HTMLElement).focus()}>
            <Button first={i === at} className="menu-item" aria-describedby="menu-what" onClick={m.go}>{m.name}</Button>
          </div>
        ))}
      </nav>
      <p id="menu-what" className="menu-what">{items[at].what}</p>
      <p className="menu-sky mono">{clockTime(g.timeOfDay)}<span>{WEATHER_NAME[g.weather]}</span></p>
      <Hints items={pad ? [['D-pad', 'Choose'], ['A', 'Select']] : [['↑ ↓', 'Choose'], ['Enter', 'Select']]} />
    </div>
  )
}
