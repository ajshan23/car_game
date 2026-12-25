import { useEffect } from 'react'
import { useGame } from '@/core/store'
import type { GameMode } from '@/core/types'
import { Button, Hints } from '../controls'
import { endSession, restart, togglePause, useUi } from '../flow'
import { useLayer } from '../nav'

let fromSettings = false
/** Starting afresh, and leaving. */
const WORDS: Record<GameMode, [string, string]> = { race: ['Restart race', 'Leave race'], freeroam: ['Start over', 'Main menu'], highway: ['Start a new run', 'Main menu'] }

export function Pause() {
  const back = fromSettings
  useEffect(() => { fromSettings = false }, [])
  const ref = useLayer(() => togglePause(false)), [again, leave] = WORDS[useGame((s) => s.mode)], pad = useUi((s) => s.pad)
  return (
    <div className="screen pause" ref={ref} role="dialog" aria-label="Paused">
      <h2>Paused</h2>
      <nav className="menu-list">
        <Button first={!back} className="menu-item" onClick={() => togglePause(false)}>Continue</Button>
        <Button className="menu-item" onClick={restart}>{again}</Button>
        <Button first={back} className="menu-item" onClick={() => { fromSettings = true; useUi.setState({ settings: true }) }}>Settings</Button>
        <Button className="menu-item" onClick={endSession}>{leave}</Button>
      </nav>
      <Hints items={pad ? [['A', 'Select'], ['B', 'Continue']] : [['Enter', 'Select'], ['Esc', 'Continue']]} />
    </div>
  )
}
