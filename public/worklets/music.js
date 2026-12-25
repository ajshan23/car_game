/**
 * The score: 124 bpm in A minor, written as it plays. A 16-step sequencer drives a small synth. States pick which layers
 * are open and changes land on the bar, so intro, menu and race are one continuous piece. `energy` opens filters and
 * adds the lead. Everything rides on a kick-shaped duck to keep the low end clear.
 */
import { blep, FS, kRate, lerp, noise, Rand, smooth, soft, SVF, tc, TAU } from './dsp.js'

const N = 128, BPM = 124, STEP = (60 / BPM / 4) * FS
/** scratch blocks: all processors share one thread and run one after another */
const [KICK, DUCK, PL, PR, AL, AR, ONE, TWO, MONO, HATS, NZ] = Array.from({ length: 11 }, () => new Float32Array(N))
const hz = (semi) => 110 * Math.pow(2, semi / 12) // 0 = A2
/** chords as [root, tones...], semitones from A2 */
const AM = [0, 0, 3, 7, 10], F = [-4, -4, 0, 3, 7], C = [3, 3, 7, 10, 14], G = [-2, -2, 2, 5, 9], DM = [5, 5, 8, 12, 15], EM = [-5, -5, -2, 2, 5], BB = [1, 1, 5, 8, 12]
const PROGRESSIONS = [[AM, AM, F, G], [AM, C, F, G], [DM, F, AM, EM], [AM, G, F, F], [F, G, AM, AM], [DM, AM, BB, EM]]
const BASS = ['x..x..x.x..x..x.', 'x.xx.xx.x.xx.xx.', 'x...x..xx...x.x.', '..x...x...x...x.', 'xxx.xxx.xxx.xxx.']
//               pad  arp  bass kick clap hat  lead
const LAYERS = {
  off: [0, 0, 0, 0, 0, 0, 0], intro: [1, 0.3, 0.25, 0, 0, 0, 0.35], menu: [0.75, 0.42, 0.5, 0.45, 0, 0.25, 0.12], garage: [0.8, 0.3, 0.35, 0, 0, 0.15, 0],
  grid: [0.55, 0.45, 0.55, 0.6, 0, 0.5, 0], race: [0.5, 0.65, 0.95, 1, 0.8, 0.85, 0.5], finish: [1, 0.6, 0.45, 0, 0, 0.2, 0.6], roam: [0.7, 0.35, 0.4, 0.25, 0, 0.2, 0.15],
}

