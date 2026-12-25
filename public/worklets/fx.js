/**
 * One-shot sounds. Each message builds a few short-lived voices from physical parts: struck modes, friction and air noise,
 * a pressure thump, a vocal tract, a horn diaphragm. Voices add into a "slot"; every slot is one output, placed in the
 * world by its own panner on the main thread.
 *
 * Message: { t: kind, slot, id?, ...parameters } or { t: 'stop', id }.
 */
import { blep, clamp, FS, lerp, Modes, Rand, smooth, soft, SVF, tc, TAU } from './dsp.js'

const N = 128, R = new Rand(20260), MAX_VOICES = 48
const noiseBuf = new Float32Array(N)

/* ───────── voices: render(out) adds N samples and returns false when finished ───────── */

/** Air pushed by a heavy blow: a sine that falls in pitch as the panel stops moving, plus a dull knock. */
class Thump {
  constructor(at, f0, f1, tau, amp, knock = 0.3) { this.n = -Math.round(at * FS); this.f1 = f1; this.df = f0 - f1; this.kf = Math.exp(-1 / (0.03 * FS)); this.e = amp; this.k = Math.exp(-1 / (tau * FS)); this.ph = 0; this.kn = knock * amp; this.kk = Math.exp(-1 / (0.012 * FS)); this.lp = new SVF(420, 0.7); this.a = 0 }
  render(o) {
    for (let i = 0; i < N; i++) {
      if (this.n++ < 0) continue
      this.a += (1 - this.a) * 0.03
      this.ph += (this.f1 + this.df) / FS; this.df *= this.kf
      o[i] += (Math.sin(this.ph * TAU) * this.e + this.lp.low(noiseBuf[i]) * this.kn * 2) * this.a
      this.e *= this.k; this.kn *= this.kk
    }
    return this.e > 2e-4
  }
}

/** Filtered noise with a swept band and an attack/decay envelope. */
class Burst {
  constructor(at, f0, f1, q, attack, tau, amp, mode = 'band') { this.n = -Math.round(at * FS); this.f0 = f0; this.f1 = f1; this.q = q; this.tau = tau; this.f = new SVF(f0, q); this.at = tc(attack); this.a = 0; this.e = amp; this.k = Math.exp(-1 / (tau * FS)); this.mode = mode; this.t = 0 }
  render(o) {
    if (this.n + N <= 0) { this.n += N; return true }
    this.t += N / FS
    this.f.set(lerp(this.f1, this.f0, Math.exp(-this.t / this.tau)), this.q)
    const band = this.mode === 'band'
    for (let i = 0; i < N; i++) {
      if (this.n++ < 0) continue
      this.a += (1 - this.a) * this.at; this.f.run(noiseBuf[i])
      o[i] += (band ? this.f.bp * this.f.k : this.mode === 'low' ? this.f.lp : this.f.hp) * this.e * this.a; this.e *= this.k
    }
    return this.e > 2e-4
  }
}

/** A struck object: a bank of modes excited by a list of impacts [time, strength]. */
class Struck {
  constructor(modes, hits, noise = 0) {
    this.m = new Modes(modes.length); modes.forEach(([hz, tau, g], i) => this.m.set(i, hz, tau, g))
    this.hits = hits.sort((a, b) => a[0] - b[0]); this.i = 0; this.n = 0; this.exc = 0; this.noise = noise
    this.end = hits[hits.length - 1][0] + 7 * Math.max(...modes.map((m) => m[1]))
  }
  render(o) {
    const h = this.hits
    for (let i = 0; i < N; i++) {
      const t = this.n++ / FS; let x = 0
      while (this.i < h.length && h[this.i][0] <= t) { x += h[this.i][1]; this.exc += Math.abs(h[this.i][1]); this.i++ }
      // contact is not instantaneous: a little grit rides on every hit
      if (this.exc > 1e-4) { x += this.exc * noiseBuf[i] * this.noise; this.exc *= 0.985 }
      o[i] += this.m.run(x)
    }
    return this.n / FS < this.end
  }
}

