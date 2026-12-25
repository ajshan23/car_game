import { create } from 'zustand'
import { reducedMotion } from '@/camera/view'
import { cinema } from '@/cinematic/cinema'
import { BACKDROP, BACKDROP_STILL, INTRO, INTRO_STILL, type Cue } from '@/cinematic/shots'
import { clearStage, cueHeadlights, cueEngine, cueRev, heroCar, lapCar, stageHero, stageLapper } from '@/cinematic/stage'
import { events } from '@/core/events'
import { device } from '@/core/device'
import { clock } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { GameMode } from '@/core/types'
import { physics } from '@/physics/index'
import { immerse } from '@/pwa'
import { setWeather } from '@/sky/weather'
import { CIRCUIT_LENGTH } from '@/world/layout'
import { flags } from './flags'
import { borrowSky, returnSky } from './settings'

/** What the overlay shows on top of the phase. Everything that changes `phase` before a session lives in this file. */
interface UiState { ready: boolean; curtain: boolean; title: boolean; settings: boolean; pad: boolean }
export const useUi = create<UiState>(() => ({ ready: false, curtain: false, title: false, settings: false, pad: false }))
const ui = (p: Partial<UiState>) => useUi.setState(p)
const phase = () => useGame.getState().phase
export const DAWN = 6.35

const CURTAIN_MS = 260
let busy = false
/** Dip to black around a hard change, so nothing is seen popping in. */
function through(fn: () => void) {
  if (busy) return
  busy = true
  ui({ curtain: true })
  setTimeout(() => { fn(); setTimeout(() => { ui({ curtain: false }); busy = false }, 260) }, CURTAIN_MS)
}

function onCue(c: Cue) {
  if (c === 'headlights') cueHeadlights(true)
  else if (c === 'ignite') cueEngine(true)
  else if (c === 'rev') cueRev(clock.real)
  else if (c === 'title') ui({ title: true })
  else if (c === 'lapper:park') { cueEngine(false); cueHeadlights(false); stageLapper(1905, 26) }
  else stageLapper(CIRCUIT_LENGTH - 158, 60)
}

export function playIntro() {
  if (phase() !== 'boot') return
  through(() => {
    borrowSky(DAWN, 'golden')
    const g = useGame.getState()
    stageHero(g.carId, g.paint)
    g.set({ phase: 'intro' })
    cinema.play(reducedMotion() ? INTRO_STILL : INTRO, { onCue, onEnd: () => enterMenu(9) })
  })
}
export const skipIntro = () => { if (phase() === 'intro' && !busy) through(() => enterMenu()) }

export function enterMenu(settle = 0) {
  returnSky(settle)
  const g = useGame.getState()
  g.set({ phase: 'menu', paused: false })
  ui({ title: false, settings: false })
  stageHero(g.carId, g.paint)
  cueEngine(false); cueHeadlights(true)
  if (!lapCar()) stageLapper(900, 30)
  cinema.play(reducedMotion() ? BACKDROP_STILL : BACKDROP)
  markReady()
}
export function openGarage() { through(() => { cinema.stop(); useGame.getState().set({ phase: 'garage' }) }) }
export function leaveGarage() { through(() => enterMenu()) }

export function startSession(mode: GameMode) {
  if (device.touch) immerse()
  through(() => begin(mode))
}
function begin(mode: GameMode) {
  cinema.stop(); clearStage(); returnSky(0)
  clock.scale = 1
  const g = useGame.getState()
  g.set({ mode, paused: false, cameraMode: g.cameraMode === 'orbit' ? 'chase' : g.cameraMode })
  ui({ settings: false, title: false })
  // start at the chosen hour and weather, even if the menu's sky was still on its way there
  setWeather(g.weather, 0)
  events.emit('session:start', { mode, carId: g.carId, paint: g.paint })
}
export function endSession() {
  through(() => {
    clock.scale = 1
    useGame.getState().set({ paused: false })
    events.emit('session:end', {})
    enterMenu()
  })
}
/** A few empty frames between the two sessions let every system drop the old, dented cars before the new ones arrive. */
let between = false
export function restart() {
  through(() => {
    clock.scale = 1; between = true
    const { mode, set } = useGame.getState()
    set({ paused: false })
    events.emit('session:end', {})
    setTimeout(() => { between = false; begin(mode) }, 90)
  })
}
export const driving = (p = phase()) => p === 'grid' || p === 'racing' || p === 'roaming' || p === 'finished'
export function togglePause(on = !useGame.getState().paused) {
  const p = phase()
  if (!on || p === 'racing' || p === 'roaming' || p === 'grid') { useGame.getState().set({ paused: on }); if (!on) ui({ settings: false }) }
}

function markReady() { if (!useUi.getState().ready) ui({ ready: true }); (window as unknown as { __ready: boolean }).__ready = true }

/* Loading is over when everything asked for so far has arrived and nothing new has been asked for in a while. */
let calm = 0, booted = false, lastReal = 0
export const boot = { progress: 0, done: false }
/** Phase 'ui', every frame. */
export function watchFlow() {
  const real = clock.real - lastReal
  lastReal = clock.real
  const g = useGame.getState()
  if (!booted) {
    calm = g.progress >= 1 && physics.ready ? calm + real : 0
    // more files are queued while others finish, so the raw figure jumps back; never show that
    boot.progress = Math.max(boot.progress, Math.min(g.progress, calm > 0 ? 1 : 0.98) * Math.min(1, clock.real / 1.5))
    if (calm > 0.9) {
      booted = boot.done = true
      if (flags.go) begin(flags.go)
      else if (flags.skip) enterMenu()
      else ui({ ready: true })
    }
    return
  }
  // The race system clears every vehicle when a session ends; put the display cars back whenever they are missing.
  if (!between && (g.phase === 'menu' || g.phase === 'garage' || g.phase === 'intro') && physics.ready) {
    const h = heroCar()
    if (!h || h.carId !== g.carId || h.paint !== g.paint) stageHero(g.carId, g.paint)
    if (!lapCar() && g.phase === 'menu') stageLapper(900, 30)
  }
  if (driving(g.phase) && runtime.player && g.progress >= 1) markReady()
}
events.on('session:start', clearStage)
