import { useEffect } from 'react'
import { budget } from '@/core/budget'
import { clock, registerSystem } from '@/core/loop'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { Graph } from './graph'
import { ear, updateEar } from './listener'
import { OneShots } from './oneshots'
import { Scene } from './scene'
import { VoicePool } from './voices'

/** The whole mix on one context. Built for an AudioContext in the game and for an OfflineAudioContext in the bench. */
export class Mixer {
  readonly graph: Graph
  readonly voices: VoicePool
  readonly shots: OneShots
  readonly scene: Scene
  private lastReal = clock.real
  constructor(graph: Graph) {
    this.graph = graph
    this.voices = new VoicePool(graph, budget().voices, budget().trafficVoices)
    this.shots = new OneShots(graph, this.voices)
    this.scene = new Scene(graph)
  }
  frame(dt: number) {
    const g = this.graph, { volume: v } = useGame.getState(), real = Math.min(0.1, clock.real - this.lastReal)
    this.lastReal = clock.real
    updateEar(dt || real, runtime.player)
    // squared faders: equal steps on a slider sound like equal steps
    const live = clock.paused ? 0 : 1
    g.volume.to(v.master * v.master)
    g.engine.gain.to(1.05 * v.engine * v.engine * live); g.effects.gain.to(1.3 * v.effects * v.effects * live); g.ambience.gain.to(v.ambience * v.ambience * live)
    // music carries the menus and stays under the engines once driving
    g.music.gain.to(v.music * (this.scene.driving ? 0.55 : 1.8) * (clock.paused ? 0.7 : 1)); g.ui.gain.to(0.7 * v.effects * v.effects)
    // slow motion lowers the pitch in the synths and closes the treble here
    const slow = clock.scale >= 1 ? 20000 : 900 * Math.pow(22, clock.scale)
    g.engine.tone.to(slow); g.effects.tone.to(Math.min(20000, slow * 1.6)); g.ambience.tone.to(slow)
    const c = ear.cabin
    for (let i = 0; i < 3; i++) { g.outside.cutoff[i].to(20000 * Math.pow(0.06, c)); g.outside.gain[i].to(1 - 0.45 * c) }
    if (!clock.paused) { this.voices.update(dt, this.scene.surroundings); this.shots.update() }
    this.scene.update(dt, real)
  }
  dispose() { this.shots.dispose(); this.scene.dispose() }
}

let ctx: AudioContext | null = null, mixer: Mixer | null = null, starting: Promise<void> | null = null, mounted = false

export const audio = {
  /** Start or wake the sound. Must first be called from a user gesture; later calls are cheap. */
  async resume(): Promise<void> {
    // worklets exist on https and localhost only; elsewhere the game is played without sound
    if (!mounted || !window.isSecureContext) return
    if (!ctx) { ctx = new AudioContext({ latencyHint: useGame.getState().quality === 'low' ? 'balanced' : 'interactive' }) }
    const c = ctx
    starting ??= Graph.create(c).then((g) => { if (ctx === c) mixer = new Mixer(g) }).catch((e) => { starting = null; console.error('[audio] could not start', e) })
    if (c.state !== 'running' && !document.hidden) await c.resume()
    await starting
  },
  get context() { return ctx },
  get mixer() { return mixer },
  get running() { return ctx?.state === 'running' && mixer !== null },
}
const GESTURES = ['pointerdown', 'keydown', 'touchend'] as const

export function AudioSystem() {
  useEffect(() => {
    mounted = true
    const wake = () => { if (ctx?.state !== 'running') void audio.resume() }
    // a hidden tab stops the frame loop, so its engines would drone on one note
    const visibility = () => { if (!ctx || !mixer) return; if (document.hidden) void ctx.suspend(); else void ctx.resume() }
    for (const g of GESTURES) window.addEventListener(g, wake, { capture: true, passive: true })
    document.addEventListener('visibilitychange', visibility)
    if (navigator.userActivation?.hasBeenActive) void audio.resume()
    const off = registerSystem('audio', (dt) => { if (mixer && ctx?.state === 'running') mixer.frame(dt) })
    return () => {
      mounted = false; off()
      for (const g of GESTURES) window.removeEventListener(g, wake, { capture: true })
      document.removeEventListener('visibilitychange', visibility)
      mixer?.dispose(); void ctx?.close(); ctx = null; mixer = null; starting = null
    }
  }, [])
  return null
}