/** Many tiny objects: every grain picks its own pitch. Glass, gravel, plastic shards. */
class Shower {
  constructor(at, dur, count, f0, f1, tau0, tau1, amp, shape = 2.5) {
    this.g = []
    for (let i = 0; i < count; i++) { const u = Math.pow(R.uni(), shape); this.g.push({ t: at + u * dur, hz: R.log(f0, f1), tau: R.log(tau0, tau1), a: amp * (0.25 + 0.75 * R.uni()) * (1 - 0.85 * u) }) }
    this.g.sort((a, b) => a.t - b.t)
    const P = this.poly = 10; this.m = new Modes(P); this.next = 0; this.i = 0; this.n = 0; this.end = at + dur + 6 * tau1
  }
  render(o) {
    const { m, g } = this
    for (let i = 0; i < N; i++) {
      const t = this.n++ / FS
      while (this.i < g.length && g[this.i].t <= t) {
        const e = g[this.i++], k = this.next = (this.next + 1) % this.poly
        m.set(k, e.hz, e.tau, 1); m.y1[k] += e.a * m.g[k]
      }
      let s = 0
      for (let k = 0; k < this.poly; k++) { const y = m.c1[k] * m.y1[k] + m.c2[k] * m.y2[k]; m.y2[k] = m.y1[k]; m.y1[k] = y; s += y }
      o[i] += s
    }
    return this.n / FS < this.end
  }
}

/** Electric horn: a steel diaphragm slams against its stop once per cycle and rings the trumpet behind it. */
class Horn {
  constructor(notes, amp, hold) { this.v = notes.map((hz, i) => ({ hz, ph: i * 0.3, res: [new SVF(hz * 5.1, 3), new SVF(2500 + i * 380, 2.4), new SVF(hz * 1.02, 1.2)] })); this.amp = amp; this.hold = hold; this.t = 0; this.e = 0 }
  stop() { this.hold = Math.min(this.hold, this.t) }
  render(o) {
    const on = this.t < this.hold, k = tc(on ? 0.012 : 0.03)
    for (let i = 0; i < N; i++) {
      this.e += ((on ? 1 : 0) - this.e) * k
      let s = 0
      for (const v of this.v) {
        // the first few cycles come up from below as the armature gets going
        v.ph += (v.hz * (0.94 + 0.06 * this.e)) / FS * (1 + 0.004 * noiseBuf[i]); if (v.ph >= 1) v.ph -= 1
        const x = Math.exp(-v.ph * 9) - 0.11 + 0.04 * noiseBuf[i]
        s += x * 0.25 + v.res[0].band(x) * 0.8 + v.res[1].band(x) * 1.1 + v.res[2].band(x) * 0.7
      }
      o[i] += s * this.e * this.amp * 0.55
    }
    this.t += N / FS
    return on || this.e > 1e-3
  }
}

