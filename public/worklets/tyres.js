/**
 * Everything a moving car makes besides its engine: tyre squeal, rolling noise per surface, wet spray, kerbs, brakes,
 * a shredded tyre, bodywork dragged along a wall, and wind. All continuous, all driven by k-rate parameters.
 *
 * Outputs: 0 road and bodywork (stereo, left and right wheels), 1 wind (stereo).
 */
import { clamp, FS, kRate, lerp, Modes, noise, Rand, smooth, soft, SVF, TAU } from './dsp.js'

const N = 128, WAVE = 1024
/** scratch blocks: all processors share one thread and run one after another */
const [NA, NB, NS, YL, YR, YC, T0, T1] = Array.from({ length: 8 }, () => new Float32Array(N))
/** Stick-slip cycle: the tread is dragged along (slow ramp), lets go (fast return) and rings. */
const STICK = new Float32Array(WAVE + 1)
for (let i = 0; i <= WAVE; i++) {
  const t = i / WAVE
  STICK[i] = 0.62 * Math.sin(TAU * t) + 0.3 * Math.sin(2 * TAU * t + 0.6) + 0.2 * Math.sin(3 * TAU * t + 1.3) + 0.11 * Math.sin(4 * TAU * t + 0.2) + 0.06 * Math.sin(6 * TAU * t + 2)
}
const PARAMS = ['speed', 'squealF', 'squealR', 'slideF', 'slideR', 'loadF', 'loadR', 'roll', 'gravel', 'grass', 'kerb', 'wet', 'wind', 'scrape', 'scrapeSpeed', 'brake', 'flat', 'wheelHz']

