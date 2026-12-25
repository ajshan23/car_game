/** The world's own sound: `ambience` (city, birds, water, rain, thunder) and `crowd` (one grandstand). Both stereo. */
import { clamp, FS, kRate, lerp, Modes, noise, Rand, smooth, soft, SVF, tc, TAU } from './dsp.js'

const N = 128, DT = N / FS
/** scratch blocks: all processors share one thread and run one after another */
const [NX, NY, BX, BY, T0, T1] = Array.from({ length: 6 }, () => new Float32Array(N))
const kb = (s) => 1 - Math.exp(-DT / s)

/* ───────── birds ─────────
 * Each species is a phrase generator: a list of [start, length, f0, f1, level] notes. */
const SPECIES = [
  (R) => { const n = 4 + (R.uni() * 6 | 0), o = []; let t = 0; for (let i = 0; i < n; i++) { const d = R.range(0.05, 0.16), f = R.log(2300, 4600); o.push([t, d, f, f * R.range(0.72, 1.35), R.range(0.5, 1)]); t += d + R.range(0.02, 0.09) } return o },
  (R) => { const f = R.range(3300, 4300), n = 3 + (R.uni() * 5 | 0), o = []; for (let i = 0; i < n; i++) o.push([i * 0.17, 0.045, f * 1.25, f * 0.86, 0.8]); return o },
  (R) => { const f = R.range(3000, 3500), o = []; for (let i = 0; i < 4; i++) { o.push([i * 0.34, 0.13, f * 1.32, f * 1.3, 0.8]); o.push([i * 0.34 + 0.16, 0.12, f, f * 0.985, 0.7]) } return o },
  (R) => { const f = R.range(410, 470); return [[0, 0.22, f, f * 1.08, 0.2], [0.3, 0.55, f * 1.12, f * 1.02, 0.32], [0.98, 0.3, f, f * 0.96, 0.22]] },
]
class Bird {
  constructor(R, first) { this.R = R; this.wait = first; this.notes = []; this.i = 0; this.t = 0; this.ph = 0; this.pan = 0.5; this.near = 1 }
  /** returns true while singing */
  block(out, density) {
    const { R } = this
    if (this.i >= this.notes.length) {
      this.wait -= DT * density
      if (this.wait > 0) return
      this.notes = R.pick(SPECIES)(R); this.i = 0; this.t = 0; this.pan = R.uni(); this.near = R.log(0.18, 1); this.wait = R.range(1.2, 7)
    }
    const l = Math.sqrt(1 - this.pan) * this.near * 0.16, r = Math.sqrt(this.pan) * this.near * 0.16
    for (let i = 0; i < N; i++) {
      this.t += 1 / FS
      const n = this.notes[this.i]; if (!n) return
      const u = (this.t - n[0]) / n[1]
      if (u < 0) continue
      if (u >= 1) { this.i++; continue }
      this.ph += (n[2] + (n[3] - n[2]) * u) / FS; if (this.ph > 1) this.ph -= 1
      const e = Math.sin(Math.PI * u) ** 1.2 * n[4], s = (Math.sin(this.ph * TAU) + 0.12 * Math.sin(2 * TAU * this.ph)) * e
      out[0][i] += s * l; out[1][i] += s * r
    }
  }
}
class Gull {
  constructor(R) { this.R = R; this.wait = R.range(2, 9); this.left = 0; this.t = 0; this.ph = 0; this.pan = 0.5; this.f = [new SVF(1700, 2.5), new SVF(3100, 3)] }
  block(out, level) {
    const { R } = this
    if (this.left <= 0) { this.wait -= DT; if (this.wait > 0) return; this.left = 3 + (R.uni() * 5 | 0); this.pan = R.uni(); this.g = R.log(0.25, 1); this.wait = R.range(5, 16); this.t = 0; this.hz = R.range(780, 1000) }
    const l = Math.sqrt(1 - this.pan) * this.g * level * 0.1, r = Math.sqrt(this.pan) * this.g * level * 0.1
    for (let i = 0; i < N; i++) {
      this.t += 1 / FS; const u = this.t / 0.42
      if (u > 1.25) { this.t = 0; this.left--; if (this.left <= 0) return; continue }
      if (u > 1) continue
      const hz = this.hz * (0.85 + 0.75 * Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 0.7)
      this.ph += hz / FS; if (this.ph > 1) this.ph -= 1
      const x = Math.exp(-this.ph * 6) - 0.16 + 0.05 * R.bi(), s = (this.f[0].band(x) + this.f[1].band(x)) * Math.sin(Math.PI * u) ** 0.8
      out[0][i] += s * l; out[1][i] += s * r
    }
  }
}