/** Vowels as formant frequencies for an adult male tract; scaled up for shorter ones. */
const VOWEL = { a: [760, 1220, 2550], e: [520, 1800, 2520], i: [300, 2250, 3000], o: [480, 850, 2450], u: [320, 760, 2300], ae: [680, 1720, 2450] }
/** A short shout: glottal pulses through three moving formants, opened by breath. */
class Shout {
  constructor(at, { from, to, dur, f0, f1, f2, size = 1, breath = 0.25, strain = 0.2, amp = 0.5, onset = 0.04 }) {
    Object.assign(this, { from: VOWEL[from], to: VOWEL[to], dur, f0, f1, f2, size, breath, strain, amp, onset })
    this.n = -Math.round(at * FS); this.ph = 0; this.F = [new SVF(500, 7), new SVF(1500, 9), new SVF(2500, 10)]; this.jit = 0; this.vib = R.uni() * 6; this.h = new SVF(1800, 0.7); this.last = 0
  }
  render(o) {
    if (this.n + N <= 0) { this.n += N; return true }
    const t = Math.max(0, this.n / FS), u = clamp(t / this.dur, 0, 1), g = smooth(0.15, 0.7, u)
    for (let j = 0; j < 3; j++) this.F[j].set(lerp(this.from[j], this.to[j], g) * this.size, [6, 8, 9][j])
    this.jit += 0.25 * (R.bi() - this.jit)
    const pitch = (u < 0.35 ? lerp(this.f0, this.f1, smooth(0, 0.35, u)) : lerp(this.f1, this.f2, smooth(0.35, 1, u))) * (1 + 0.025 * this.jit + 0.012 * Math.sin(this.vib + t * 34))
    const env = smooth(0, this.onset, t) * (1 - smooth(this.dur * 0.72, this.dur, t)), hb = this.breath * (1 - smooth(0.02, 0.09, t)) * 2.2 + this.breath * 0.35, inc = pitch / FS
    for (let i = 0; i < N; i++) {
      if (this.n++ < 0) continue
      this.ph += inc; if (this.ph >= 1) { this.ph -= 1; this.k = 1 + this.strain * R.bi() }
      // LF-like glottal flow derivative: slow opening, abrupt closure
      const p = this.ph, flow = p < 0.62 ? Math.sin((Math.PI * p) / 0.62) * (p / 0.62) * 0.8 : -1.5 * Math.exp(-(p - 0.62) * 26)
      const nz = noiseBuf[i], x = flow * (this.k ?? 1) + nz * (this.strain * 0.5 + 0.05)
      const y = this.F[0].band(x) + 0.75 * this.F[1].band(x) + 0.5 * this.F[2].band(x) + this.h.band(nz) * hb
      o[i] += y * env * this.amp * 0.6
    }
    return t < this.dur + 0.05
  }
}

/** Two detuned band-limited saws through a closing filter: the voice of the race stingers. */
class Note {
  constructor(at, hz, dur, amp, { cut = 2600, q = 1.1, attack = 0.006, release = 0.18, detune = 0.006, sub = 0 } = {}) { Object.assign(this, { hz, dur, amp, cut, attack, release, detune, sub }); this.n = -Math.round(at * FS); this.a = R.uni(); this.b = R.uni(); this.c = 0; this.f = new SVF(cut, q) }
  render(o) {
    if (this.n + N <= 0) { this.n += N; return true }
    const t0 = Math.max(0, this.n / FS); this.f.set(this.cut * (0.35 + 0.65 * Math.exp(-t0 * 3.2)), 1.1)
    const ia = (this.hz * (1 + this.detune)) / FS, ib = (this.hz * (1 - this.detune)) / FS
    for (let i = 0; i < N; i++) {
      if (this.n++ < 0) continue
      const t = this.n / FS
      this.a += ia; if (this.a >= 1) this.a -= 1; this.b += ib; if (this.b >= 1) this.b -= 1; this.c += ia * 0.5; if (this.c >= 1) this.c -= 1
      const s = 2 * this.a - 1 - blep(this.a, ia) + 2 * this.b - 1 - blep(this.b, ib)
      const env = Math.min(1, t / this.attack) * (t < this.dur ? 1 : Math.exp(-(t - this.dur) / this.release))
      o[i] += (this.f.low(s * 0.4) + this.sub * Math.sin(this.c * TAU)) * env * this.amp
    }
    return this.n / FS < this.dur + this.release * 7
  }
}

/** Mallet-like tone: a sine and two partials that die faster than it does. */
class Ping {
  constructor(at, hz, tau, amp, bright = 0.35, hold = 0) { this.n = -Math.round(at * FS); this.w = (hz * TAU) / FS; this.tau = tau; this.amp = amp; this.bright = bright; this.hold = hold; this.ph = 0 }
  render(o) {
    let e = 0
    for (let i = 0; i < N; i++) {
      if (this.n++ < 0) { e = 1; continue }
      const t = this.n / FS; e = Math.min(1, t / 0.003) * (t < this.hold ? 1 : Math.exp(-(t - this.hold) / this.tau)); this.ph += this.w
      o[i] += (Math.sin(this.ph) + this.bright * Math.sin(2 * this.ph) * Math.exp(-t * 6) + this.bright * 0.5 * Math.sin(3.01 * this.ph) * Math.exp(-t * 14)) * e * this.amp
    }
    return e > 2e-4
  }
}