class Tyres extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [...PARAMS.map((n) => kRate(n)), kRate('doppler', 1, 0.2, 2.5), kRate('active', 0, 0, 1)] }
  constructor(options) {
    super()
    const R = this.rand = new Rand(options.processorOptions?.seed ?? 7)
    this.s = Object.fromEntries(PARAMS.map((n) => [n, 0])); this.dop = 1; this.on = 0
    /** four tyres, each with its own drifting pitch, so two never beat in step */
    this.t = Array.from({ length: 4 }, (_, i) => ({ ph: R.uni(), drift: 0, target: 0, amp: 0, det: 1 + (i % 2 ? 0.031 : -0.024) + 0.01 * R.bi(), bp: new SVF(900, 2.2), rough: new SVF(700, 1.1) }))
    this.rollL = new SVF(900, 0.5); this.rollR = new SVF(900, 0.5); this.rumble = new SVF(110, 0.9)
    this.sprayL = new SVF(5200, 0.5); this.sprayR = new SVF(5200, 0.5)
    /** two resonances retuned at random every block, so no two stones sound alike */
    this.grit = [new SVF(2000, 4), new SVF(3500, 4)]
    this.crunch = new SVF(520, 0.7); this.swish = new SVF(1100, 0.5); this.clod = new Modes(2); this.clod.set(0, 88, 0.03, 0.8); this.clod.set(1, 160, 0.018, 0.5)
    this.kph = 0; this.kbody = new Modes(4); [[92, 0.02, 0.9], [185, 0.014, 0.7], [390, 0.008, 0.45], [860, 0.004, 0.25]].forEach(([h, t, g], i) => this.kbody.set(i, h, t, g))
    this.metal = new Modes(9); [[318, 0.02, 0.5], [506, 0.024, 0.55], [811, 0.02, 0.6], [1287, 0.018, 0.6], [1893, 0.014, 0.55], [2741, 0.011, 0.5], [3980, 0.008, 0.4], [5420, 0.006, 0.3], [7300, 0.004, 0.2]].forEach(([h, t, g], i) => this.metal.set(i, h, t, g * 0.3))
    this.grind = new SVF(1900, 0.7); this.grindT = 0; this.chatter = 0; this.chatPh = 0
    this.bph = 0; this.bam = 0; this.fph = 0; this.flap = 0; this.flapBody = new Modes(3); [[62, 0.035, 1], [128, 0.02, 0.6], [410, 0.006, 0.3]].forEach(([h, t, g], i) => this.flapBody.set(i, h, t, g))
    this.wL = new SVF(400, 0.6); this.wR = new SVF(430, 0.6); this.wh = new SVF(1500, 6); this.gust = [0, 0, 0]; this.gustT = [0, 0, 0]; this.pink = [0, 0]
    this.dc = [0, 0, 0, 0]
  }
  process(_, outputs, q) {
    if (q.active[0] < 0.5) { this.on = 0; return true }
    const oL = outputs[0][0], oR = outputs[0][1] ?? outputs[0][0], wL = outputs[1][0], wR = outputs[1][1] ?? outputs[1][0]
    const R = this.rand, s = this.s, dt = N / FS, k = 1 - Math.exp(-dt / 0.018), on0 = this.on
    this.on = Math.min(1, this.on + dt / 0.04)
    for (let i = 0; i < PARAMS.length; i++) { const n = PARAMS[i]; s[n] += (q[n][0] - s[n]) * k }
    this.dop += (q.doppler[0] - this.dop) * k
    const dop = this.dop, v = Math.max(0, s.speed), vn = clamp(v / 60, 0, 1.4)

    /* squeal: pitch climbs with slip and speed and drops with load; past the peak it breaks up into a roar */
    let anySqueal = false
    for (let i = 0; i < 4; i++) {
      const t = this.t[i], front = i < 2, sq = front ? s.squealF : s.squealR, slide = front ? s.slideF : s.slideR, load = clamp(front ? s.loadF : s.loadR, 0.2, 2.5)
      if (R.uni() < 0.09) t.target = R.bi()
      t.drift += (t.target - t.drift) * 0.06
      const hz = (front ? 760 : 640) * Math.pow(load, -0.22) * (0.86 + 0.3 * vn) * (1 + 0.13 * clamp(slide, 0, 2)) * t.det * (1 + 0.035 * t.drift) * dop
      t.inc = hz / FS; t.a0 = t.amp; t.amp = sq * (0.78 + 0.22 * t.drift)
      t.tonal = lerp(1, 0.45, clamp(slide * 0.6, 0, 1)); t.noisy = lerp(0.25, 1.1, clamp(slide * 0.7, 0, 1)); t.jit = 0.02 + 0.09 * clamp(slide, 0, 1.5)
      t.bp.set(hz * 1.9, 1.1); t.rough.set(hz * 1.25, 0.8)
      if (sq > 0.004 || t.amp > 0.004) anySqueal = true
    }
    /* rolling: tread block noise centred near 1 kHz, louder with roughly v^1.5 */
    const roll = s.roll * 0.3 * Math.pow(vn, 1.4)
    this.rollL.set((620 + 520 * vn) * dop, 0.5); this.rollR.set((640 + 520 * vn) * dop, 0.5)
    const rumble = roll * 1.3, spray = s.wet * 0.42 * Math.pow(vn, 1.2)
    const grit = s.gravel, grain = clamp((s.gravel * v * 26) / FS, 0, 0.12), grass = s.grass * clamp(v / 18, 0, 1), clod = clamp((s.grass * v * 1.1) / FS, 0, 0.01)
    if (grit > 0.002) { this.grit[0].set(R.log(900, 3200) * dop, 3.5); this.grit[1].set(R.log(2200, 7500) * dop, 3) }
    const kInc = clamp((v / 0.34) * dop, 0, 420) / FS, kerb = s.kerb * clamp(v / 8, 0, 1)
    const scr = s.scrape, ssp = clamp(s.scrapeSpeed / 30, 0, 1.3); this.grindT += (R.bi() - this.grindT) * 0.12; this.grind.set((900 + 2600 * ssp) * (1 + 0.45 * this.grindT) * dop, 0.7)
    const chatInc = (18 + 95 * ssp) / FS
    const brake = s.brake, bInc = (2380 * dop) / FS; if (R.uni() < 0.1) this.bam = 0.6 + 0.4 * R.uni()
    const flat = s.flat * clamp(v / 4, 0, 1), fInc = clamp(s.wheelHz * dop, 0, 60) / FS

    const wind = s.wind, windA = 0.62 * wind * Math.pow(vn, 1.9)
    for (let i = 0; i < 3; i++) { if (R.uni() < 0.03) this.gustT[i] = R.bi(); this.gust[i] += (this.gustT[i] - this.gust[i]) * 0.02 }
    this.wL.set(180 + 1250 * vn * (1 + 0.25 * this.gust[0]), 0.55); this.wR.set(180 + 1250 * vn * (1 + 0.25 * this.gust[1]), 0.55)
    this.wh.set(900 + 900 * vn + 120 * this.gust[2], 5)
    const whistle = windA * 0.22 * smooth(0.55, 1, vn), gl = windA * (1 + 0.3 * this.gust[0]), gr = windA * (1 + 0.3 * this.gust[1])
    const dc = this.dc, kdc = 1 - TAU * 20 / FS

    noise(R, NA); noise(R, NB)
    YL.fill(0); YR.fill(0); YC.fill(0)
    if (roll > 1e-4) { for (let i = 0; i < N; i++) NS[i] = NA[i] + NB[i]; this.rollL.addBand(NA, YL, roll); this.rollR.addBand(NB, YR, roll); this.rumble.addBand(NS, YC, rumble) }
    if (spray > 1e-4) { this.sprayL.addBand(NA, YL, spray); this.sprayR.addBand(NB, YR, spray) }
    if (anySqueal) for (let j = 0; j < 4; j++) {
      const t = this.t[j], nz = j & 1 ? NA : NB, near = j & 1 ? YR : YL, far = j & 1 ? YL : YR, da = (t.amp - t.a0) / N
      if (t.a0 + t.amp < 0.002) continue
      let ph = t.ph
      for (let i = 0; i < N; i++) { const n = nz[i]; ph += t.inc * (1 + t.jit * n); if (ph >= 1) ph -= 1; const tone = STICK[(ph * WAVE) | 0]; T1[i] = tone * t.tonal * (0.75 + 3 * n * t.jit); T0[i] = tone + n * 1.2 }
      t.ph = ph; t.bp.addBand(T0, T1, 0.45); t.rough.addBand(nz, T1, t.noisy * 0.8)
      for (let i = 0; i < N; i++) { const y = T1[i] * (t.a0 + da * i) * 0.3; near[i] += y; far[i] += y * 0.35 }
    }
    if (grit > 0.002) {
      for (let i = 0; i < N; i++) { T0[i] = R.uni() < grain ? R.bi() * (0.4 + R.uni()) : 0; T1[i] = NB[i] * (0.7 + 0.5 * NA[i]) }
      this.grit[0].addBand(T0, YC, 1.5 * grit); this.grit[1].addBand(T0, YC, 1.5 * grit); this.crunch.addBand(T1, YC, grit * clamp(v / 14, 0, 1) * 0.3)
    }
    if (grass > 0.002) { for (let i = 0; i < N; i++) T0[i] = R.uni() < clod ? 0.5 + R.uni() : 0; this.swish.addBand(NA, YC, grass * 0.16); this.clod.add(T0, YC, grass * 0.32) }
    if (kerb > 0.002) {
      // each rib is a short bump; the body of the car answers with its own low modes
      for (let i = 0; i < N; i++) { this.kph += kInc; T0[i] = 0; if (this.kph >= 1) { this.kph -= 1; T0[i] = 0.8 + 0.4 * R.uni() } }
      this.kbody.add(T0, YC, kerb * 0.27)
    }
    if (scr > 0.002) {
      // metal catches and releases along the wall: bursts of friction noise ringing the panels
      const g = scr * (0.35 + 0.65 * Math.min(1, ssp)) * 0.32; T1.fill(0)
      for (let i = 0; i < N; i++) { this.chatPh += chatInc * (1 + 0.6 * NB[i]); if (this.chatPh >= 1) { this.chatPh -= 1; this.chatter = 0.35 + 0.65 * R.uni() } this.chatter *= 0.9985; T0[i] = NA[i] * (0.35 + this.chatter); NS[i] = (0.3 + this.chatter) * g }
      this.metal.add(T0, T1, 0.32); this.grind.addBand(T0, T1, 0.6)
      for (let i = 0; i < N; i++) YC[i] += T1[i] * NS[i]
    }
    if (brake > 0.002) for (let i = 0; i < N; i++) { this.bph += bInc * (1 + 0.003 * NB[i]); if (this.bph >= 1) this.bph -= 1; const h = this.bph * TAU; YC[i] += (Math.sin(h) + 0.4 * Math.sin(2 * h + 0.5) + 0.25 * Math.sin(3 * h)) * brake * this.bam * 0.045 }
    if (flat > 0.002) {
      for (let i = 0; i < N; i++) { this.fph += fInc; T0[i] = 0; if (this.fph >= 1) { this.fph -= 1; T0[i] = 1; this.flap = 1 } this.flap *= 0.9988; YC[i] += NA[i] * this.flap * 0.12 * flat }
      this.flapBody.add(T0, YC, 0.5 * flat)
    }
    const dg = (this.on - on0) / N
    for (let i = 0; i < N; i++) {
      const g = on0 + dg * i, x = soft(YL[i] + YC[i]) * g, y = soft(YR[i] + YC[i]) * g
      dc[0] = x - dc[2] + kdc * dc[0]; dc[2] = x; dc[1] = y - dc[3] + kdc * dc[1]; dc[3] = y
      oL[i] = dc[0]; oR[i] = dc[1]
    }
    if (windA > 1e-4) {
      let [p0, p1] = this.pink
      for (let i = 0; i < N; i++) { p0 += 0.06 * (NA[i] - p0); p1 += 0.06 * (NB[i] - p1); T0[i] = p0 * 3.2 + NA[i] * 0.25; T1[i] = p1 * 3.2 + NB[i] * 0.25 }
      this.pink[0] = p0; this.pink[1] = p1
      YL.fill(0); YR.fill(0); this.wL.addLow(T0, YL, gl * 1.2); this.wR.addLow(T1, YR, gr * 1.2)
      if (whistle > 1e-4) { YC.fill(0); this.wh.addBand(NA, YC, whistle); for (let i = 0; i < N; i++) { YL[i] += YC[i]; YR[i] += YC[i] * 0.8 } }
      for (let i = 0; i < N; i++) { const g = on0 + dg * i; wL[i] = soft(YL[i]) * g; wR[i] = soft(YR[i]) * g }
    }
    return true
  }
}
registerProcessor('tyres', Tyres)
