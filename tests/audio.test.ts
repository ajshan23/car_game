import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { crashLevel, distanceGain, dopplerRatio, impulseResponse, rayWall, Surroundings } from '@/audio/acoustics'
import { PROFILES, type EngineProfile } from '@/audio/profiles'
import { mulberry32 } from '@/core/rng'

const FS = 48000
type Out = Float32Array[][]
interface Proc { process(i: unknown[], o: Out, p: Record<string, Float32Array>): boolean; port: { onmessage: ((e: { data: unknown }) => void) | null } }
const registry = new Map<string, any>()

/** Runs a worklet processor outside a browser and returns every output, mixed to one channel. */
class Rig {
  private p: Proc
  private q: Record<string, Float32Array> = {}
  private channels: number[]
  constructor(name: string, channels: number[], processorOptions: object = {}) {
    const C = registry.get(name)
    this.channels = channels; this.p = new C({ processorOptions, numberOfOutputs: channels.length })
    for (const d of C.parameterDescriptors ?? []) this.q[d.name] = new Float32Array([d.defaultValue])
  }
  set(o: Record<string, number>) { for (const k in o) this.q[k][0] = o[k]; return this }
  send(data: unknown) { this.p.port.onmessage!({ data }) }
  render(seconds: number, step?: (t: number) => void, inputs: Float32Array[][] = []): Float32Array[] {
    const n = Math.floor((seconds * FS) / 128) * 128, out = this.channels.map(() => new Float32Array(n)), block = this.channels.map((c) => Array.from({ length: c }, () => new Float32Array(128)))
    for (let i = 0; i < n; i += 128) {
      step?.(i / FS)
      for (const o of block) for (const c of o) c.fill(0)
      this.p.process(inputs.map((x) => x.map((c) => c.subarray(i, i + 128))), block, this.q)
      block.forEach((o, k) => { for (const c of o) for (let j = 0; j < 128; j++) out[k][i + j] += c[j] / o.length })
    }
    return out
  }
}
const level = (x: Float32Array, a = 0, b = x.length / FS) => { let s = 0; const i0 = Math.floor(a * FS), i1 = Math.floor(b * FS); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return Math.sqrt(s / (i1 - i0)) }
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
const mean = (x: Float32Array) => x.reduce((m, v) => m + v, 0) / x.length
/** amplitude at one frequency (Hann window) */
const tone = (x: Float32Array, hz: number, at = 0.5, seconds = 1) => {
  const n = Math.floor(seconds * FS), o = Math.floor(at * FS); let c = 0, s = 0
  for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n), a = (2 * Math.PI * hz * i) / FS; c += x[o + i] * w * Math.cos(a); s += x[o + i] * w * Math.sin(a) }
  return (4 * Math.hypot(c, s)) / n
}
const engine = (profile: EngineProfile, rpm: number, load = 1) => new Rig('engine', [2, 1, 1], { profile, seed: 5 }).set({ active: 1, run: 1, rpm, load, throttle: Math.max(0, load) })

beforeAll(async () => {
  Object.assign(globalThis, { sampleRate: FS, registerProcessor: (n: string, c: unknown) => registry.set(n, c), AudioWorkletProcessor: class { port = { onmessage: null, postMessage() {} } } })
  for (const f of ['engine', 'tyres', 'fx', 'ambience', 'music', 'master']) await import(/* @vite-ignore */ pathToFileURL(resolve('public/worklets', `${f}.js`)).href)
})

describe('engine synthesis', () => {
  it.each([['v8tt', 6000], ['v12', 8000], ['f6', 7200], ['i4', 3000], ['i6d', 1600]] as const)('%s sounds its firing frequency, rpm × cylinders / 120', (id, rpm) => {
    const p = PROFILES[id], [x] = engine(p, rpm).render(1.6), f = (rpm * p.cyl) / 120
    const fire = tone(x, f)
    // between the engine orders there must be only noise, far below the note
    expect(fire).toBeGreaterThan(8 * tone(x, f * (1 + 0.25 / p.cyl)))
    expect(tone(x, 2 * f)).toBeGreaterThan(4 * tone(x, 2 * f * (1 + 0.125 / p.cyl)))
  })
  it('gives the V8 half orders the V12 does not have', () => {
    const half = (id: 'v8tt' | 'v12') => { const p = PROFILES[id], [x] = engine(p, 5000).render(1.6), f = (5000 * p.cyl) / 120; let s = 0; for (let k = 1; k < p.cyl; k++) s += tone(x, (f * k) / p.cyl); return s / tone(x, f) }
    expect(half('v8tt')).toBeGreaterThan(2 * half('v12'))
  })
  it('never clicks when every parameter jumps at once', () => {
    const r = engine(PROFILES.v12, 9000), hold = r.render(1)[0]
    let smooth = 0; for (let i = FS / 2; i < hold.length; i++) smooth = Math.max(smooth, Math.abs(hold[i] - hold[i - 1]))
    let up = false
    const jumps = r.render(2, (t) => { const now = Math.floor(t * 8) % 2 === 0; if (now !== up) { up = now; r.set(up ? { rpm: 9000, load: 1, throttle: 1 } : { rpm: 3000, load: 0.05, throttle: 0.1 }) } })[0]
    let step = 0; for (let i = 1; i < jumps.length; i++) step = Math.max(step, Math.abs(jumps[i] - jumps[i - 1]))
    expect(step).toBeLessThan(smooth * 1.5)
  })
  it('has no DC, falls silent when parked, and dies when stalled', () => {
    const r = engine(PROFILES.f6, 8000), [x] = r.render(2)
    expect(Math.abs(mean(x))).toBeLessThan(2e-3); expect(peak(x)).toBeLessThan(1)
    r.set({ run: 0, rpm: 0, throttle: 0, load: 0 }); r.render(1); expect(level(r.render(0.5)[0])).toBeLessThan(1e-3)
    r.set({ active: 0 }); expect(peak(r.render(0.2)[0])).toBe(0)
  })
  it('stutters on the limiter', () => {
    const r = engine(PROFILES.v12, 9650); r.render(0.5); r.set({ limiter: 1 })
    const [x] = r.render(1), e: number[] = []; for (let t = 0.1; t < 0.95; t += 0.01) e.push(level(x, t, t + 0.01))
    expect(Math.max(...e)).toBeGreaterThan(2.5 * Math.min(...e))
  })
})