/* ───────── materials ───────── */

/** n modes scattered over a band: heavier and longer at the bottom, as in a real panel. */
const panel = (n, f0, f1, tau0, tau1, gain) => Array.from({ length: n }, (_, i) => { const u = i / (n - 1); return [f0 * Math.pow(f1 / f0, u) * (1 + 0.09 * R.bi()), lerp(tau0, tau1, Math.sqrt(u)) * (0.7 + 0.6 * R.uni()), gain * lerp(1, 0.35, u) * (0.5 + 0.8 * R.uni())] })
/** sheet folding: one hard hit, then buckles that thin out over `dur` */
const buckles = (dur, count, strength) => { const h = [[0, strength]]; for (let i = 0; i < count; i++) { const u = Math.pow(R.uni(), 1.8); h.push([0.002 + u * dur, strength * (0.12 + 0.5 * R.uni() ** 2) * (1 - u) ** 1.3 * (R.uni() < 0.5 ? -1 : 1)]) } return h }
/** a loose part bouncing to rest */
const bounces = (at, first, keep, n, strength) => { const h = []; let t = at, dt = first, a = strength; for (let i = 0; i < n; i++) { h.push([t, a]); t += dt; dt *= keep; a *= keep * 0.95 } return h }

const BUILD = {
  /** level 0..1 from the energy, mat what was hit, sharp 0..1 from the closing speed */
  crash(m, out) {
    const a = m.level, big = smooth(0.25, 0.9, a), T = 0.07 + 0.55 * big
    out(new Thump(0, lerp(120, 95, big), lerp(62, 34, big), lerp(0.05, 0.2, big), a * 0.85, 0.5))
    if (m.mat !== 'ground') {
      const stiff = m.sharp
      out(new Struck(panel(20, lerp(260, 130, big), 5200, lerp(0.03, 0.075, big), 0.006, 0.16), buckles(T, 5 + Math.round(95 * big), 2.6 * Math.pow(a, 0.85)), 0.1 + 0.28 * stiff))
      out(new Burst(0, 3600, 700, 0.6, 0.0008, 0.03 + 0.09 * big, a * (0.45 + 0.5 * stiff)))
      // glass, plastic and sheet all giving way at once: a dense hiss of small fractures under the main crunch
      if (big > 0.2) out(new Shower(0, T * 1.5, Math.round(160 * big), 500, 6200, 0.002, 0.012, 0.3 * a, 1.5))
      if (big > 0.1) out(new Struck(panel(9, 90, 620, 0.16, 0.05, 0.13), buckles(T * 1.4, 6 + Math.round(12 * big), a), 0.05))
    }
    if (m.mat === 'concrete' || m.mat === 'stone') { out(new Burst(0, 900, 260, 0.6, 0.001, 0.05 + 0.05 * big, a * 0.7)); if (a > 0.3) out(new Shower(0.04, 0.5 + 0.6 * big, Math.round(40 * a), 700, 3200, 0.002, 0.006, 0.1 * a)) }
    if (m.mat === 'metal') out(new Struck(panel(11, 210, 3100, 0.42, 0.12, 0.09), buckles(0.09, 5, 0.5 + a), 0.05))
    if (m.mat === 'wood') out(new Struck(panel(8, 170, 1500, 0.035, 0.012, 0.28), buckles(0.06, 6, a), 0.2))
    if (m.mat === 'glass') BUILD.glass({ level: 0.4 + 0.6 * a }, out)
    // trim, clips and lamp shards landing around the car
    if (a > 0.32) { const n = 1 + Math.round(4 * big); for (let i = 0; i < n; i++) out(new Struck(panel(5, 380, 2600, 0.02, 0.006, 0.22), bounces(0.18 + R.uni() * 0.6 * (0.5 + big), 0.09 + 0.12 * R.uni(), 0.72, 7, 0.16 + 0.3 * a * R.uni()), 0.15)) }
  },
  /** a body panel or trim piece let go and skipped along the road */
  part(m, out) { const s = 0.3 + 0.7 * m.level; out(new Struck(panel(12, 240, 4200, 0.1, 0.02, 0.15), [...bounces(0, 0.24, 0.76, 9, s), ...bounces(0.07, 0.19, 0.8, 8, s * 0.5)], 0.18)); out(new Burst(0.1, 2600, 1300, 0.9, 0.08, 0.4, 0.12 * s)) },
  glass(m, out) {
    const a = m.level
    out(new Burst(0, 7200, 3200, 0.6, 0.0004, 0.022, a * 0.7, 'band')); out(new Struck(panel(8, 1900, 7800, 0.03, 0.012, 0.14), buckles(0.03, 9, a), 0.2))
    out(new Shower(0.004, 0.16, Math.round(60 * a), 2600, 11000, 0.003, 0.02, 0.17 * a, 1.6)); out(new Shower(0.12, 0.95, Math.round(70 * a), 3000, 9500, 0.004, 0.028, 0.075 * a, 1.5))
  },
  rail(m, out) {
    // W-beam between posts: long low modes with a shimmering top
    const a = m.level
    out(new Thump(0, 130, 58, 0.07, a * 0.6, 0.5)); out(new Struck(panel(18, 145, 4300, 0.75, 0.14, 0.085), buckles(0.16, 14, 0.5 + a), 0.12)); out(new Burst(0, 2600, 800, 0.7, 0.001, 0.05, a * 0.45))
  },
  prop(m, out) {
    const a = m.level, s = 0.35 + a
    const P = {
      cone: () => { out(new Struck(panel(4, 210, 900, 0.022, 0.008, 0.45), bounces(0, 0.13, 0.75, 6, s * 0.7), 0.3)); out(new Burst(0, 700, 300, 0.8, 0.001, 0.02, a * 0.5)) },
      barrel: () => { out(new Struck(panel(9, 105, 1250, 0.16, 0.04, 0.24), bounces(0, 0.2, 0.7, 5, s), 0.08)); out(new Thump(0, 130, 70, 0.08, a * 0.5)) },
      bin: () => { out(new Struck(panel(14, 260, 3600, 0.13, 0.03, 0.15), bounces(0, 0.16, 0.74, 7, s), 0.12)); out(new Shower(0.05, 0.5, 14, 500, 2200, 0.003, 0.012, 0.1)) },
      hydrant: () => { out(new Struck(panel(8, 640, 5200, 0.32, 0.08, 0.2), [[0, s * 1.2]], 0.05)); out(new Thump(0, 150, 60, 0.06, a * 0.7)); out(new Burst(0.05, 1500, 2600, 0.5, 0.12, 1.1, 0.3 * a)) },
      lamp: () => { out(new Struck(panel(9, 78, 1900, 1.1, 0.2, 0.15), [[0, s], [0.05, -s * 0.5]], 0.04)); out(new Thump(0, 120, 55, 0.08, a * 0.6)); if (a > 0.4) BUILD.glass({ level: 0.4 }, out) },
      bollard: () => { out(new Struck(panel(7, 190, 2500, 0.3, 0.07, 0.2), [[0, s]], 0.08)); out(new Thump(0, 130, 60, 0.06, a * 0.6)) },
      sign: () => { out(new Struck(panel(10, 170, 3300, 0.42, 0.08, 0.13), [[0, s], [0.034, -s * 0.6], [0.071, s * 0.5], [0.12, -s * 0.3]], 0.1)) },
      bench: () => { out(new Struck(panel(7, 160, 1300, 0.04, 0.014, 0.32), buckles(0.09, 6, s), 0.25)); out(new Struck(panel(5, 420, 2900, 0.12, 0.04, 0.12), bounces(0.04, 0.15, 0.7, 4, s * 0.6))) },
      tyrestack: () => { out(new Thump(0, 105, 58, 0.09, a * 0.9, 0.6)); out(new Struck(panel(4, 88, 420, 0.05, 0.018, 0.4), bounces(0, 0.22, 0.72, 5, s * 0.8), 0.12)) },
      cafe_table: () => { out(new Struck(panel(10, 480, 5200, 0.16, 0.04, 0.13), bounces(0, 0.11, 0.8, 9, s), 0.06)); out(new Shower(0.05, 0.7, 24, 2400, 7600, 0.006, 0.03, 0.09)) },
    }
    P.trafficlight = P.lamp; P.mailbox = P.bin
    ;(P[m.kind] ?? P.bin)()
  },
  blowout(m, out) {
    out(new Burst(0, 2400, 380, 0.5, 0.0004, 0.028, 1.5)); out(new Thump(0, 170, 48, 0.09, 1, 0.9)); out(new Burst(0.02, 5200, 1500, 0.8, 0.01, 0.32, 0.45))
  },
  /** suspension compressing hard, or the floor meeting the road */
  bump(m, out) { const a = m.level; out(new Thump(0, 92, 47, 0.05 + 0.05 * a, a * 0.8, 0.45)); if (a > 0.45) out(new Struck(panel(6, 210, 1700, 0.03, 0.01, 0.12), buckles(0.04, 4, a), 0.3)) },
  /** kind 0 dual clutch, 1 dog box, 2 synchro lever */
  clunk(m, out) {
    const a = m.level
    if (m.kind === 0) { out(new Thump(0, 135, 82, 0.022, 0.34 * a, 0.35)); out(new Struck(panel(5, 520, 2600, 0.008, 0.003, 0.2), [[0, a * 0.6], [0.016, -a * 0.35]], 0.15)) }
    else if (m.kind === 1) { out(new Thump(0, 160, 74, 0.035, 0.5 * a, 0.5)); out(new Struck(panel(8, 420, 4300, 0.022, 0.006, 0.2), [[0, a], [0.011, -a * 0.6], [0.031, a * 0.3]], 0.12)) }
    else { out(new Struck(panel(6, 340, 2300, 0.012, 0.004, 0.24), [[0, a * 0.5], [0.075, a]], 0.15)); out(new Thump(0.075, 120, 70, 0.03, 0.35 * a)) }
  },
  /** dog teeth skating over each other */
  grind(m, out) { const h = []; let t = 0; while (t < 0.34) { h.push([t, (0.35 + 0.65 * R.uni()) * (1 - t * 2)]); t += (1 / m.hz) * (0.8 + 0.4 * R.uni()) } out(new Struck(panel(9, 560, 5400, 0.011, 0.004, 0.13), h, 0.5)); out(new Burst(0, 2600, 1700, 1.1, 0.01, 0.13, 0.25)) },
  horn(m, out) { out(new Horn(m.notes, m.level, m.hold ?? 0.4)) },
  shout(m, out) {
    const s = m.size ?? R.pick([1, 1.04, 1.16, 1.2]), hi = s > 1.1, b = (hi ? 290 : 170) * (0.9 + 0.25 * R.uni()), amp = m.level
    const kind = m.kind ?? R.pick(['hey', 'whoa', 'oi', 'watch'])
    if (kind === 'hey') out(new Shout(0, { from: 'ae', to: 'i', dur: 0.34 + 0.12 * R.uni(), f0: b * 1.25, f1: b * 1.6, f2: b * 1.05, size: s, breath: 0.5, amp }))
    else if (kind === 'whoa') out(new Shout(0, { from: 'u', to: 'o', dur: 0.55 + 0.2 * R.uni(), f0: b, f1: b * 1.7, f2: b * 0.95, size: s, breath: 0.12, amp }))
    else if (kind === 'oi') out(new Shout(0, { from: 'o', to: 'i', dur: 0.36, f0: b * 1.2, f1: b * 1.55, f2: b * 1.2, size: s, breath: 0.1, amp }))
    else if (kind === 'watch') { out(new Shout(0, { from: 'u', to: 'a', dur: 0.24, f0: b * 1.3, f1: b * 1.5, f2: b * 1.4, size: s, breath: 0.2, amp })); out(new Burst(0.23, 3600, 3000, 1.2, 0.006, 0.03, amp * 0.25)); out(new Shout(0.33, { from: 'ae', to: 'u', dur: 0.34, f0: b * 1.5, f1: b * 1.7, f2: b, size: s, breath: 0.1, amp })) }
    else out(new Shout(0, { from: 'a', to: 'ae', dur: 0.7 + 0.35 * R.uni(), f0: b * 2, f1: b * 2.9, f2: b * 2.1, size: s, breath: 0.3, strain: 0.45, amp, onset: 0.06 }))
  },
  splash(m, out) { const a = m.level; out(new Burst(0, 1500, 500, 0.5, 0.012, 0.16 + 0.25 * a, a * 0.8)); out(new Burst(0.02, 6000, 3400, 0.5, 0.03, 0.35, a * 0.35)); out(new Thump(0, 110, 55, 0.09, a * 0.6)); out(new Shower(0.12, 0.9, Math.round(36 * a), 500, 2100, 0.006, 0.02, 0.09 * a, 1.3)) },
  whoosh(m, out) { out(new Burst(0, 500, 1400, 0.7, 0.07, 0.12, m.level)) },
  click(m, out) { out(new Struck([[1850, 0.006, 0.5], [3700, 0.003, 0.3], [620, 0.01, 0.35]], [[0, 0.5]], 0.2)); out(new Ping(0.004, 988, 0.05, 0.09, 0.2)) },
  hover(m, out) { out(new Struck([[2600, 0.004, 0.4], [5200, 0.002, 0.2]], [[0, 0.16]], 0.1)) },
  /** countdown: a struck, slightly glassy tone an octave below the go */
  beep(m, out) { const f = 440; out(new Ping(0, f, 0.09, 0.3, 0.45, 0.2)); out(new Ping(0, f * 1.5, 0.05, 0.08, 0.2, 0.1)); out(new Thump(0, 110, 55, 0.09, 0.4, 0.15)) },
  go(m, out) { for (const [f, a] of [[880, 0.26], [1108.7, 0.12], [1318.5, 0.12]]) out(new Ping(0, f, 0.4, a, 0.5, 0.45)); out(new Thump(0, 130, 40, 0.28, 0.75, 0.3)); out(new Burst(0, 5000, 1200, 0.5, 0.002, 0.3, 0.22)) },
  stinger(m, out) {
    const chord = (at, root, ivs, dur, amp, o) => ivs.forEach((iv) => out(new Note(at, root * Math.pow(2, iv / 12), dur, amp, o)))
    const rise = (dur, amp) => out(new Burst(0, 6000, 700, 0.8, dur, dur * 0.45, amp))
    const A = 110
    switch (m.kind) {
      case 'lap': chord(0, A * 2, [0, 7, 12], 0.09, 0.2, { cut: 3000 }); chord(0.14, A * 2, [3, 10, 15], 0.2, 0.2, { cut: 3400 }); out(new Thump(0.14, 120, 48, 0.12, 0.4)); break
      case 'best': [0, 3, 7, 12, 15].forEach((iv, i) => out(new Ping(i * 0.065, A * 4 * Math.pow(2, iv / 12), 0.35, 0.16, 0.6))); chord(0.33, A * 2, [0, 7, 12, 15], 0.4, 0.17, { cut: 4200 }); break
      case 'final': rise(0.5, 0.12); [0, 0.16, 0.32].forEach((t) => chord(t, A, [0, 12, 19], 0.07, 0.24, { cut: 2600, sub: 0.3 })); chord(0.48, A, [8, 15, 20, 24], 0.6, 0.2, { cut: 3800, sub: 0.3, release: 0.4 }); out(new Thump(0.48, 130, 38, 0.3, 0.8)); break
      case 'up': out(new Ping(0, A * 4 * 1.4983, 0.09, 0.15, 0.5)); out(new Ping(0.075, A * 8, 0.22, 0.17, 0.5)); break
      case 'down': out(new Ping(0, A * 4, 0.09, 0.13, 0.4)); out(new Ping(0.085, A * 4 * 0.7937, 0.2, 0.13, 0.4)); break
      case 'win': rise(0.4, 0.14); [[0, [0, 7, 12]], [0.2, [0, 7, 12]], [0.4, [3, 10, 15]], [0.6, [5, 12, 17]], [0.95, [7, 14, 19, 23]]].forEach(([t, c]) => chord(t, A * 2, c, t > 0.9 ? 1.4 : 0.13, 0.19, { cut: 4400, release: t > 0.9 ? 0.8 : 0.15, sub: 0.25 })); [0, 0.4, 0.95].forEach((t) => out(new Thump(t, 130, 40, 0.25, 0.7))); for (let i = 0; i < 9; i++) out(new Ping(1 + i * 0.07, A * 8 * Math.pow(2, [0, 3, 7, 10, 12, 15, 19, 22, 24][i] / 12), 0.4, 0.07, 0.5)); break
      case 'finish': [[0, [0, 7, 12]], [0.22, [-2, 5, 10]], [0.44, [-4, 3, 8, 12]]].forEach(([t, c]) => chord(t, A * 2, c, t > 0.4 ? 1.1 : 0.16, 0.18, { cut: 3000, release: 0.5, sub: 0.25 })); out(new Thump(0.44, 120, 40, 0.3, 0.6)); break
    }
  },
}

