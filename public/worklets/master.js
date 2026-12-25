/**
 * Final mix. Inputs: 0 effects, 1 engine, 2 ambience, 3 music, 4 interface, 5 reverb. Output: stereo.
 * A slow compressor evens out engine and ambience but leaves impacts alone. Crashes push the engine down for a moment,
 * the car pushes ambience and music down, and a look-ahead limiter holds the sum under the ceiling whatever happens.
 * The limiter reads 4 ms ahead, so it never has to clip.
 */
import { clamp, FS, smooth, TAU } from './dsp.js'
const N = 128, SUB = 32, AHEAD = 6, CEIL = 0.82
const NONE = new Float32Array(N)

class Master extends AudioWorkletProcessor {
  constructor() {
    super()
    this.env = [0, 0]; this.duck = [1, 1, 1]
    this.line = [new Float32Array(1024), new Float32Array(1024)]; this.w = 0
    /** gain each upcoming sub-block needs, newest last */
    this.need = new Float64Array(AHEAD + 1).fill(1); this.g = 1; this.comp = 1; this.rms = 0; this.dc = new Float64Array(4)
    this.meter = { peak: 0, reduction: 1, sum: 0, n: 0 }
    this.port.onmessage = () => { const m = this.meter; this.port.postMessage({ peak: m.peak, reduction: m.reduction, rms: Math.sqrt(m.sum / Math.max(1, m.n)) }); m.peak = 0; m.reduction = 1; m.sum = 0; m.n = 0 }
  }
  process(inputs, outputs) {
    const ch = (i, c) => inputs[i]?.[c] ?? inputs[i]?.[0] ?? NONE
    const [oL, oR] = outputs[0], dt = N / FS, d = this.duck
    const f0 = ch(0, 0), f1 = ch(0, 1), e0 = ch(1, 0), e1 = ch(1, 1), a0 = ch(2, 0), a1 = ch(2, 1), m0 = ch(3, 0), m1 = ch(3, 1), u0 = ch(4, 0), u1 = ch(4, 1), r0 = ch(5, 0), r1 = ch(5, 1)
    let pf = 0, pe = 0
    for (let i = 0; i < N; i++) { const f = Math.abs(f0[i]) + Math.abs(f1[i]), e = Math.abs(e0[i]) + Math.abs(e1[i]); if (f > pf) pf = f; if (e > pe) pe = e }
    const follow = (v, x) => v + (x - v) * (1 - Math.exp(-dt / (x > v ? 0.006 : 0.28)))
    this.env[0] = follow(this.env[0], pf * 0.5); this.env[1] = follow(this.env[1], pe * 0.5)
    const hit = smooth(0.3, 0.9, this.env[0]), loud = smooth(0.12, 0.7, Math.max(this.env[0], this.env[1]))
    const t0 = 1 - 0.62 * hit, t1 = 1 - 0.3 * loud - 0.25 * hit, t2 = 1 - 0.38 * loud - 0.2 * hit
    const g0 = d[0], g1 = d[1], g2 = d[2]; d[0] = t0; d[1] = t1; d[2] = t2
    const comp0 = this.comp, over = this.rms / 0.2
    const compT = over > 1 ? Math.pow(over, -0.45) : 1; this.comp += (compT - this.comp) * (1 - Math.exp(-dt / (compT < this.comp ? 0.02 : 0.22)))

    const [l0, l1] = this.line, M = this.meter, kdc = 1 - TAU * 15 / FS, dc = this.dc
    let sq = 0
    for (let b = 0; b < N / SUB; b++) {
      let peak = 0
      const at = this.w
      for (let i = b * SUB; i < (b + 1) * SUB; i++) {
        const u = i / N, ge = g0 + (t0 - g0) * u, ga = g1 + (t1 - g1) * u, gm = g2 + (t2 - g2) * u, gc = comp0 + (this.comp - comp0) * u
        let x = (e0[i] * ge + a0[i] * ga + r0[i] * ge) * gc + f0[i] + m0[i] * gm + u0[i], y = (e1[i] * ge + a1[i] * ga + r1[i] * ge) * gc + f1[i] + m1[i] * gm + u1[i]
        // one bad sample must not poison the filters for the rest of the session
        if (!(x > -99 && x < 99)) x = 0; if (!(y > -99 && y < 99)) y = 0
        dc[0] = x - dc[1] + kdc * dc[0]; dc[1] = x; dc[2] = y - dc[3] + kdc * dc[2]; dc[3] = y
        const w = this.w = (this.w + 1) & 1023, L = dc[0], R = dc[2]
        l0[w] = L; l1[w] = R; sq += L * L + R * R
        const p = Math.max(Math.abs(L), Math.abs(R)); if (p > peak) peak = p
      }
      const need = this.need; for (let k = 0; k < AHEAD; k++) need[k] = need[k + 1]
      need[AHEAD] = peak > CEIL ? CEIL / peak : 1
      // the gain at both ends of the outgoing sub-block already satisfies every peak inside it
      let min = 1; for (let k = 0; k <= AHEAD; k++) if (need[k] < min) min = need[k]
      const from = this.g, to = min < from ? min : from + (min - from) * (1 - Math.exp(-SUB / (0.12 * FS))); this.g = to
      if (to < M.reduction) M.reduction = to
      for (let i = 0; i < SUB; i++) {
        const r = (at + 1 + i - (AHEAD - 1) * SUB) & 1023, g = from + (to - from) * (i / SUB), L = l0[r] * g, R = l1[r] * g
        oL[b * SUB + i] = L; oR[b * SUB + i] = R
        const p = Math.max(Math.abs(L), Math.abs(R)); if (p > M.peak) M.peak = p; M.sum += (L * L + R * R) / 2; M.n++
      }
    }
    this.rms = Math.sqrt(this.rms * this.rms * 0.985 + (sq / (2 * N)) * 0.015)
    return true
  }
}
registerProcessor('master', Master)
