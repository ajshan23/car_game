/**
 * Sound bench: /sandbox.html?s=audio&run=<scenario>. Drives the real mixer with scripted cars on an OfflineAudioContext,
 * draws the spectrogram and prints level, DC, click and CPU figures. Click the picture to hear it.
 */
import { useEffect, useRef, useState } from 'react'
import { Quaternion, Vector3 } from 'three'
import { Mixer } from '@/audio/AudioSystem'
import { Graph } from '@/audio/graph'
import { CARS } from '@/cars/specs'
import { events, type CollisionEvent } from '@/core/events'
import { clock } from '@/core/loop'
import { clamp } from '@/core/rng'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import type { CarId, VehicleState, WheelState } from '@/core/types'
import { createDamage } from '@/damage/state'
import { circuitAt, terrainHeight } from '@/world/layout'

const RATE = 48000, FRAME = 1 / 60

function makeCar(id: string, carId: CarId, kind: VehicleState['kind']): VehicleState {
  const spec = CARS[carId]
  const wheel = (): WheelState => ({ compression: 0.08, hubY: 0.34, steer: 0, camber: 0, spin: 0, omega: 0, load: (spec.mass * 9.81) / 4, slipRatio: 0, slipAngle: 0, slip: 0.2, onGround: true, surface: 'asphalt', cx: 0, cy: 0, cz: 0, tyreTemp: 80, brakeTemp: 200 })
  return {
    id, carId, kind, spec, paint: '#fff', position: new Vector3(), quaternion: new Quaternion(), velocity: new Vector3(), angularVelocity: new Vector3(), speed: 0, longG: 0, latG: 0, vertG: 1,
    controls: { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0, shift: 0, gearRequest: null, horn: false, headlights: false, indicator: 0 }, transmission: 'sequential',
    assists: { abs: true, tc: true, stability: true, autoClutch: true }, rpm: spec.engine.idle, gear: 1, shifting: 0, clutchLock: 1, engineOn: true, engineLoad: 0.05, boost: 0, limiter: false, absActive: false, tcActive: false,
    coolantTemp: 90, steerAngle: 0, wheels: [wheel(), wheel(), wheel(), wheel()], damage: createDamage(), airborne: false, upsideDown: false, fidelity: kind === 'traffic' ? 'simple' : 'full',
  }
}
/** Put a car on the circuit at arc length s with speed v; revs, gears and shift events follow from the gearing. */
function drive(c: VehicleState, s: number, v: number, throttle: number, dt: number, brake = 0) {
  const p = circuitAt(s), r = c.spec.wheels.radiusR, g = c.spec.gearbox, yaw = Math.atan2(p.tx, p.tz)
  c.position.set(p.x, terrainHeight(p.x, p.z), p.z); c.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)); c.velocity.set(p.tx * v, 0, p.tz * v); c.speed = v
  const rpmIn = (k: number) => (v / r) * g.ratios[k - 1] * g.final * 9.549
  const from = c.gear
  while (c.gear < g.ratios.length && rpmIn(c.gear) > c.spec.engine.redline * 0.985) c.gear++
  while (c.gear > 1 && rpmIn(c.gear - 1) < c.spec.engine.redline * 0.72) c.gear--
  c.rpm = Math.max(c.spec.engine.idle, rpmIn(c.gear)); c.controls.throttle = throttle; c.controls.brake = brake; c.engineLoad = throttle > 0.05 ? throttle : -0.35 * (c.rpm / c.spec.engine.redline)
  c.boost += ((c.spec.engine.turboLag ? throttle : 0) - c.boost) * (1 - Math.exp(-dt / 0.35))
  for (const w of c.wheels) w.omega = v / r
  if (c.gear !== from) events.emit('shift', { vehicleId: c.id, from, to: c.gear, missed: false })
}
/** Chase camera, or a fixed spot. */
function look(c: VehicleState, mode: 'chase' | 'cockpit' | 'fixed', at?: [number, number, number]) {
  const cam = runtime.camera, q = c.quaternion, fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y)
  if (mode === 'fixed' && at) { cam.position.set(...at); cam.velocity.set(0, 0, 0); cam.forward.set(c.position.x - at[0], 0, c.position.z - at[2]).normalize(); return }
  const back = mode === 'chase' ? 6 : 0.2
  cam.position.set(c.position.x - fx * back, c.position.y + (mode === 'chase' ? 2 : 1), c.position.z - fz * back); cam.forward.set(fx, 0, fz); cam.velocity.copy(c.velocity)
  useGame.setState({ cameraMode: mode === 'chase' ? 'chase' : 'cockpit' })
}
const hit = (c: VehicleState, o: Partial<CollisionEvent>) => events.emit('collision', { vehicleId: c.id, other: 'static', otherMaterial: 'concrete', x: c.position.x, y: 0.5, z: c.position.z, nx: 0, ny: 0, nz: 1, impulse: 20000, closing: 15, tangential: 0, tx: 1, ty: 0, tz: 0, energy: 150000, ...o })