class Fx extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.voices = []
    this.port.onmessage = (e) => {
      const m = e.data
      if (m.t === 'stop') { for (const v of this.voices) if (v.id === m.id) v.v.stop?.(); return }
      if (m.t === 'clear') { this.voices.length = 0; return }
      BUILD[m.t]?.(m, (v) => { if (this.voices.length >= MAX_VOICES) this.voices.shift(); this.voices.push({ v, slot: m.slot ?? 0, id: m.id, gain: m.gain ?? 1 }) })
    }
    this.sum = Array.from({ length: options.numberOfOutputs }, () => new Float32Array(N)); this.used = new Uint8Array(options.numberOfOutputs)
    this.dc = new Float64Array(options.numberOfOutputs * 2)
    this.tmp = new Float32Array(N)
  }
  process(_, outputs) {
    const vs = this.voices, k = 1 - TAU * 18 / FS
    if (vs.length) for (let i = 0; i < N; i++) noiseBuf[i] = R.bi()
    for (const s of this.sum) s.fill(0)
    for (let i = vs.length - 1; i >= 0; i--) {
      const e = vs[i], s = this.sum[e.slot], t = this.tmp
      t.fill(0)
      const alive = e.v.render(t)
      for (let j = 0; j < N; j++) s[j] += t[j] * e.gain
      this.used[e.slot] = 40
      if (!alive) vs.splice(i, 1)
    }
    for (let o = 0; o < outputs.length; o++) {
      if (!this.used[o]) continue
      this.used[o]--
      const s = this.sum[o], out = outputs[o], d = this.dc
      for (let j = 0; j < N; j++) { const x = soft(s[j]), y = x - d[o * 2] + k * d[o * 2 + 1]; d[o * 2] = x; d[o * 2 + 1] = y; for (let c = 0; c < out.length; c++) out[c][j] = y }
    }
    return true
  }
}
registerProcessor('fx', Fx)
