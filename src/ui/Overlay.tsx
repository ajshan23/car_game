import '@fontsource-variable/archivo/wdth.css'
import '@fontsource/b612-mono/latin-400.css'
import '@fontsource/b612-mono/latin-700.css'
import './overlay.css'
import './touch/touch.css'
import { useEffect } from 'react'
import { touch } from '@/core/device'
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
import { Thumbs } from './touch/Thumbs'
import { Turn, useUpright } from './touch/Turn'

// on the root element, because the size of one rem depends on it too
if (touch) document.documentElement.dataset.touch = ''

export function Overlay() {
  const phase = useGame((s) => s.phase), paused = useGame((s) => s.paused), curtain = useUi((s) => s.curtain), waiting = useUi((s) => s.waiting), settings = useUi((s) => s.settings), upright = useUpright(phase)
  useEffect(() => {
    const offs = [registerSystem('ui', watchFlow, -10), registerPad(() => togglePause(), () => { playIntroIfWaiting(); skipIntro() })]
    // leaving the tab must not mean coming back to a wreck
    const hide = () => { if (document.hidden && !isTestRun && driving()) togglePause(true) }
    document.addEventListener('visibilitychange', hide)
    return () => { offs.forEach((off) => off()); document.removeEventListener('visibilitychange', hide) }
  }, [])
  // Safari zooms on a pinch whatever the style sheet says, and a long press opens a menu
  useEffect(() => {
    if (!touch) return
    const no = (e: Event) => e.preventDefault(), kinds = ['gesturestart', 'contextmenu']
    kinds.forEach((k) => document.addEventListener(k, no))
    return () => kinds.forEach((k) => document.removeEventListener(k, no))
  }, [])
  // the pause key also works from inside the settings
  useEffect(() => { if (!paused && driving(phase)) useUi.setState({ settings: false }) }, [paused, phase])
  return (
    <div className="apex" data-phase={phase} data-paused={paused || undefined}>
      {driving(phase) && <Hud />}
      {touch && !paused && !upright && driving(phase) && phase !== 'finished' && <Thumbs />}
      {phase === 'boot' && <Loading />}
      {phase === 'intro' && <Title />}
      {phase === 'menu' && !settings && <Menu />}
      {phase === 'garage' && <Garage />}
      {phase === 'finished' && <Results />}
      {paused && driving(phase) && !settings && !upright && <Pause />}
      {settings && <Settings />}
      <div className="curtain" data-on={curtain || undefined}>{waiting && <p role="status">Getting the road ready</p>}</div>
      {upright && <Turn />}
    </div>
  )
}
const playIntroIfWaiting = () => { if (useUi.getState().ready) playIntro() }
