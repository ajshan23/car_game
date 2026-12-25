import '@fontsource-variable/archivo/wdth.css'
import '@fontsource/b612-mono/latin-400.css'
import '@fontsource/b612-mono/latin-700.css'
import './overlay.css'
import { useEffect } from 'react'
import { registerSystem } from '@/core/loop'
import { useGame } from '@/core/store'
import { driving, playIntro, skipIntro, togglePause, useUi, watchFlow } from './flow'
import { isTestRun } from './flags'
import { Hud } from './hud/Hud'
import { registerPad } from './nav'
import { Garage } from './screens/Garage'
import { Loading } from './screens/Loading'
import { Menu } from './screens/Menu'
import { Pause } from './screens/Pause'
import { Results } from './screens/Results'
import { Settings } from './screens/Settings'
import { Title } from './screens/Title'

export function Overlay() {
  const phase = useGame((s) => s.phase), paused = useGame((s) => s.paused), curtain = useUi((s) => s.curtain), settings = useUi((s) => s.settings)
  useEffect(() => {
    const offs = [registerSystem('ui', watchFlow, -10), registerPad(() => togglePause(), () => { playIntroIfWaiting(); skipIntro() })]
    // leaving the tab must not mean coming back to a wreck
    const hide = () => { if (document.hidden && !isTestRun && driving()) togglePause(true) }
    document.addEventListener('visibilitychange', hide)
    return () => { offs.forEach((off) => off()); document.removeEventListener('visibilitychange', hide) }
  }, [])
  // the pause key also works from inside the settings
  useEffect(() => { if (!paused && driving(phase)) useUi.setState({ settings: false }) }, [paused, phase])
  return (
    <div className="apex" data-phase={phase} data-paused={paused || undefined}>
      {driving(phase) && <Hud />}
      {phase === 'boot' && <Loading />}
      {phase === 'intro' && <Title />}
      {phase === 'menu' && !settings && <Menu />}
      {phase === 'garage' && <Garage />}
      {phase === 'finished' && <Results />}
      {paused && driving(phase) && !settings && <Pause />}
      {settings && <Settings />}
      <div className="curtain" data-on={curtain || undefined} />
    </div>
  )
}
const playIntroIfWaiting = () => { if (useUi.getState().ready) playIntro() }
