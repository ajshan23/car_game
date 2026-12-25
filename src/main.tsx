import { createRoot } from 'react-dom/client'
import { Game } from './Game'
import { startPwa } from './pwa'
import { Overlay } from './ui/Overlay'
import { Problem, Safety, canDraw, problem } from './ui/problem'
import './debug'

const able = canDraw()
if (!able) problem('webgl')
createRoot(document.getElementById('root')!).render(<>{able && <Safety><Game /><Overlay /></Safety>}<Problem /></>)
startPwa()
