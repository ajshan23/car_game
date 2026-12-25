/**
 * The one frame loop. Subsystems register here instead of calling useFrame, so order is explicit.
 * Variable-rate phases get the clamped frame dt; `fixed` runs at FIXED_DT, zero or more times a frame.
 */
export const FIXED_DT = 1 / 120
const MAX_STEPS = 10

export const PHASES = ['input', 'ai', 'fixed', 'post', 'damage', 'npc', 'env', 'camera', 'world', 'audio', 'ui'] as const
export type LoopPhase = (typeof PHASES)[number]
type Fn = (dt: number, time: number) => void

const systems = new Map<LoopPhase, { fn: Fn; order: number }[]>(PHASES.map((p) => [p, []]))

export const clock = {
  /** simulated seconds, stops while paused */
  time: 0,
  /** wall seconds, keeps going while paused */
  real: 0,
  dt: 0,
  /** interpolation factor between the last two fixed steps */
  alpha: 0,
  /** 1 = normal; the crash camera and the finish use slow motion */
  scale: 1,
  /** time as good as stands still behind the black curtain while a map is being put up; nothing on screen or in the sound reacts to it */
  hold: 1,
  paused: false,
}
let acc = 0

export function registerSystem(phase: LoopPhase, fn: Fn, order = 0): () => void {
  const list = systems.get(phase)!
  const entry = { fn, order }
  list.push(entry)
  list.sort((a, b) => a.order - b.order)
  return () => { const i = list.indexOf(entry); if (i >= 0) list.splice(i, 1) }
}

/** One broken system must not take the whole game down with it: say so once and carry on. */
const reported = new Set<string>()
function report(phase: LoopPhase, e: unknown) {
  const text = `${phase}: ${e instanceof Error ? e.message : String(e)}`
  if (reported.has(text)) return
  reported.add(text)
  console.error('[loop]', phase, e)
}

function run(phase: LoopPhase, dt: number) {
  const list = systems.get(phase)!
  for (let i = 0; i < list.length; i++) {
    try { list[i].fn(dt, clock.time) } catch (e) { report(phase, e) }
  }
}

/** Phases that keep running while paused, with dt = 0. */
const WHILE_PAUSED = new Set<LoopPhase>(['input', 'camera', 'world', 'audio', 'ui'])

export function tick(rawDt: number) {
  const real = Math.min(rawDt, 0.1)
  clock.real += real
  const dt = clock.paused ? 0 : real * clock.scale * clock.hold
  clock.dt = dt
  clock.time += dt
  for (const p of PHASES) {
    if (clock.paused && !WHILE_PAUSED.has(p)) continue
    if (p === 'fixed') {
      acc += dt
      let n = 0
      while (acc >= FIXED_DT && n < MAX_STEPS) { run('fixed', FIXED_DT); acc -= FIXED_DT; n++ }
      if (n === MAX_STEPS) acc = 0
      clock.alpha = acc / FIXED_DT
    } else run(p, dt)
  }
}
