import { useEffect, useState } from 'react'
import { SUPERCARS } from '@/cars/specs'
import { device, promotionShown } from '@/core/device'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { install, useInstall } from '@/pwa'
import { CIRCUIT_LENGTH } from '@/world/layout'
import { Button, Hints } from '../controls'
import { openGarage, startSession, useUi } from '../flow'
import { useLayer } from '../nav'
import { raised } from '../settings'
import { QUALITY, TRANSMISSION, WEATHER_NAME } from '../words'
import { clockTime, thousands } from '../format'

/** Coming back from a screen lands on the item that opened it. */
let left = 0

export function Menu() {
  const ref = useLayer(), g = useGame(), pad = useUi((s) => s.pad), car = SUPERCARS[g.carId], { best } = runtime.highway
  const [news] = useState(raised)
  useEffect(() => { if (news) promotionShown() }, [news])
  const [chosen, setAt] = useState(left), how = useInstall((s) => s.how)
  const items = [
    { name: 'Race', what: `${g.laps} ${g.laps === 1 ? 'lap' : 'laps'} of the ${(CIRCUIT_LENGTH / 1000).toFixed(1)} km circuit against ${g.rivals} ${g.rivals === 1 ? 'rival' : 'rivals'}.`, go: () => startSession('race') },
    { name: 'Free roam', what: 'The whole city with its traffic, lights and people. No clock.', go: () => startSession('freeroam') },
    { name: 'Highway', what: `Three lanes full of traffic. The closer you pass, the more you score.${best > 0 ? ` Your best is ${thousands(best)}.` : ''}`, go: () => startSession('highway') },
    { name: 'Garage', what: `${car.maker} ${car.name}, ${TRANSMISSION[g.transmission].name.toLowerCase()} gearbox. Pick a car, a colour and how it shifts.`, go: openGarage },
    { name: 'Settings', what: 'Driving aids, weather, picture, sound and controls.', go: () => useUi.setState({ settings: true }) },
    ...(how === 'prompt' ? [{ name: 'Install', what: 'Puts the game on your home screen. It then starts full screen and without a network.', go: () => void install() }] : []),
    ...(how === 'share' ? [{ name: 'Install', what: 'In Safari, tap Share, then Add to Home Screen. The game then starts full screen and without a network.', go: () => undefined }] : []),
  ]
  const at = Math.min(chosen, items.length - 1)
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
      {device.killed && <p className="menu-note">The browser stopped the game last time, probably for lack of memory. The picture is now set to {QUALITY.find((x) => x.value === g.quality)!.label}.</p>}
      {news && <p className="menu-note">Your phone runs the game easily, so the picture is now set to Medium. You can change it in Settings.</p>}
      <p className="menu-sky mono">{clockTime(g.timeOfDay)}<span>{WEATHER_NAME[g.weather]}</span></p>
      <Hints items={pad ? [['D-pad', 'Choose'], ['A', 'Select']] : [['↑ ↓', 'Choose'], ['Enter', 'Select']]} />
    </div>
  )
}
