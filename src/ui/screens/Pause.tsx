import { useEffect } from 'react'
import { useGame } from '@/core/store'
import { Button, Hints } from '../controls'
import { endSession, restart, togglePause, useUi } from '../flow'
import { useLayer } from '../nav'

let fromSettings = false

export function Pause() {
  const back = fromSettings
  useEffect(() => { fromSettings = false }, [])
  const ref = useLayer(() => togglePause(false)), race = useGame((s) => s.mode === 'race'), pad = useUi((s) => s.pad)
  return (
    <div className="screen pause" ref={ref} role="dialog" aria-label="Paused">
      <h2>Paused</h2>
      <nav className="menu-list">
        <Button first={!back} className="menu-item" onClick={() => togglePause(false)}>Continue</Button>
        <Button className="menu-item" onClick={restart}>{race ? 'Restart race' : 'Start over'}</Button>
        <Button first={back} className="menu-item" onClick={() => { fromSettings = true; useUi.setState({ settings: true }) }}>Settings</Button>
        <Button className="menu-item" onClick={endSession}>{race ? 'Leave race' : 'Main menu'}</Button>
      </nav>
      <Hints items={pad ? [['A', 'Select'], ['B', 'Continue']] : [['Enter', 'Select'], ['Esc', 'Continue']]} />
    </div>
  )
}