interface Scenario { seconds: number; setup?: () => void; step: (t: number, dt: number) => void }
const spawn = (...cars: VehicleState[]) => { for (const c of cars) runtime.vehicles.set(c.id, c); return cars }
const once = () => { const done = new Set<string>(); return (k: string, when: boolean, fn: () => void) => { if (when && !done.has(k)) { done.add(k); fn() } } }

/** 0-1 s idle, pull through the gears to 7 s, lift and brake */
const pull = (carId: CarId, cam: 'chase' | 'cockpit'): Scenario => {
  const [c] = spawn(makeCar('p', carId, 'player')); let s = 0, v = 0
  return { seconds: 10, setup: () => { runtime.playerId = 'p'; useGame.setState({ phase: 'racing' }) }, step: (t, dt) => {
    const on = t > 1 && t < 7
    v = Math.max(0, v + (on ? 11 * Math.exp(-v / 45) : t >= 7 ? -9 : 0) * dt); s += v * dt
    drive(c, s, v, on ? 1 : 0, dt, t > 8 ? 0.6 : 0); look(c, cam)
  } }
}
const SCENARIOS: Record<string, () => Scenario> = {
  v8: () => pull('meridian', 'chase'), v12: () => pull('fulgor', 'chase'), f6: () => pull('stahl', 'chase'), cockpit: () => pull('fulgor', 'cockpit'),
  /** a rival passes a fixed microphone at 70 m/s, then traffic at 14 m/s */
  flyby: () => {
    const [a, b] = spawn(makeCar('r', 'stahl', 'rival'), makeCar('t', 'bus', 'traffic'))
    return { seconds: 8, setup: () => { useGame.setState({ phase: 'racing', cameraMode: 'free' }); runtime.playerId = '' }, step: (t, dt) => {
      a.gear = 6; drive(a, 30 + t * 70, 70, 1, dt); drive(b, 330 + (t - 6) * 14, 14, 0.4, dt); const p = circuitAt(240); look(a, 'fixed', [p.x + p.tz * 7, 1.5, p.z - p.tx * 7])
    } }
  },
  crash: () => {
    const [c] = spawn(makeCar('p', 'meridian', 'player')); const at = once(); let s = 0, v = 38
    return { seconds: 9, setup: () => { runtime.playerId = 'p'; useGame.setState({ phase: 'racing' }) }, step: (t, dt) => {
      if (t > 1) v = Math.max(3, v - 30 * dt * (t < 1.6 ? 1 : 0.2)); s += v * dt; drive(c, s, v, t < 1 ? 1 : 0, dt); look(c, 'chase')
      at('a', t > 1, () => { hit(c, { energy: 420000, closing: 26 }); events.emit('glass:break', { vehicleId: 'p', part: 'Glass_Windshield', x: c.position.x, y: 1, z: c.position.z }) })
      if (t > 1.7 && t < 3) hit(c, { energy: 900, closing: 0.6, impulse: 1600, tangential: 22 })
      at('b', t > 3.4, () => hit(c, { energy: 60000, closing: 9, otherMaterial: 'metal' })); at('c', t > 5, () => events.emit('prop:hit', { id: 1, kind: 'bin', x: c.position.x, y: 0.5, z: c.position.z, impulse: 900 }))
      at('d', t > 6, () => events.emit('tyre:blow', { vehicleId: 'p', wheel: 1 })); at('e', t > 7, () => hit(c, { energy: 900, closing: 1.5 }))
      for (const w of c.wheels) w.slip = t > 1 && t < 3 ? 2 : 0.2
      for (const w of c.wheels) w.slipAngle = t > 1 && t < 3 ? 0.4 : 0
    } }
  },
  /** everything at once, every fader at maximum */
  worst: () => {
    const cars = spawn(makeCar('p', 'fulgor', 'player'), ...(['meridian', 'stahl', 'fulgor', 'meridian', 'stahl'] as const).map((k, i) => makeCar('r' + i, k, 'rival')), ...(['bus', 'sedan', 'van', 'taxi', 'suv', 'sedan', 'bus'] as const).map((k, i) => makeCar('t' + i, k, 'traffic')))
    const at = once()
    return { seconds: 8, setup: () => { runtime.playerId = 'p'; useGame.setState({ phase: 'racing', volume: { master: 1, engine: 1, effects: 1, ambience: 1, music: 1 } }); Object.assign(runtime.env, { rain: 1, wetness: 0.3 }) }, step: (t, dt) => {
      cars.forEach((c, i) => { drive(c, 1400 + (t * 60) + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 5, 60, 1, dt); c.limiter = i === 0 && t > 3 && t < 5; for (const w of c.wheels) { w.slip = 2; w.slipAngle = 0.3 } }); look(cars[0], 'chase')
      for (let k = 1; k < 8; k++) at('h' + k, t > k * 0.9, () => { cars.slice(0, 6).forEach((c, i) => hit(c, { energy: 600000, closing: 30, tangential: 30, otherMaterial: i % 2 ? 'metal' : 'concrete' })); events.emit('crowd:react', { x: cars[0].position.x, z: cars[0].position.z, kind: 'cheer', level: 1 }) })
      at('l', t > 2, () => events.emit('lightning', { distance: 60, intensity: 1 })); at('w', t > 4, () => events.emit('race:finish', { vehicleId: 'p', position: 1 }))
    } }
  },
  /** traffic, weather, places: camera glides from downtown to the sea wall to the park */
  city: () => {
    const cars = spawn(...(['taxi', 'bus', 'sedan', 'van'] as const).map((k, i) => makeCar('t' + i, k, 'traffic')))
    const spots: [number, number, number][] = [[175, 1.7, 165], [40, 1.7, 435], [40, 1.7, -130]]; const at = once()
    return { seconds: 15, setup: () => { runtime.playerId = ''; useGame.setState({ phase: 'roaming', cameraMode: 'free' }) }, step: (t, dt) => {
      cars.forEach((c, i) => { drive(c, 0, 9, 0.3, dt); c.position.set(175 - 40 + ((t * 9 + i * 22) % 90), 0, 90 + i * 2) })
      const p = spots[Math.min(2, Math.floor(t / 5))]; runtime.camera.position.set(...p); runtime.camera.forward.set(1, 0, 0); runtime.camera.velocity.set(0, 0, 0)
      at('n', t > 1.5, () => events.emit('npc:horn', { x: cars[0].position.x, y: 0, z: cars[0].position.z, vehicleId: 't0' })); at('s', t > 3, () => events.emit('npc:nearmiss', { x: 172, y: 0, z: 160, speed: 20 })); at('y', t > 4, () => events.emit('npc:scream', { x: 180, y: 0, z: 168 }))
    } }
  },
  /** the start line: countdown, go, cheer, gasp, stingers */
  start: () => {
    const [c, r] = spawn(makeCar('p', 'stahl', 'player'), makeCar('r', 'meridian', 'rival')); const at = once(); let v = 0, s = -8
    return { seconds: 12, setup: () => { runtime.playerId = 'p'; useGame.setState({ phase: 'grid' }) }, step: (t, dt) => {
      if (t > 4) { v = Math.min(60, v + 9 * dt); s += v * dt }
      drive(c, s, v, t > 4 ? 1 : 0, dt); drive(r, s - 8, v, t > 4 ? 1 : 0, dt); if (t > 2.5 && t < 4) { c.rpm = 5500 + 800 * Math.sin(t * 9); c.controls.throttle = 0.6; c.engineLoad = 0.3 } look(c, 'chase')
      for (let n = 3; n > 0; n--) at('n' + n, t > 4 - n, () => events.emit('race:countdown', { n })); at('go', t > 4, () => { useGame.setState({ phase: 'racing' }); events.emit('race:go', {}) })
      at('g', t > 7, () => events.emit('crowd:react', { x: 80, z: 407, kind: 'gasp', level: 1 })); at('f', t > 9, () => events.emit('race:lap', { vehicleId: 'p', lap: 2, time: 80, best: true }))
    } }
  },
  /** crash camera: a hit at 1 s, time slowed to a fifth until 3 s, pause at 5 s, resume at 6.5 s */
  slow: () => {
    const [c] = spawn(makeCar('p', 'stahl', 'player')); const at = once(); let s = 0
    return { seconds: 8, setup: () => { runtime.playerId = 'p'; useGame.setState({ phase: 'racing' }) }, step: (t, dt) => {
      clock.scale = t < 1 ? 1 : t < 3 ? 0.2 : Math.min(1, 0.2 + (t - 3)); clock.paused = t > 5 && t < 6.5
      if (!clock.paused) s += 50 * dt * clock.scale
      drive(c, s, 50, 1, dt); look(c, 'chase'); at('a', t > 1, () => hit(c, { energy: 300000, closing: 22 }))
    } }
  },
  /** engine off, nobody driving, menu music down: must be all but silent */
  idle: () => ({ seconds: 4, setup: () => { runtime.playerId = ''; useGame.setState({ phase: 'menu', volume: { master: 1, engine: 1, effects: 1, ambience: 0, music: 0 } }) }, step: () => { runtime.camera.position.set(0, 40, 200) } }),
}