describe('other voices', () => {
  it('tyres are silent at rest and squeal above the rolling noise', () => {
    const still = new Rig('tyres', [2, 2]).set({ active: 1, roll: 1 }).render(1)[0]
    const rolling = new Rig('tyres', [2, 2]).set({ active: 1, roll: 1, speed: 25 }).render(1)[0], sliding = new Rig('tyres', [2, 2]).set({ active: 1, roll: 1, speed: 25, squealF: 1, squealR: 1 }).render(1)[0]
    expect(level(still)).toBeLessThan(1e-4); expect(level(sliding, 0.2)).toBeGreaterThan(3 * level(rolling, 0.2))
  })
  it('a harder crash is louder and longer, and every one-shot ends', () => {
    const run = (level_: number) => { const r = new Rig('fx', [1]); r.send({ t: 'crash', slot: 0, level: level_, sharp: level_, mat: 'concrete' }); return r.render(4)[0] }
    const tap = run(0.1), wreck = run(0.9)
    expect(peak(wreck)).toBeGreaterThan(2 * peak(tap)); expect(level(wreck, 0.3, 0.6)).toBeGreaterThan(5 * level(tap, 0.3, 0.6)); expect(level(wreck, 3.8, 4)).toBeLessThan(1e-4)
  })
  it('the limiter holds any input under the ceiling and leaves quiet input alone', () => {
    const n = 2 * FS, loud = new Float32Array(n), quiet = new Float32Array(n), rnd = mulberry32(3)
    for (let i = 0; i < n; i++) { loud[i] = (i % 9000 < 400 ? 6 : 0.4) * (rnd() * 2 - 1); quiet[i] = 0.05 * Math.sin(i * 0.05) }
    expect(peak(new Rig('master', [2]).render(2, undefined, [[loud, loud], [loud, loud], [loud, loud], [loud, loud], [loud, loud], [loud, loud]])[0])).toBeLessThan(0.891)
    expect(peak(new Rig('master', [2]).render(2, undefined, [[], [quiet, quiet], [], [], [], []])[0].subarray(FS))).toBeCloseTo(0.05, 2)
  })
  it('the score is silent when off', () => { expect(peak(new Rig('music', [2]).render(1)[0])).toBe(0) })
})

describe('propagation', () => {
  it('raises an approaching source and lowers a receding one', () => {
    expect(dopplerRatio(100, 0, 0, 50, 0, 0, 0, 0, 0)).toBeCloseTo(343 / 293, 3); expect(dopplerRatio(-100, 0, 0, 50, 0, 0, 0, 0, 0)).toBeCloseTo(343 / 393, 3)
    expect(dopplerRatio(100, 0, 0, 50, 0, 0, 50, 0, 0)).toBeCloseTo(1, 6)
  })
  it('fades monotonically to exactly zero', () => { let last = 2; for (let d = 0; d <= 420; d += 5) { const g = distanceGain(d, 6, 420); expect(g).toBeLessThanOrEqual(last); last = g } expect(last).toBe(0) })
  it('maps crash energy to 0..1', () => { expect(crashLevel(10)).toBe(0); expect(crashLevel(5000)).toBeGreaterThan(0.4); expect(crashLevel(1e7)).toBe(1) })
  it('knows a street from a field and sees through no building', () => {
    const walls = Array.from({ length: 10 }, (_, i) => [{ x: -14, z: i * 30 - 150, yaw: 0, w: 12, d: 28, h: 30 }, { x: 14, z: i * 30 - 150, yaw: 0, w: 12, d: 28, h: 30 }]).flat(), s = new Surroundings(walls)
    s.refresh(0, 1, 0); s.sides(0, 0, 0, 1); const street = s.openness
    expect(s.left).toBeCloseTo(8); expect(s.right).toBeCloseTo(8)
    s.refresh(400, 1, 0); expect(s.openness).toBe(1); expect(street).toBeLessThan(0.6)
    expect(s.blocked(-40, 0, 40, 0, 1)).toBe(true); expect(s.blocked(0, -50, 0, 50, 1)).toBe(false)
    expect(rayWall({ x: 0, z: 20, yaw: Math.PI / 4, w: 10, d: 10, h: 5 }, 0, 0, 0, 1)).toBeCloseTo(20 - 5 * Math.SQRT2)
  })
  it('builds unit-energy impulse responses that have died away by their end', () => {
    const l = new Float32Array(FS * 1.5), r = new Float32Array(FS * 1.5); impulseResponse(l, r, FS, 'street', mulberry32(1))
    expect(level(l) ** 2 * l.length).toBeCloseTo(1, 1); expect(level(l, 1.4, 1.5)).toBeLessThan(0.05 * level(l, 0, 0.2))
  })
})
