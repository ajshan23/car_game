/** Small DSP kit shared by the worklets. Plain ES module: it also runs in Node, which is how the synths are tested offline. */
export const TAU = Math.PI * 2
export const FS = globalThis.sampleRate ?? 48000
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
export const lerp = (a, b, t) => a + (b - a) * t
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
export const db = (d) => Math.pow(10, d / 20)
/** one-pole smoothing coefficient for a time constant in seconds */
export const tc = (sec, rate = FS) => 1 - Math.exp(-1 / Math.max(1e-6, sec * rate))
/** one-pole low-pass coefficient for a cutoff in Hz */
export const lpk = (hz) => 1 - Math.exp((-TAU * Math.min(hz, FS * 0.49)) / FS)
export const kRate = (name, defaultValue = 0, minValue = -1e6, maxValue = 1e6) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' })

/** xorshift32: cheap, allocation-free, and good enough that the noise has no audible pattern. */
export class Rand {
  constructor(seed = 1) { this.s = (seed * 2654435761) >>> 0 || 1 }
  /** -1..1 */
  bi() { let s = this.s; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.s = s; return s * 4.656612873077393e-10 }
  /** 0..1 */
  uni() { return this.bi() * 0.5 + 0.5 }
  range(a, b) { return a + (b - a) * this.uni() }
  /** log-uniform, the natural way to scatter frequencies */
  log(a, b) { return a * Math.pow(b / a, this.uni()) }
  pick(list) { return list[Math.min(list.length - 1, (this.uni() * list.length) | 0)] }
}

/** Topology-preserving state variable filter. Stays stable while its cutoff is swept every block. */
export class SVF {
  constructor(hz = 1000, q = 0.7) { this.s1 = 0; this.s2 = 0; this.lp = 0; this.bp = 0; this.hp = 0; this.set(hz, q) }
  set(hz, q) {
    const g = Math.tan(Math.PI * clamp(hz, 5, FS * 0.46) / FS), k = 1 / q
    this.g = g; this.k = k; this.a1 = 1 / (1 + g * (g + k)); return this
  }
  run(x) {
    const hp = (x - (this.g + this.k) * this.s1 - this.s2) * this.a1
    const bp = this.g * hp + this.s1; this.s1 = this.g * hp + bp
    const lp = this.g * bp + this.s2; this.s2 = this.g * bp + lp
    this.hp = hp; this.bp = bp; this.lp = lp
  }
  /** band-pass with unity gain at the centre */
  band(x) { this.run(x); return this.bp * this.k }
  low(x) { this.run(x); return this.lp }
  high(x) { this.run(x); return this.hp }

  /* Block versions keep the state in locals, which is several times faster than one call per sample. */
  /** y += gain * band(x) */
  addBand(x, y, gain, n = 128) {
    const { g, a1 } = this, gk = g + this.k, out = this.k * gain
    let s1 = this.s1, s2 = this.s2
    for (let i = 0; i < n; i++) { const v = g * (x[i] - gk * s1 - s2) * a1, bp = v + s1, u = g * bp; s1 = v + bp; s2 += 2 * u; y[i] += bp * out }
    this.s1 = s1; this.s2 = s2
  }
  /** y = gain * band(x); x and y may be the same array */
  setBand(x, y, gain, n = 128) {
    const { g, a1 } = this, gk = g + this.k, out = this.k * gain
    let s1 = this.s1, s2 = this.s2
    for (let i = 0; i < n; i++) { const v = g * (x[i] - gk * s1 - s2) * a1, bp = v + s1, u = g * bp; s1 = v + bp; s2 += 2 * u; y[i] = bp * out }
    this.s1 = s1; this.s2 = s2
  }
  /** y += gain * low(x) */
  addLow(x, y, gain, n = 128) {
    const { g, a1 } = this, gk = g + this.k
    let s1 = this.s1, s2 = this.s2
    for (let i = 0; i < n; i++) { const v = g * (x[i] - gk * s1 - s2) * a1, bp = v + s1, u = g * bp; s1 = v + bp; y[i] += (u + s2) * gain; s2 += 2 * u }
    this.s1 = s1; this.s2 = s2
  }
}

/** Bank of two-pole resonators, one per vibration mode of a struck object. */
export class Modes {
  constructor(n) { this.n = n; this.c1 = new Float64Array(n); this.c2 = new Float64Array(n); this.y1 = new Float64Array(n); this.y2 = new Float64Array(n); this.g = new Float64Array(n) }
  /** tau = seconds to fall by 1/e. The gain is normalised so a unit impulse rings at about `gain`. */
  set(i, hz, tau, gain) {
    const r = Math.exp(-1 / (tau * FS)), w = (TAU * Math.min(hz, FS * 0.45)) / FS
    this.c1[i] = 2 * r * Math.cos(w); this.c2[i] = -r * r; this.g[i] = gain * Math.sin(w)
  }
  run(x) {
    let s = 0
    const { n, c1, c2, y1, y2, g } = this
    for (let i = 0; i < n; i++) { const y = c1[i] * y1[i] + c2[i] * y2[i] + g[i] * x; y2[i] = y1[i]; y1[i] = y; s += y }
    return s
  }
  /** y += gain * response to x */
  add(x, y, gain, len = 128) {
    for (let k = 0; k < this.n; k++) {
      const a = this.c1[k], b = this.c2[k], g = this.g[k]
      let y1 = this.y1[k], y2 = this.y2[k]
      for (let i = 0; i < len; i++) { const v = a * y1 + b * y2 + g * x[i]; y2 = y1; y1 = v; y[i] += v * gain }
      this.y1[k] = y1; this.y2[k] = y2
    }
  }
}

/** Two and a half seconds of white noise, read from a fresh random offset every block. */
export const NOISE = new Float32Array(131072 + 256)
{ const r = new Rand(77); for (let i = 0; i < NOISE.length; i++) NOISE[i] = r.bi() }
/** copy a random stretch of noise into a block buffer */
export const noise = (rand, out, n = 128) => { const o = (rand.uni() * 131071) | 0; for (let i = 0; i < n; i++) out[i] = NOISE[o + i] }

/** Band-limited sawtooth step correction. */
export const blep = (t, dt) => {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1 }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1 }
  return 0
}
/** Rounded clipper: linear for small signals, bounded by ±1, no exponentials. */
export const soft = (x) => { const y = clamp(x, -3, 3); return (y * (27 + y * y)) / (27 + 9 * y * y) }