/** One lightning stroke: a tortuous channel hundreds of metres long, so its sound arrives as a crack and then a long tumble. */
class Thunder {
  constructor(R, { delay, distance, level }) {
    this.t = -delay; this.d = distance; const near = 1 - smooth(150, 1400, distance)
    this.near = near; this.level = level * lerp(0.3, 1, near); this.dur = R.range(4, 7) + distance / 700
    this.claps = [{ t: 0, a: 1, k: 0.35 }]
    let t = 0; for (let i = 0; i < 9; i++) { t += R.range(0.1, 0.85); this.claps.push({ t, a: R.range(0.25, 1) * Math.exp(-t / (this.dur * 0.42)), k: R.range(0.2, 0.7) }) }
    this.L = new SVF(200, 0.55); this.R2 = new SVF(210, 0.55); this.c = new SVF(2400, 0.5); this.e = 0; this.br = [0, 0]; this.R = R
  }
  block(out) {
    this.t += DT; if (this.t < 0) return true
    let a = 0; for (const c of this.claps) if (this.t > c.t) { const u = this.t - c.t; a += c.a * Math.min(1, u / 0.03) * Math.exp(-u / c.k) }
    const e0 = this.e; this.e += (a - this.e) * 0.35
    const fc = lerp(110, 520, this.near) * (0.4 + 1.6 * Math.exp(-this.t * 0.9)); this.L.set(fc, 0.55); this.R2.set(fc * 1.1, 0.55); this.c.set(900 + 2600 * this.near, 0.5)
    const end = 1 - smooth(this.dur - 1.5, this.dur, this.t)
    const crack = this.near * this.near * Math.exp(-this.t * 7), lv = this.level * end
    for (let i = 0; i < N; i++) {
      const e = e0 + (this.e - e0) * (i / N), x = this.R.bi(), y = this.R.bi()
      this.br[0] = this.br[0] * 0.985 + x * 0.17; this.br[1] = this.br[1] * 0.985 + y * 0.17
      const k = this.c.band(x) * crack * (this.R.uni() < 0.4 ? 1.6 : 0.5)
      out[0][i] += soft((this.L.low(this.br[0]) * 1.5 * e + k) * lv); out[1][i] += soft((this.R2.low(this.br[1]) * 1.5 * e + k * 0.85) * lv)
    }
    return this.t < this.dur
  }
}