async function render(name: string) {
  runtime.vehicles.clear(); Object.assign(runtime.env, { rain: 0, wetness: 0 }); clock.paused = false; clock.scale = 1
  useGame.setState({ volume: { master: 0.8, engine: 0.9, effects: 0.9, ambience: 0.7, music: 0.5 } })
  const sc = SCENARIOS[name](); sc.setup?.()
  const ctx = new OfflineAudioContext(2, sc.seconds * RATE, RATE), mixer = new Mixer(await Graph.create(ctx))
  let mainMs = 0, frames = 0, audioMs = 0, resumed = performance.now()
  const frame = async () => {
    audioMs += performance.now() - resumed
    const t = ctx.currentTime
    clock.real += FRAME; clock.time += FRAME; clock.dt = FRAME
    sc.step(t, FRAME); const t1 = performance.now(); mixer.frame(FRAME); mainMs += performance.now() - t1; frames++
    const next = Math.ceil(((t + FRAME) * RATE) / 128) * 128 / RATE
    if (next < sc.seconds) void ctx.suspend(next).then(frame)
    // let port messages reach the worklets before time moves on
    await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0) })
    resumed = performance.now(); void ctx.resume()
  }
  void ctx.suspend(0).then(frame)
  const buf = await ctx.startRendering(); mixer.dispose()
  const l = buf.getChannelData(0), r = buf.getChannelData(1)
  let peak = 0, sq = 0, dc = 0, step = 0, bad = 0
  for (let i = 1; i < l.length; i++) { const a = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (!(a <= 4)) bad++; if (a > peak) peak = a; sq += l[i] * l[i]; dc += l[i]; const d = Math.abs(l[i] - l[i - 1]); if (d > step) step = d }
  const db = (v: number) => +(20 * Math.log10(v + 1e-9)).toFixed(1)
  return { buf, stats: { name, peak: db(peak), rms: db(Math.sqrt(sq / l.length)), dc: +(dc / l.length).toExponential(1), step: +step.toFixed(3), bad, audioCpu: `${((audioMs / 10 / sc.seconds)).toFixed(1)}%`, mainMsPerFrame: +(mainMs / frames).toFixed(3) } }
}