class Music extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [kRate('energy', 0.5, 0, 1), /** 0 open .. 1 heard through a wall (pause menu) */ kRate('muffle', 0, 0, 1)] }
  constructor() {
    super()
    this.R = new Rand(1984); this.state = 'off'; this.next = 'off'; this.lay = new Float64Array(7); this.tgt = LAYERS.off
    this.count = 0; this.step = 0; this.bar = 0; this.energy = 0.5
    this.prog = PROGRESSIONS[0]; this.chord = AM; this.bassPat = BASS[0]; this.arp = [0, 2, 3, 1, 4, 2, 3, 1]; this.motif = []
    this.pad = Array.from({ length: 8 }, (_, i) => ({ p: this.R.uni(), f: 110, det: 1 + (i % 2 ? 1 : -1) * (0.0028 + 0.0009 * i) })); this.padF = [new SVF(700, 0.8), new SVF(700, 0.8)]; this.lfo = 0
    this.pl = Array.from({ length: 5 }, () => ({ p: 0, f: 440, e: 0, a: 0, c: 0, pan: 0.5, flt: new SVF(1200, 1.6) })); this.pi = 0
    this.bs = { p: 0, q: 0, f: 55, e: 0, c: 0, flt: new SVF(300, 1.5) }
    this.ld = { p: 0, q: 0.4, f: 440, tf: 440, e: 0, on: 0, v: 0, flt: new SVF(1800, 0.9) }
    this.kick = { t: 9, a: 0 }; this.clap = { t: 9, a: 0, f: new SVF(1500, 0.9), b: new SVF(200, 2) }; this.hat = { e: 0, k: 0.999, f: new SVF(12500, 0.6), g: new SVF(9200, 1.5) }
    this.duck = 1; this.dl = [new Float32Array(65536), new Float32Array(65536)]; this.w = 0; this.fb = [0, 0]
    this.out = [new SVF(12000, 0.6), new SVF(12000, 0.6)]; this.dc = new Float64Array(4); this.sil = 0
    this.port.onmessage = (e) => { const m = e.data; if (m.t !== 'state') return; if (this.state === 'off' && this.next === 'off') { this.count = 0; this.step = 0; this.bar = 0 } this.next = m.state; if (m.now || this.state === 'off') this.enter() }
  }
  enter() { this.state = this.next; this.tgt = LAYERS[this.state] ?? LAYERS.off }
  newBar() {
    const R = this.R
    if (this.next !== this.state) this.enter()
    if (this.bar % 8 === 0) {
      this.prog = this.state === 'intro' ? PROGRESSIONS[0] : R.pick(PROGRESSIONS)
      this.bassPat = this.state === 'race' ? R.pick([BASS[0], BASS[1], BASS[2], BASS[4]]) : R.pick([BASS[2], BASS[3], BASS[0]])
      this.arp = Array.from({ length: 8 }, (_, i) => (i === 0 ? 0 : (R.uni() * 5) | 0)); this.arpMask = Array.from({ length: 16 }, (_, i) => i % 4 === 0 || R.uni() < 0.62)
      // one motif, played over all four chords: that is what makes it a tune
      this.motif = []; let s = R.pick([0, 2, 3]); while (s < 15) { this.motif.push([s, 1 + ((R.uni() * 4) | 0), R.pick([2, 3, 4, 5])]); s += R.pick([3, 4, 6]) }
    }
    this.chord = this.prog[this.bar % 4]; const c = this.chord
    for (let i = 0; i < 8; i++) this.pad[i].f = hz(c[1 + (i >> 1)] + (i < 2 ? 0 : 12))
    this.bar++
  }
  tick() {
    const s = this.step, R = this.R, L = this.tgt, c = this.chord, race = this.state === 'race', slow = this.state === 'intro' || this.state === 'garage'
    if (L[3] && s % 4 === 0) { this.kick.t = 0; this.kick.a = s === 0 ? 1 : 0.92 }
    if (L[3] && race && this.bar % 8 === 0 && s >= 13) { this.kick.t = 0; this.kick.a = 0.6 }
    if (L[4] && s % 8 === 4) { this.clap.t = 0; this.clap.a = 1 }
    if (L[5]) { const open = s % 4 === 2, on = race || open || R.uni() < 0.25; if (on) { this.hat.e = open ? 0.85 : 0.3 + 0.25 * R.uni(); this.hat.k = Math.exp(-1 / ((open ? 0.06 : 0.018) * FS)) } }
    if (this.bassPat[s] === 'x') { const b = this.bs; b.f = hz(c[0] - 12 + (s > 11 && R.uni() < 0.3 ? 12 : 0)); b.e = 1; b.c = 1 }
    if ((slow ? s % 2 === 0 : true) && this.arpMask?.[s]) {
      const v = this.pl[(this.pi = (this.pi + 1) % 5)], n = this.arp[(slow ? s >> 1 : s) % 8]
      v.f = hz(c[1 + (n % 4)] + 24 + (n > 3 ? 12 : 0)); v.e = 0.6 + 0.4 * (s % 4 === 0 ? 1 : R.uni()); v.c = 1; v.pan = 0.2 + 0.6 * R.uni()
    }
    if (L[6]) for (const m of this.motif) if (m[0] === s && (this.bar - 1) % 4 !== 3) { this.ld.tf = hz(c[Math.min(4, m[1])] + 24); this.ld.on = m[2] }
    if (this.ld.on > 0) this.ld.on--
  }
  process(_, outputs, q) {
    const [L, Rr] = outputs[0], R = this.R, lay = this.lay, k = 1 - Math.exp(-(N / FS) / 0.45)
    let sum = 0; for (let i = 0; i < 7; i++) { lay[i] += (this.tgt[i] - lay[i]) * k; sum += lay[i] }
    if (sum < 0.004) { this.sil++; if (this.sil > 1500) return true } else this.sil = 0
    this.energy += (q.energy[0] - this.energy) * 0.004
    const E = this.energy, mf = q.muffle[0]
    this.lfo += (TAU * 0.07 * N) / FS
    const pc = (320 + 700 * E + 260 * Math.sin(this.lfo)) * (this.state === 'intro' ? 1.4 : 1); this.padF[0].set(pc, 0.8); this.padF[1].set(pc * 1.06, 0.8)
    for (const v of this.pl) v.flt.set(480 + (1500 + 3600 * E) * v.c * v.c, 1.5)
    this.bs.flt.set(90 + (420 + 1300 * E) * this.bs.c ** 2, 1.4); this.ld.flt.set(1100 + 1500 * E, 0.9)
    const top = lerp(14000, 420, mf); this.of = this.of ? this.of + (top - this.of) * 0.05 : top; this.out[0].set(this.of, 0.6); this.out[1].set(this.of, 0.6)
    const [gp, ga, gb, gk, gc, gh, gl] = lay, D = Math.round(STEP * 3), gLead = gl * (0.35 + 0.65 * smooth(0.45, 0.85, E)), [d0, d1] = this.dl
    const kb = Math.exp(-1 / (0.13 * FS)), kc = Math.exp(-1 / (0.09 * FS)), ka = Math.exp(-1 / (0.16 * FS)), kac = Math.exp(-1 / (0.06 * FS)), kl = tc(0.06), kg = tc(0.02)

    /* the sequencer advances to the sample, the voices of one block share its notes */
    const kk = this.kick
    for (let i = 0; i < N; i++) {
      if (this.count <= 0) { if (this.step === 0) this.newBar(); this.tick(); this.step = (this.step + 1) % 16; this.count += STEP }
      this.count--
      const t = kk.t += 1 / FS
      KICK[i] = t < 0.45 && gk > 0.002 ? Math.sin(TAU * (47 * t + 2.97 * (1 - Math.exp(-t * 32)))) * Math.exp(-t * 9) * kk.a * Math.min(1, t * 900) * gk * 0.62 : 0
      DUCK[i] = t < 0.7 ? 1 - 0.55 * gk * Math.exp(-t * 11) : 1
    }
    noise(R, NZ)

    ONE.fill(0); TWO.fill(0); PL.fill(0); PR.fill(0)
    for (let j = 0; j < 8; j++) { const o = this.pad[j], inc = (o.f * o.det) / FS, y = j & 1 ? TWO : ONE; let ph = o.p; for (let i = 0; i < N; i++) { ph += inc; if (ph >= 1) ph -= 1; y[i] += 2 * ph - 1 - (ph < inc || ph > 1 - inc ? blep(ph, inc) : 0) } o.p = ph }
    this.padF[0].addLow(ONE, PL, 0.085 * gp); this.padF[1].addLow(TWO, PR, 0.085 * gp)

    AL.fill(0); AR.fill(0)
    for (const v of this.pl) {
      if (v.e < 1e-3) continue
      const inc = v.f / FS
      for (let i = 0; i < N; i++) { v.p += inc; if (v.p >= 1) v.p -= 1; let p2 = v.p + 0.42; if (p2 >= 1) p2 -= 1; ONE[i] = 2 * v.p - 1 - blep(v.p, inc) - (2 * p2 - 1 - blep(p2, inc)) }
      TWO.fill(0); v.flt.addLow(ONE, TWO, 0.16)
      for (let i = 0; i < N; i++) { v.a += (v.e - v.a) * 0.02; v.e *= ka; const y = TWO[i] * v.a; AL[i] += y * (1 - v.pan); AR[i] += y * v.pan }
      v.c *= Math.pow(kac, N)
    }

    MONO.fill(0)
    const b = this.bs
    if (b.e > 1e-3 && gb > 0.002) {
      const inc = b.f / FS
      for (let i = 0; i < N; i++) { b.p += inc; if (b.p >= 1) b.p -= 1; ONE[i] = 2 * b.p - 1 - blep(b.p, inc) }
      TWO.fill(0); b.flt.addLow(ONE, TWO, 1.6)
      for (let i = 0; i < N; i++) { b.q += inc; if (b.q >= 1) b.q -= 1; MONO[i] += (soft(TWO[i]) * 0.3 + Math.sin(b.q * TAU) * 0.26) * b.e * gb * DUCK[i]; b.e *= kb }
      b.c *= Math.pow(kc, N)
    }
    const cl = this.clap
    if (cl.t < 0.35 && gc > 0.002) {
      cl.f.setBand(NZ, ONE, 0.5); cl.b.setBand(NZ, TWO, 0.5)
      // three hands a hair apart, then the room
      for (let i = 0; i < N; i++) { const t = cl.t += 1 / FS, env = t < 0.024 ? 1 - (t % 0.012) / 0.012 : Math.exp(-(t - 0.024) * 21); MONO[i] += (ONE[i] * env + TWO[i] * Math.exp(-t * 24)) * gc * 0.5 }
    }
    if (this.hat.e > 1e-3) { this.hat.f.setBand(NZ, HATS, 0.9); this.hat.g.addBand(NZ, HATS, 0.5); for (let i = 0; i < N; i++) { this.hat.e *= this.hat.k; HATS[i] *= this.hat.e * gh * 0.13 } } else HATS.fill(0)

    const l = this.ld, singing = gLead > 0.01 && (l.on > 0 || l.e > 1e-3)
    ONE.fill(0)
    if (singing) {
      TWO.fill(0)
      for (let i = 0; i < N; i++) { l.f += (l.tf - l.f) * kg; l.v += 5.2 / FS; const f = (l.f * (1 + 0.004 * Math.sin(l.v * TAU))) / FS; l.p += f; if (l.p >= 1) l.p -= 1; l.q += f * 1.005; if (l.q >= 1) l.q -= 1; TWO[i] = 2 * l.p - 1 - blep(l.p, f) + 2 * l.q - 1 - blep(l.q, f * 1.005) }
      l.flt.addLow(TWO, ONE, gLead * 0.07)
      for (let i = 0; i < N; i++) { l.e += ((l.on > 0 ? 1 : 0) - l.e) * kl; ONE[i] *= l.e }
    }

    /* mix, with a ping-pong delay a dotted eighth long */
    let [f0, f1] = this.fb, w = this.w
    for (let i = 0; i < N; i++) {
      w = (w + 1) & 65535
      const r0 = d0[(w - D) & 65535], r1 = d1[(w - D) & 65535], lead = ONE[i], al = AL[i] * ga, ar = AR[i] * ga, k = DUCK[i], m = MONO[i] + KICK[i]
      f0 += 0.35 * (r0 - f0); f1 += 0.35 * (r1 - f1)
      d0[w] = al + lead * 0.7 + 0.42 * f1; d1[w] = ar * 0.6 + 0.42 * f0
      ONE[i] = soft((PL[i] * k + al + lead + r0 * 0.45 * k + m + HATS[i] * 0.8) * 0.9); TWO[i] = soft((PR[i] * k + ar + lead + r1 * 0.45 * k + m + HATS[i]) * 0.9)
    }
    this.fb[0] = f0; this.fb[1] = f1; this.w = w
    PL.fill(0); PR.fill(0); this.out[0].addLow(ONE, PL, 1); this.out[1].addLow(TWO, PR, 1)
    const dc = this.dc
    for (let i = 0; i < N; i++) { dc[0] = PL[i] - dc[1] + 0.9975 * dc[0]; dc[1] = PL[i]; dc[2] = PR[i] - dc[3] + 0.9975 * dc[2]; dc[3] = PR[i]; L[i] = dc[0]; Rr[i] = dc[2] }
    return true
  }
}
registerProcessor('music', Music)