const PARAMS = ['city', 'birds', 'crickets', 'sea', 'lake', 'rain', 'roof', 'wind', 'gulls']
class Ambience extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [...PARAMS.map((n) => kRate(n)), kRate('active', 1, 0, 1)] }
  constructor() {
    super()
    const R = this.R = new Rand(4242)
    this.s = Object.fromEntries(PARAMS.map((n) => [n, 0])); this.birds = Array.from({ length: 4 }, (_, i) => new Bird(R, 0.4 + i * 1.3)); this.gull = new Gull(R); this.thunder = []
    this.b = [0, 0]; this.cityLP = [new SVF(130, 0.6), new SVF(140, 0.6)]; this.cityMid = [new SVF(420, 0.5), new SVF(480, 0.5)]
    this.pass = { t: 9, dur: 5, pan: 0, a: 0, f: [new SVF(700, 0.7), new SVF(700, 0.7)] }; this.nextPass = 2
    this.slow = Array.from({ length: 6 }, () => ({ v: 0, t: 0 }))
    this.waves = [0, 1, 2].map((i) => ({ ph: i * 0.37, hz: 1 / (6.5 + i * 1.7), pan: [0.25, 0.8, 0.5][i], lo: new SVF(300, 0.6), hi: new SVF(2400, 0.5) })); this.lap = { e: 0, wait: 0.6, f: new SVF(500, 2), hz: 500 }
    this.rainF = [new SVF(2100, 0.4), new SVF(2100, 0.4)]; this.rainTop = [new SVF(7600, 0.55), new SVF(7600, 0.55)]; this.drop = [new SVF(2500, 5), new SVF(4000, 5)]; this.rumble = new SVF(320, 0.5); this.plink = Array.from({ length: 4 }, () => ({ e: 0, ph: 0, hz: 0, pan: 0 }))
    this.roofM = [new Modes(6), new Modes(6)]; for (const [k, m] of this.roofM.entries()) [[142, 0.012, 0.8], [265, 0.01, 0.7], [418, 0.008, 0.6], [730, 0.005, 0.45], [1240, 0.003, 0.35], [2350, 0.0016, 0.25]].forEach(([h, t, g], i) => m.set(i, h * (k ? 1.07 : 1), t, g))
    this.cr = { ph: 0, t: 0 }; this.windF = [new SVF(300, 0.8), new SVF(330, 0.8)]; this.leaves = [new SVF(4200, 0.5), new SVF(4600, 0.5)]; this.dc = new Float64Array(4)
    this.port.onmessage = (e) => { if (e.data.t === 'thunder' && this.thunder.length < 4) this.thunder.push(new Thunder(R, e.data)) }
  }
  process(_, outputs, q) {
    const out = outputs[0], R = this.R, s = this.s, sl = this.slow
    if (q.active[0] < 0.5) return true
    for (let i = 0; i < PARAMS.length; i++) { const n = PARAMS[i]; s[n] += (q[n][0] - s[n]) * kb(0.25) }
    for (const w of sl) { if (R.uni() < 0.004) w.t = R.bi(); w.v += (w.t - w.v) * 0.004 }
    const [L, Rr] = out

    if (s.city > 0.002) {
      const p = this.pass, c = s.city * 0.13
      this.nextPass -= DT; if (this.nextPass < 0) { p.t = 0; p.dur = R.range(3, 7); p.pan = R.uni(); p.a = R.log(0.2, 1); this.nextPass = R.range(2.5, 9) }
      p.t += DT; const u = clamp(p.t / p.dur, 0, 1), pe = Math.sin(Math.PI * u) ** 2 * p.a * 0.9 * c, pan = lerp(p.pan, 1 - p.pan, u)
      p.f[0].set(420 + 700 * Math.sin(Math.PI * u), 0.6); p.f[1].set(420 + 700 * Math.sin(Math.PI * u), 0.6)
      const g0 = c * (0.8 + 0.3 * sl[0].v), g1 = c * (0.8 + 0.3 * sl[1].v), h = c * 0.42 * (1 + 0.5 * sl[2].v)
      noise(R, NX); noise(R, NY)
      let [b0, b1] = this.b
      for (let i = 0; i < N; i++) { BX[i] = b0 = b0 * 0.992 + NX[i] * 0.12; BY[i] = b1 = b1 * 0.992 + NY[i] * 0.12 }
      this.b[0] = b0; this.b[1] = b1
      this.cityLP[0].addLow(BX, L, g0); this.cityLP[1].addLow(BY, Rr, g1); this.cityMid[0].addBand(NX, L, h); this.cityMid[1].addBand(NY, Rr, h)
      p.f[0].addBand(NY, L, pe * (1 - pan)); p.f[1].addBand(NX, Rr, pe * pan)
    }
    if (s.wind > 0.002) {
      this.windF[0].set(260 + 260 * (1 + sl[3].v), 1); this.windF[1].set(280 + 260 * (1 + sl[4].v), 1)
      const g0 = s.wind * 0.14 * (1 + 0.8 * sl[3].v), g1 = s.wind * 0.14 * (1 + 0.8 * sl[4].v), rustle = s.wind * 0.035 * (1 + sl[5].v)
      noise(R, NX); noise(R, NY); this.windF[0].addBand(NX, L, g0); this.windF[1].addBand(NY, Rr, g1)
      this.leaves[0].addBand(NX, L, rustle); this.leaves[1].addBand(NY, Rr, rustle)
    }
    if (s.birds > 0.01) { this.tmp ??= [new Float32Array(N), new Float32Array(N)]; const t = this.tmp; t[0].fill(0); t[1].fill(0); for (const b of this.birds) b.block(t, 0.35 + s.birds); for (let i = 0; i < N; i++) { L[i] += t[0][i] * s.birds; Rr[i] += t[1][i] * s.birds } }
    if (s.gulls > 0.02) this.gull.block(out, s.gulls)
    if (s.crickets > 0.01) {
      const c = this.cr
      for (let i = 0; i < N; i++) {
        c.t += 1 / FS; if (c.t > 0.62) c.t = 0
        const p = c.t / 0.033, k = p | 0; if (k > 6 || k % 2) continue
        c.ph += 4350 / FS; if (c.ph > 1) c.ph -= 1
        const v = Math.sin(c.ph * TAU) * Math.sin(Math.PI * (p - k)) ** 2 * 0.012 * s.crickets; L[i] += v; Rr[i] += v * 0.45
      }
    }
    if (s.sea > 0.005) for (const w of this.waves) {
      // each breaker: a dark swell that turns to bright foam as it falls, then drains away
      w.ph += w.hz * DT; if (w.ph > 1) { w.ph -= 1; w.hz = 1 / R.range(5.5, 10); w.pan = R.range(0.15, 0.85) }
      const u = w.ph, rise = smooth(0.05, 0.42, u) * (1 - smooth(0.45, 0.95, u)), foam = smooth(0.32, 0.46, u) * (1 - smooth(0.46, 0.98, u))
      w.lo.set(180 + 500 * rise, 0.6); w.hi.set(1500 + 2600 * foam, 0.45)
      const a = (0.05 + 0.32 * rise) * s.sea, b = 0.12 * foam * s.sea, gl = Math.sqrt(1 - w.pan), gr = Math.sqrt(w.pan)
      noise(R, NX); T0.fill(0); w.lo.addLow(NX, T0, a); w.hi.addBand(NX, T0, b)
      for (let i = 0; i < N; i++) { L[i] += T0[i] * gl; Rr[i] += T0[i] * gr }
    }
    if (s.lake > 0.01) {
      const l = this.lap; l.wait -= DT; if (l.wait < 0) { l.wait = R.range(0.35, 1.5); l.e = R.range(0.3, 1); l.hz = R.range(320, 720) }
      l.hz *= 1 - 0.8 * DT; l.f.set(l.hz, 2.2)
      for (let i = 0; i < N; i++) { l.e *= 0.99984; const y = l.f.band(R.bi()) * l.e * 0.1 * s.lake; L[i] += y; Rr[i] += y * 0.8 }
    }
    if (s.rain > 0.005) {
      const r = s.rain, h = 0.105 * Math.pow(r, 1.2), t = 0.075 * Math.pow(r, 1.5), rate = (60 + 900 * r) / FS, dg = 0.34 * r ** 0.6
      this.drop[0].set(R.log(1300, 5200), 4); this.drop[1].set(R.log(2200, 7800), 4)
      if (R.uni() < 0.02 + 0.06 * r) { const p = this.plink[(R.uni() * 4) | 0]; p.e = R.range(0.2, 1); p.hz = R.log(900, 2900); p.pan = R.uni() }
      noise(R, NX); noise(R, NY)
      this.rainTop[0].addBand(NX, L, h * 0.62); this.rainTop[1].addBand(NY, Rr, h * 0.62); this.rainF[0].addBand(NX, L, h * 0.42); this.rainF[1].addBand(NY, Rr, h * 0.42)
      for (let i = 0; i < N; i++) { T0[i] = NX[i] + NY[i]; BX[i] = R.uni() < rate ? NX[i] : 0; BY[i] = R.uni() < rate ? NY[i] : 0 }
      T1.fill(0); this.rumble.addLow(T0, T1, t); this.drop[0].setBand(BX, BX, dg); this.drop[1].setBand(BY, BY, dg)
      for (let i = 0; i < N; i++) { L[i] += BX[i] + BY[i] * 0.4 + T1[i]; Rr[i] += BY[i] + BX[i] * 0.4 + T1[i] }
      // a drop that traps a bubble rings upwards
      for (const p of this.plink) if (p.e > 0.01) { const a = p.e * 0.035 * r; for (let i = 0; i < N; i++) { p.hz *= 1.00006; p.ph += p.hz / FS; if (p.ph > 1) p.ph -= 1; const v = Math.sin(p.ph * TAU) * a * (p.e *= 0.99925); L[i] += v * (1 - p.pan); Rr[i] += v * p.pan } }
    }
    if (s.roof > 0.005) {
      const r = s.roof, rate = (25 + 520 * r) / FS, g = 0.5 + 0.35 * r
      for (let k = 0; k < 2; k++) { for (let i = 0; i < N; i++) T0[i] = R.uni() < rate ? R.uni() ** 3 * 1.4 + 0.08 : 0; this.roofM[k].add(T0, out[k], g * 0.13) }
    }
    for (let i = this.thunder.length - 1; i >= 0; i--) if (!this.thunder[i].block(out)) this.thunder.splice(i, 1)
    const d = this.dc, k = 1 - TAU * 18 / FS
    for (let c = 0; c < 2; c++) { const o = out[c]; for (let i = 0; i < N; i++) { const x = o[i], y = x - d[c * 2] + k * d[c * 2 + 1]; d[c * 2] = x; d[c * 2 + 1] = y; o[i] = y } }
    return true
  }
}
registerProcessor('ambience', Ambience)