/** Same scenario against a real-time context, looped, so a profiler can read the true cost of the audio thread. */
async function live(name: string, seconds: number) {
  runtime.vehicles.clear()
  const sc = SCENARIOS[name](); sc.setup?.()
  const ctx = new AudioContext(), mixer = new Mixer(await Graph.create(ctx)); await ctx.resume()
  const t0 = performance.now()
  let last = t0
  await new Promise<void>((done) => {
    const id = setInterval(() => { const n = performance.now(), dt = Math.min(0.05, (n - last) / 1000), t = (n - t0) / 1000; last = n; clock.real += dt; clock.time += dt; clock.dt = dt; sc.step(t % sc.seconds, dt); mixer.frame(dt); if (t > seconds) { clearInterval(id); done() } }, 16)
  })
  mixer.dispose(); await ctx.close()
}

function wav(buf: AudioBuffer): string {
  const l = buf.getChannelData(0), r = buf.getChannelData(1), o = new Int16Array(l.length * 2)
  for (let i = 0; i < l.length; i++) { o[i * 2] = clamp(l[i], -1, 1) * 32767; o[i * 2 + 1] = clamp(r[i], -1, 1) * 32767 }
  const b = new Uint8Array(o.buffer); let s = ''
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768))
  return btoa(s)
}

