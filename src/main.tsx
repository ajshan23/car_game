import { createRoot } from 'react-dom/client'
import { Game } from './Game'
import { Overlay } from './ui/Overlay'
import './debug'

createRoot(document.getElementById('root')!).render(<><Game /><Overlay /></>)