/* ───────── crowd ───────── */
const V = { a: [740, 1250], e: [530, 1850], o: [470, 900], u: [330, 850], i: [310, 2200] }
/** One audible spectator. A few of these over a noise bed read as thousands. */
class Fan {
  constructor(R) { this.R = R; this.size = R.pick([1, 1.05, 1.15, 1.2]); this.base = (this.size > 1.1 ? 235 : 135) * R.range(0.85, 1.2); this.pan = R.uni(); this.near = R.log(0.25, 1); this.ph = R.uni(); this.t = R.range(-1.5, 0); this.dur = 0.2; this.f = [new SVF(600, 5), new SVF(1300, 7)]; this.a = V.a; this.b = V.a; this.p = [1, 1, 1]; this.level = 0; this.breath = 0.1; this.amp = 0 }
  next(e, gasp) {
    const R = this.R
    if (gasp > 0.15) { this.a = V.o; this.b = V.u; this.dur = R.range(0.7, 1.2); this.p = [1.9, 1.6, 0.95]; this.level = 0.8 * gasp; this.t = -R.uni() * 0.12; this.breath = 0.5 }
    else if (R.uni() < e * e * 0.9 + 0.03 * e) {
      const k = R.uni(); this.breath = 0.14; this.level = R.range(0.5, 1); this.t = -R.uni() * 0.35
      if (k < 0.35) { this.a = V.u; this.b = V.u; this.dur = R.range(0.5, 1.3); this.p = [1.8, 3.1, 2.6] } // "woo!"
      else if (k < 0.75) { this.a = V.e; this.b = V.a; this.dur = R.range(0.45, 1.1); this.p = [1.6, 2.2, 1.5] } // "yeah!"
      else { this.a = V.a; this.b = V.a; this.dur = R.range(0.8, 1.8); this.p = [1.7, 2.1, 1.8] }
    } else { this.a = V[R.pick('aeoui')]; this.b = V[R.pick('aeoui')]; this.dur = R.range(0.09, 0.24); this.p = [1.05, 1.15, 0.95]; this.level = R.range(0.1, 0.26) * (0.5 + e); this.t = -R.range(0.02, 0.5) * (1.4 - e); this.breath = 0.06 }
  }
  block(o, e, gasp) {
    this.t += DT; if (this.t > this.dur) this.next(e, gasp)
    const u = clamp(this.t / this.dur, 0, 1), was = this.amp
    this.amp = this.t <= 0 ? 0 : this.level * Math.min(1, u * 7) * (1 - smooth(0.68, 1, u)) * this.near
    if (was < 1e-4 && this.amp < 1e-4) return
    const w = smooth(0.1, 0.7, u); for (let j = 0; j < 2; j++) this.f[j].set(lerp(this.a[j], this.b[j], w) * this.size, 5 + j * 2)
    const hz = this.base * (u < 0.4 ? lerp(this.p[0], this.p[1], u / 0.4) : lerp(this.p[1], this.p[2], (u - 0.4) / 0.6)) * (1 + 0.03 * this.R.bi()), inc = hz / FS
    const l = Math.sqrt(1 - this.pan), r = Math.sqrt(this.pan)
    let ph = this.ph
    noise(this.R, NX)
    for (let i = 0; i < N; i++) { ph += inc; if (ph >= 1) ph -= 1; T0[i] = (ph < 0.6 ? ph * 1.3 - 0.2 : -1.3 * Math.exp((0.6 - ph) * 22)) + NX[i] * this.breath * 2 }
    this.ph = ph; T1.fill(0); this.f[0].addBand(T0, T1, 1); this.f[1].addBand(T0, T1, 0.7)
    const da = (this.amp - was) / N
    for (let i = 0; i < N; i++) { const y = T1[i] * (was + da * i) * 0.24; o[0][i] += y * l; o[1][i] += y * r }
  }
}
class Crowd extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [kRate('excite', 0, 0, 1), kRate('active', 0, 0, 1)] }
  constructor(options) {
    super()
    const R = this.R = new Rand(options.processorOptions?.seed ?? 99)
    this.fans = Array.from({ length: options.processorOptions?.fans ?? 10 }, () => new Fan(R)); this.e = 0; this.gasp = 0; this.clap = 0; this.on = 0
    this.bands = [[430, 0.9, 0.5], [820, 1, 0.55], [1350, 1.1, 0.4], [2500, 1.1, 0.26]].map(([hz, q, g]) => ({ hz, q, g, l: new SVF(hz, q), r: new SVF(hz * 1.05, q), m: 0, mt: 0 }))
    this.clapF = [new SVF(1100, 2.2), new SVF(1700, 2.2), new SVF(2400, 2)]; this.clapE = [0, 0, 0]
    this.horn = { t: 9, dur: 0, ph: 0, hz: 400, pan: 0.5, f: [new SVF(1300, 1.6), new SVF(2700, 2)] }; this.whis = { t: 9, dur: 0, ph: 0, f0: 2400, f1: 3000, pan: 0.5 }
    this.port.onmessage = (e) => { const m = e.data; if (m.t === 'gasp') { this.gasp = Math.max(this.gasp, m.level); for (const f of this.fans) if (this.R.uni() < 0.8) f.t = f.dur } else if (m.t === 'clap') this.clap = Math.max(this.clap, m.level) }
  }
  process(_, outputs, q) {
    if (q.active[0] < 0.5) { this.on = 0; return true }
    const out = outputs[0], [L, Rr] = out, R = this.R, on0 = this.on
    this.on = Math.min(1, this.on + DT / 0.1)
    const x = q.excite[0]; this.e += (x - this.e) * kb(x > this.e ? 0.16 : 1.1)
    this.gasp *= Math.exp(-DT / 0.6); this.clap += ((x > 0.55 ? 0.7 * x : 0) - this.clap) * kb(1.6)
    const e = this.e * (1 - 0.75 * Math.min(1, this.gasp))
    const bed = 0.035 + 0.2 * e ** 1.3 + 0.12 * this.gasp
    for (const b of this.bands) {
      if (R.uni() < 0.03) b.mt = R.bi(); b.m += (b.mt - b.m) * 0.03
      const up = 1 + 0.22 * e - 0.15 * this.gasp; b.l.set(b.hz * up, b.q); b.r.set(b.hz * 1.05 * up, b.q); b.a = b.g * bed * (1 + 0.4 * b.m) * (b.hz > 2000 ? 0.4 + 1.1 * e : 1)
    }
    noise(R, NX); noise(R, NY)
    for (const b of this.bands) { b.l.addBand(NX, L, b.a); b.r.addBand(NY, Rr, b.a) }
    const rate = (this.clap * 190) / FS
    if (rate > 1e-5) for (let k = 0; k < 3; k++) {
      // hands differ, so every few milliseconds the claps change pitch
      this.clapF[k].set(R.log(850, 2900), 2); this.clapF[k].setBand(NX, T0, 0.16)
      let c = this.clapE[k]
      for (let i = 0; i < N; i++) { if (R.uni() < rate) c = R.range(0.25, 1); T0[i] *= c; c *= 0.9955; L[i] += T0[i] * (k === 1 ? 0.4 : 1); Rr[i] += T0[i] * (k === 0 ? 0.4 : 1) }
      this.clapE[k] = c
    }
    for (const f of this.fans) f.block(out, e, this.gasp)
    const h = this.horn, w = this.whis
    if (h.t > h.dur && e > 0.55 && R.uni() < DT * 0.35 * e) { h.t = 0; h.dur = R.range(0.35, 1.1); h.hz = R.pick([349, 392, 440, 466]); h.pan = R.uni(); h.g = R.log(0.3, 1) }
    if (h.t < h.dur + 0.1) {
      // gas horn: a membrane blown open against a plastic trumpet
      for (let i = 0; i < N; i++) { h.t += 1 / FS; const env = Math.min(1, h.t / 0.02) * (h.t < h.dur ? 1 : Math.max(0, 1 - (h.t - h.dur) / 0.08)); h.ph += h.hz * (0.93 + 0.07 * Math.min(1, h.t / 0.06)) / FS; if (h.ph >= 1) h.ph -= 1; const x = Math.exp(-h.ph * 7) - 0.14, y = (h.f[0].band(x) + 0.7 * h.f[1].band(x)) * env * h.g * 0.1; L[i] += y * (1 - h.pan); Rr[i] += y * h.pan }
    }
    if (w.t > w.dur && e > 0.45 && R.uni() < DT * 0.8 * e) { w.t = 0; w.dur = R.range(0.25, 0.7); w.f0 = R.range(1900, 2600); w.f1 = w.f0 * R.range(1.1, 1.5); w.pan = R.uni(); w.g = R.log(0.2, 1) }
    if (w.t < w.dur) for (let i = 0; i < N; i++) { w.t += 1 / FS; const u = Math.min(1, w.t / w.dur); w.ph += lerp(w.f0, w.f1, Math.sin(Math.PI * u)) / FS; if (w.ph >= 1) w.ph -= 1; const y = Math.sin(w.ph * TAU + 0.5 * R.bi()) * Math.sin(Math.PI * u) * w.g * 0.028; L[i] += y * (1 - w.pan); Rr[i] += y * w.pan }
    for (let i = 0; i < N; i++) { const g = on0 + (this.on - on0) * (i / N); L[i] = soft(L[i] * 1.4) * g; Rr[i] = soft(Rr[i] * 1.4) * g }
    return true
  }
}
registerProcessor('crowd', Crowd)