/** log-frequency spectrogram, 40 Hz to 16 kHz, with the waveform underneath */
function draw(cv: HTMLCanvasElement, x: Float32Array) {
  const W = cv.width, H = cv.height - 70, N = 4096, g = cv.getContext('2d')!, img = g.createImageData(W, H), re = new Float64Array(N), im = new Float64Array(N)
  const fft = () => {
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a } }
    im.fill(0)
    for (let l = 2; l <= N; l <<= 1) for (let k = 0; k < l / 2; k++) { const a = (-2 * Math.PI * k) / l, c = Math.cos(a), s = Math.sin(a); for (let i = k; i < N; i += l) { const q = i + l / 2, xr = re[q] * c - im[q] * s, xi = re[q] * s + im[q] * c; re[q] = re[i] - xr; im[q] = im[i] - xi; re[i] += xr; im[i] += xi } }
  }
  g.fillStyle = '#000'; g.fillRect(0, 0, W, cv.height)
  for (let c = 0; c < W; c++) {
    const at = Math.round((c / W) * x.length - N / 2)
    for (let i = 0; i < N; i++) re[i] = (x[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
    fft()
    for (let y = 0; y < H; y++) {
      const f = (u: number) => (40 * Math.pow(400, u) * N) / RATE, a = f(1 - (y + 1) / H), b = Math.max(a + 1, f(1 - y / H)); let m = 0
      for (let i = Math.floor(a); i < b; i++) m = Math.max(m, Math.hypot(re[i], im[i]))
      const v = clamp((20 * Math.log10((m * 4) / N + 1e-9) + 95) / 80, 0, 1), o = (y * W + c) * 4
      img.data[o] = 255 * clamp(v * 2.2 - 0.25, 0, 1); img.data[o + 1] = 255 * clamp(v * 2 - 0.95, 0, 1); img.data[o + 2] = 255 * clamp(Math.sin(v * Math.PI * 1.1) * 0.6, 0, 1); img.data[o + 3] = 255
    }
  }
  g.putImageData(img, 0, 0); g.font = '11px monospace'
  for (const f of [100, 200, 500, 1000, 2000, 5000, 10000]) { const y = H * (1 - Math.log(f / 40) / Math.log(400)); g.fillStyle = '#ffffff55'; g.fillRect(0, y, W, 1); g.fillStyle = '#fff'; g.fillText(String(f), 2, y - 2) }
  g.fillStyle = '#5ac8ff'
  for (let c = 0; c < W; c++) { let lo = 0, hi = 0; for (let i = Math.floor((c / W) * x.length); i < ((c + 1) / W) * x.length; i++) { lo = Math.min(lo, x[i]); hi = Math.max(hi, x[i]) } g.fillRect(c, H + 35 - hi * 34, 1, (hi - lo) * 34 + 1) }
}

export default function AudioBench() {
  const names = (new URLSearchParams(location.search).get('run') ?? 'v8,v12,f6').split(',')
  const refs = useRef<(HTMLCanvasElement | null)[]>([]), [out, setOut] = useState<string[]>([])
  useEffect(() => {
    const bufs: AudioBuffer[] = []
    Object.assign(window, { __bench: { render, live, wav, scenarios: Object.keys(SCENARIOS), bufs } })
    void (async () => {
      for (const [i, n] of names.entries()) { const { buf, stats } = await render(n); bufs[i] = buf; draw(refs.current[i]!, buf.getChannelData(0)); console.log('# ' + JSON.stringify(stats)); setOut((o) => [...o, JSON.stringify(stats)]) }
      ;(window as any).__ready = true
    })()
  }, [])
  const play = async (i: number) => { const b = (window as any).__bench.bufs[i]; if (!b) return; const c = new AudioContext(), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start() }
  return <div style={{ color: '#cde', font: '12px monospace', height: '100%', overflow: 'auto' }}>{names.map((n, i) => <div key={n}><canvas ref={(e) => { refs.current[i] = e }} width={1580} height={Math.floor(860 / names.length) - 20} onClick={() => play(i)} /><div>{out[i] ?? `${n}: rendering`}</div></div>)}</div>
}
