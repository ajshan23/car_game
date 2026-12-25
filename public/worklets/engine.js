/**
 * Combustion engine, one processor per car.
 *
 * Nothing here plays a waveform at the firing frequency. A crank angle advances sample by sample; each cylinder
 * releases a pressure pulse when its exhaust valve opens; the pulses travel through header, bank pipe (a waveguide with an
 * open-end reflection), crossover and muffler; gas noise rides on the flow. Orders, burble, howl and rasp all follow
 * from the firing order, the pipe lengths and the load.
 *
 * Outputs: 0 exhaust (stereo, one bank per side), 1 intake (mono), 2 mechanical: valve train, turbo, gears, motor (mono).
 */
import { clamp, FS, kRate, lerp, lpk, Modes, noise, Rand, smooth, soft, SVF, tc, TAU } from './dsp.js'

const N = 128
const BLOW_SPAN = 0.25, TABLE = 2048
/** blow-down: gas at several bar leaves in ~20° of crank, then tails off */
const BLOW = new Float32Array(TABLE + 2)
/** piston pushing the rest out: half a sine, squared so it starts and ends without a corner */
const PUSH = new Float32Array(TABLE + 2)
for (let i = 0; i < TABLE; i++) {
  const u = (i / TABLE) * BLOW_SPAN, a = 0.028, r = u / a
  BLOW[i] = r * Math.exp(1 - r) * (1 - i / TABLE)
  PUSH[i] = Math.sin((Math.PI * i) / TABLE) ** 2
}
/** one cycle of gear mesh and of motor whine, harmonics included */
const CYCLE = 4096, GEAR = new Float32Array(CYCLE + 1), MOTOR = new Float32Array(CYCLE + 1)
for (let i = 0; i <= CYCLE; i++) {
  const h = (TAU * i) / CYCLE
  GEAR[i] = Math.sin(h) + 0.45 * Math.sin(2 * h + 0.7) + 0.2 * Math.sin(3 * h + 1.9)
  MOTOR[i] = Math.sin(h) + 0.4 * Math.sin(2 * h) + 0.22 * Math.sin(3 * h + 0.4)
}
const EXHAUST_LEN = 0.34, INTAKE_AT = 0.3, INTAKE_LEN = 0.31

const RING = 4096, MASK = RING - 1
/** scratch blocks: all processors share one thread and run one after another */
const [PH, SUCK, TICK, THUD, WHITE, TMP, H0, H1, S0, S1, Y0, Y1] = Array.from({ length: 12 }, () => new Float32Array(N))

class Engine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      kRate('rpm', 0, 0, 20000), kRate('load', 0, -1, 1), kRate('throttle', 0, 0, 1), kRate('limiter', 0, 0, 1), kRate('boost', 0, 0, 2),
      /** 1 = burning fuel */ kRate('run', 0, 0, 1), /** share of firings a damaged engine drops */ kRate('misfire', 0, 0, 1),
      /** gear mesh and e-motor whine: frequency in Hz, level 0..1 */
      kRate('mesh', 0, 0, 20000), kRate('meshLevel', 0, 0, 2), kRate('motor', 0, 0, 20000), kRate('motorLevel', 0, 0, 1),
      kRate('doppler', 1, 0.2, 2.5), /** 0 skips intake and mechanics, for cars too far away to tell */ kRate('detail', 1, 0, 1), /** 0 parks the voice */ kRate('active', 0, 0, 1),
    ]
  }

  constructor(options) {
    super()
    const o = options.processorOptions ?? {}
    this.rand = new Rand(o.seed ?? 1)
    this.bankIn = [new Float32Array(RING), new Float32Array(RING)]
    this.pipe = [new Float32Array(RING), new Float32Array(RING)]
    this.muf = [new Float32Array(RING), new Float32Array(RING)]
    this.runner = new Float32Array(RING)
    this.w = 0
    this.port.onmessage = (e) => this.message(e.data)
    this.configure(o.profile)
  }

  configure(p) {
    this.p = p
    const n = p.cyl
    this.off = new Float64Array(n); this.last = new Float64Array(n).fill(1); this.amp = new Float64Array(n); this.push = new Float64Array(n)
    this.trim = new Float64Array(n); this.late = new Float64Array(n); this.hdr = new Int32Array(n); this.bank = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      this.off[i] = i / n
      this.bank[i] = p.banks[i % p.banks.length]
      this.hdr[i] = Math.max(1, Math.round((p.headers[i % p.headers.length] / 1000) * FS))
      this.trim[i] = 1 + p.uneven * this.rand.bi()
    }
    for (const b of [...this.bankIn, ...this.pipe, ...this.muf, this.runner]) b.fill(0)
    this.phase = 0; this.r1 = 0; this.r2 = 0
    this.on = 0; this.throttle = 0; this.slowThrottle = 0; this.load = 0; this.boost = 0; this.temp = 0; this.dop = 1
    this.lift = 9; this.popEnv = 0; this.popKick = 0; this.cut = 0; this.limT = 0; this.wander = 0
    this.start = 0; this.flare = 0; this.starter = 0
    this.v = [0, 0]; this.loss = [0, 0]; this.steepD = [0, 0]; this.dc = [[0, 0], [0, 0], [0, 0], [0, 0]]; this.loud = undefined
    this.D = 0; this.M1 = 0; this.M2 = 0
    this.form = [0, 1].map(() => p.formants.map(([hz, q]) => new SVF(hz, q)))
    this.tone = [new SVF(2000, 0.6), new SVF(2000, 0.6)]
    this.hiss = [new SVF(2600, 0.7), new SVF(2600, 0.7)]
    this.inRes = new SVF(p.intake.hz, p.intake.q); this.inHiss = new SVF(2400, 0.8); this.inLoss = 0; this.inTone = new SVF(3000, 0.6)
    this.valve = new SVF(3600, 1.6); this.valve2 = new SVF(6100, 2.2); this.valveExc = 0
    this.block = new Modes(5)
    const bm = p.knock ? [[165, 0.02, 0.5], [620, 0.008, 0.5], [1450, 0.004, 0.9], [2300, 0.003, 0.8], [3500, 0.002, 0.45]] : [[78, 0.03, 0.8], [148, 0.02, 0.6], [310, 0.012, 0.35], [720, 0.006, 0.18], [1900, 0.003, 0.08]]
    bm.forEach(([hz, tau, g], i) => this.block.set(i, hz, tau, g))
    this.blockExc = 0; this.blockWas = 0
    this.turbo = 0; this.tdrift = 0; this.tph = 0; this.tph2 = 0; this.thiss = new SVF(5000, 3); this.flut = 0; this.flutPh = 0; this.flutBp = new SVF(1500, 1.6); this.vent = 0; this.ventBp = new SVF(4200, 0.8)
    this.gph = 0; this.mph = 0; this.mesh = 0; this.meshL = 0; this.motor = 0; this.motorL = 0; this.gearNoise = 0; this.sph = 0
  }

  message(m) {
    if (m.t === 'profile') this.configure(m.profile)
    // the starter turns the crank for a moment before the first cylinder catches
    else if (m.t === 'ignition' && m.on) { this.start = 0.5; this.phase = 0 }
    else if (m.t === 'pop') { this.popEnv = Math.min(1.6, this.popEnv + m.level); this.popKick += m.level }
    else if (m.t === 'cut') this.cut = Math.max(this.cut, m.time)
  }

  process(_, outputs, q) {
    const p = this.p, R = this.rand
    if (q.active[0] < 0.5) {
      // Parked voices cost nothing. The caller has already faded them out.
      if (this.on > 0) { this.on = 0; this.pipe[0].fill(0); this.pipe[1].fill(0); this.muf[0].fill(0); this.muf[1].fill(0); this.runner.fill(0) }
      return true
    }
    const eL = outputs[0][0], eR = outputs[0][1] ?? outputs[0][0], oI = outputs[1][0], oM = outputs[2][0]
    const dt = N / FS, on0 = this.on
    this.on = Math.min(1, this.on + dt / 0.03)

    /* ── per-block state ── */
    const kb = (s) => 1 - Math.exp(-dt / s)
    this.throttle += (q.throttle[0] - this.throttle) * kb(0.012)
    this.slowThrottle += (q.throttle[0] - this.slowThrottle) * kb(0.16)
    this.load += (q.load[0] - this.load) * kb(0.015)
    this.boost += (Math.min(1, q.boost[0]) - this.boost) * kb(0.05)
    const dop0 = this.dop
    this.dop += (q.doppler[0] - this.dop) * kb(0.04)

    let run = q.run[0] > 0.5
    let target = q.rpm[0]
    if (this.start > 0) {
      // Compression makes a cranking engine lurch: slower towards each top dead centre.
      this.start -= dt; run = false
      target = 230 * (1 + 0.22 * Math.sin(this.phase * p.cyl * TAU))
      this.starter += (1 - this.starter) * kb(0.02)
      if (this.start <= 0) { this.flare = 0.42 * p.red * 0.4; this.popEnv = 0.5 }
    } else this.starter += (0 - this.starter) * kb(0.03)
    this.flare *= Math.exp(-dt / 0.34)
    if (run) target += this.flare
    const rn = clamp(this.r2 / p.red, 0, 1.1)
    // closed throttle above a fast idle: fuel off, the engine is only pumping air
    const L = Math.max(0, this.load), overrun = run && this.throttle < 0.06 ? smooth(0.2, 0.36, rn) : 0
    this.lift = overrun > 0 ? this.lift + dt : 0

    /* limiter: spark cut in bursts, so it stutters instead of holding a note */
    if (q.limiter[0] > 0.5) { this.limT += dt } else this.limT = 0
    const misfire = q.misfire[0], cutting = this.cut > 0 || (this.limT > 0 && (this.limT * 15) % 1 < 0.55)
    if (this.cut > 0) this.cut -= dt

    const idleRough = 1 - smooth(p.idle * 1.1, p.idle * 2.6, this.r2)
    const irregular = lerp(p.irregular, p.irregular * 3.2, idleRough), scatter = lerp(0.0016, 0.006, idleRough)
    this.wander += (R.bi() * 0.012 * idleRough - this.wander) * kb(0.12)
    // cold gas is slower: the pipe tunes itself upwards as load heats it
    this.temp += ((0.25 + 0.75 * L) * smooth(0.1, 0.7, rn) - this.temp) * kb(0.6)
    const hot = 1 / ((1 + 0.1 * this.temp) * this.dop)
    const D0 = this.D || (p.pipe / 1000) * FS * hot, D1 = clamp((p.pipe / 1000) * FS * hot, 8, RING - 80)
    this.D = D1
    const M1 = Math.round((p.muffler[0] / 1000) * FS), M2 = Math.round((p.muffler[1] / 1000) * FS)

    /* exhaust valves open with load and revs: brighter, less damped */
    const open = clamp(0.12 + 0.75 * L * smooth(0.05, 0.6, rn) + 0.35 * smooth(0.45, 0.95, rn), 0, 1)
    const cutoff = lerp(p.tone[0], p.tone[1], open)
    this.tone[0].set(cutoff, 0.62); this.tone[1].set(cutoff * 1.04, 0.62)
    const nf = p.formants.length
    for (let k = 0; k < 2; k++) {
      this.hiss[k].set(lerp(1500, 3400, open), 0.6)
      for (let j = 0; j < nf; j++) this.form[k][j].set(p.formants[j][0] * (k ? 1.06 : 1) * (1 + 0.1 * this.temp) * this.dop, p.formants[j][1])
    }
    const refl = p.reflect * (1 - 0.25 * open), kLoss = lpk(lerp(p.loss * 0.5, p.loss, open))
    const steep = p.steep * (0.25 + 0.75 * L) * FS / 48000
    const noiseAmt = p.noise * (0.35 + 0.65 * L) * (0.4 + 0.6 * rn), direct = lerp(0.95, 0.75, open)
    // Real engines gain about 25 dB from idle to full power; a game mix can afford about 15.
    const loud = p.gain * (0.5 + 0.5 * Math.pow(rn, 0.8)) * (0.7 + 0.3 * L)
    const narrow = clamp(1 + 2.3 * (1 - rn * 1.35), 1, 3.3)
    const blowScale = (narrow * TABLE) / BLOW_SPAN, blowEnd = Math.min(EXHAUST_LEN, BLOW_SPAN / narrow)

    /* intake */
    const I = p.intake, thr = run ? this.throttle : 0.2
    this.inRes.set(I.hz * (1 + 0.35 * rn) * this.dop, I.q); this.inTone.set(lerp(700, I.bright, thr), 0.6)
    this.inHiss.set(1400 + 2600 * rn, 0.7)
    const suckMean = (p.cyl * INTAKE_LEN) / 2
    const inAmp = I.gain * (0.1 + 0.9 * thr) * (0.25 + 0.75 * rn), RD = Math.max(4, Math.round((I.runner / 1000) * FS / this.dop)), inHissAmt = I.hiss * thr * rn

    /* turbo */
    let tInc = 0, tAmp = 0, tHiss = 0, flutInc = 0
    if (p.turbo) {
      const was = this.turbo
      const spin = run ? clamp(0.72 * this.boost + 0.28 * rn * (0.3 + 0.7 * thr), 0, 1.05) : 0
      this.turbo += (spin - this.turbo) * kb(spin > was ? 0.12 : 0.4)
      this.tdrift += (R.bi() * 0.06 - this.tdrift) * kb(0.09)
      const hz = (1300 + 4900 * this.turbo) * (1 + this.tdrift) * this.dop
      tInc = hz / FS; tAmp = p.turbo * 0.03 * Math.pow(this.turbo, 1.6) * (1 + 6 * this.tdrift); tHiss = p.turbo * 0.16 * this.turbo * this.turbo * (0.3 + 0.7 * thr)
      this.thiss.set(hz * 0.8, 1.4)
      // Lifting off with boost up: the charge backs up through the compressor in chops, and the valve vents the rest.
      if (this.slowThrottle - this.throttle > 0.42 && this.boost > 0.3 && this.flut < 0.05) { this.flut = clamp(this.boost, 0.3, 1); this.flutPh = 0; this.vent = this.flut }
      flutInc = (10 + 17 * this.flut) / FS
      this.flutBp.set(700 + 1500 * this.flut, 1.5)
    }
    const flutK = Math.exp(-1 / (0.24 * FS)), ventK = Math.exp(-1 / (0.1 * FS))

    /* gear mesh, motor */
    this.mesh += (q.mesh[0] - this.mesh) * kb(0.018); this.meshL += (q.meshLevel[0] - this.meshL) * kb(0.03)
    this.motor += (q.motor[0] - this.motor) * kb(0.02); this.motorL += (q.motorLevel[0] - this.motorL) * kb(0.05)
    const gInc = (Math.min(9000, this.mesh) * this.dop) / FS, mInc = (Math.min(5200, this.motor) * this.dop) / FS
    const gAmp = 0.1 * this.meshL, mAmp = 0.075 * this.motorL
    const valveAmp = p.mech * (0.05 + 0.5 * rn * rn), starterInc = (760 * (1 + 0.16 * Math.sin(this.phase * p.cyl * TAU))) / FS

    const kr = tc(0.009), n = p.cyl
    const [b0, b1] = this.bankIn, [p0, p1] = this.pipe, [m0, m1] = this.muf
    const { off, late, last, amp, push, trim, hdr, bank } = this, w0 = this.w + 1

    /* 1. crank: where every cylinder is, sample by sample */
    SUCK.fill(-(n * INTAKE_LEN) / 2); TICK.fill(0); THUD.fill(0)
    {
      let { r1, r2, phase } = this
      const turn = (1 + this.wander) / (120 * FS), dInc = (this.dop - dop0) / N
      for (let i = 0; i < N; i++) {
        r1 += (target - r1) * kr; r2 += (r1 - r2) * kr
        phase += r2 * turn * (dop0 + dInc * i); if (phase >= 1) phase -= 1
        PH[i] = phase
      }
      this.r1 = r1; this.r2 = r2; this.phase = phase
    }
    for (let c = 0; c < n; c++) {
      let o = off[c] + late[c]
      const into = bank[c] ? b1 : b0, at = w0 + hdr[c]
      let was = last[c]
      for (let i = 0; i < N; i++) {
        let a = PH[i] + o; if (a >= 1) a -= 1; if (a >= 1) a -= 1
        if (a < was - 0.5) {
          /* exhaust valve opens: this cylinder's strength is fixed for its whole stroke, so parameter jumps never click */
          const chance = R.bi()
          // combustion never starts at quite the same crank angle twice; this keeps a held note from buzzing
          late[c] = scatter * R.uni(); o = off[c] + late[c]; a = PH[i] + o; a -= Math.floor(a); if (a > 0.5) a = 0
          let s = 0
          if (run && !cutting) s = lerp((0.24 + 0.76 * L) * (1 + irregular * chance), -0.14 + 0.08 * chance, overrun)
          else if (!run) s = this.start > 0 ? 0.16 : 0.05
          if (misfire > 0 && R.uni() < misfire) { s *= 0.08; if (L > 0.3 && R.uni() < 0.12) this.popEnv = Math.min(1.5, this.popEnv + 0.5) }
          amp[c] = s * trim[c]
          push[c] = (0.05 + 0.2 * rn) * (run ? 1 + 0.8 * overrun : 0.7)
          if (run && this.r2 > 300) {
            TICK[i] += 0.5 + 0.5 * Math.abs(chance)
            THUD[i] += p.knock ? (0.5 + 0.5 * L) * (0.7 + 0.3 * chance) : s * 0.4
            // unburnt fuel lights off in the hot pipe: on the overrun, and in the gaps the limiter leaves
            const odds = overrun > 0.2 ? p.pop * smooth(0.36, 0.72, rn) * Math.exp(-this.lift * 0.9) * 0.2 : cutting ? p.pop * 0.16 : 0
            if (odds > 0 && R.uni() < odds) { const v = 0.35 + 0.65 * R.uni(); this.popEnv = Math.min(1.5, this.popEnv + v); this.popKick += v }
          }
        }
        else if (a > was + 0.5) a = was
        was = a
        if (a < EXHAUST_LEN) {
          let y = push[c] * PUSH[(a * (TABLE / EXHAUST_LEN)) | 0]
          if (a < blowEnd) { const t = a * blowScale, k = t | 0; y += amp[c] * (BLOW[k] + (BLOW[k + 1] - BLOW[k]) * (t - k)) }
          into[(at + i) & MASK] += y
        } else if (a > INTAKE_AT && a < INTAKE_AT + INTAKE_LEN) SUCK[i] += PUSH[((a - INTAKE_AT) * (TABLE / INTAKE_LEN)) | 0]
      }
      last[c] = was
    }

    /* 2. pipes: the two feedback loops that give the exhaust its voice */
    noise(R, WHITE); noise(R, TMP); this.hiss[0].setBand(TMP, H0, noiseAmt); noise(R, TMP); this.hiss[1].setBand(TMP, H1, noiseAmt)
    {
      const g = p.mufflerGain, cross = p.cross, detune = p.detune, popK = Math.exp(-1 / (p.popTau * FS)), dD = (D1 - D0) / N
      let { popEnv, popKick } = this, [l0, l1] = this.loss, [d0, d1] = this.steepD
      const popping = popEnv > 1e-4
      for (let i = 0; i < N; i++) {
        const w = (w0 + i) & MASK, D = D0 + dD * i
        let x0 = b0[w], x1 = b1[w]; b0[w] = 0; b1[w] = 0
        // pops start inside the pipe, so they take on its resonance
        if (popping) { const pop = popEnv * (0.75 * WHITE[i] + 0.25) + popKick * 1.5; popEnv *= popK; popKick *= 0.86; x0 += pop; x1 += pop * 0.8 }
        // the crest of a strong wave outruns its trough: fronts steepen into the crackle of a loud exhaust
        const r0 = w - D + (d0 > 24 ? 24 : d0 < -24 ? -24 : d0) + RING, k0 = r0 | 0, f0 = r0 - k0
        const r1 = w - D * detune + (d1 > 24 ? 24 : d1 < -24 ? -24 : d1) + RING, k1 = r1 | 0, f1 = r1 - k1
        const v0 = p0[k0 & MASK] * (1 - f0) + p0[(k0 + 1) & MASK] * f0, v1 = p1[k1 & MASK] * (1 - f1) + p1[(k1 + 1) & MASK] * f1
        d0 = steep * v0; d1 = steep * v1
        l0 += kLoss * (v0 - l0); l1 += kLoss * (v1 - l1)
        p0[w] = x0 - refl * l0; p1[w] = x1 - refl * l1
        // crossover, then two muffler chambers per side; the gas hisses in proportion to the flow
        const c0 = v0 + cross * v1, c1 = v1 + cross * v0, n0 = H0[i] * Math.abs(c0), n1 = H1[i] * Math.abs(c1)
        const s0 = c0 + n0 + g * (m0[(w - M1) & MASK] - 0.7 * m0[(w - M2) & MASK]), s1 = c1 + n1 + g * (m1[(w - M1) & MASK] - 0.7 * m1[(w - M2) & MASK])
        m0[w] = s0 * 0.86; m1[w] = s1 * 0.86
        S0[i] = s0; S1[i] = s1; Y0[i] = n0 * 0.5; Y1[i] = n1 * 0.5
      }
      this.popEnv = popEnv; this.popKick = popKick; this.loss[0] = l0; this.loss[1] = l1; this.steepD[0] = d0; this.steepD[1] = d1
      this.w = (this.w + N) & MASK
    }
    this.tone[0].addLow(S0, Y0, direct); this.tone[1].addLow(S1, Y1, direct)
    for (let j = 0; j < nf; j++) { const fg = p.formants[j][2]; this.form[0][j].addBand(S0, Y0, fg); this.form[1][j].addBand(S1, Y1, fg) }

    const kdc = 1 - TAU * 24 / FS, fade = (this.on - on0) / N, loud0 = this.loud ?? loud, dLoud = (loud - loud0) / N
    this.loud = loud
    const finish = (y, o, k, drive, a, b) => {
      let [z, x1] = this.dc[k]
      for (let i = 0; i < N; i++) { const x = soft(y[i] * drive) * (a + b * i); z = x - x1 + kdc * z; x1 = x; o[i] = z * (on0 + fade * i) }
      this.dc[k][0] = z; this.dc[k][1] = x1
    }
    finish(Y0, eL, 0, p.drive, loud0, dLoud); finish(Y1, eR, 1, p.drive, loud0, dLoud)
    if (q.detail[0] < 0.5) return true

    /* 3. intake: suction pulses ring the runners and the air box */
    noise(R, TMP); this.inHiss.setBand(TMP, H0, inHissAmt)
    {
      const run0 = this.runner
      let loss = this.inLoss
      for (let i = 0; i < N; i++) {
        const w = (w0 + i) & MASK
        loss += 0.45 * (run0[(w - RD) & MASK] - loss)
        S0[i] = run0[w] = SUCK[i] * inAmp + H0[i] * (SUCK[i] + suckMean) - 0.62 * loss
      }
      this.inLoss = loss
    }
    S1.fill(0); for (let i = 0; i < N; i++) S1[i] = S0[i] * 0.6
    this.inRes.addBand(S0, S1, 1.5); Y0.fill(0); this.inTone.addLow(S1, Y0, 1.3)
    finish(Y0, oI, 2, 1, 0.7, 0)

    /* 4. mechanical: valve train, block, turbo, gears, motor, starter */
    Y0.fill(0); this.valve.addBand(WHITE, Y0, 1); this.valve2.addBand(WHITE, Y0, 0.7)
    {
      let { valveExc, blockExc, blockWas } = this
      for (let i = 0; i < N; i++) {
        valveExc = (valveExc + TICK[i]) * 0.93; Y0[i] *= valveExc * valveAmp
        // only the change in block force radiates
        blockExc = (blockExc + THUD[i]) * 0.8; TMP[i] = blockExc - blockWas; blockWas = blockExc
      }
      this.valveExc = valveExc; this.blockExc = blockExc; this.blockWas = blockWas
    }
    this.block.add(TMP, Y0, p.block)
    if (tInc > 0 && this.turbo > 0.01) {
      let t = this.tph
      for (let i = 0; i < N; i++) { t += tInc * (1 + 0.03 * WHITE[i]); if (t > 1) t -= 1; const h = t * TAU; Y0[i] += (Math.sin(h) + 0.3 * Math.sin(2 * h)) * tAmp }
      this.tph = t; this.thiss.addBand(WHITE, Y0, tHiss)
    }
    if (this.flut > 0.02) {
      noise(R, TMP); this.flutBp.setBand(TMP, H0, 1.5 * p.turbo); this.ventBp.setBand(WHITE, H1, 0.3 * p.turbo)
      for (let i = 0; i < N; i++) {
        this.flutPh += flutInc; if (this.flutPh > 1) this.flutPh -= 1
        Y0[i] += H0[i] * Math.exp(-this.flutPh * 3.2) * Math.min(1, this.flutPh * 14) * this.flut + H1[i] * this.vent
        this.flut *= flutK; this.vent *= ventK
      }
    }
    if (gAmp > 1e-4) {
      // tooth contact: a few harmonics, unsteady because no gear is perfectly cut
      let g = this.gph, wob = this.gearNoise
      for (let i = 0; i < N; i++) { g += gInc; if (g > 1) g -= 1; wob += 0.02 * (WHITE[i] - wob); Y0[i] += GEAR[(g * CYCLE) | 0] * gAmp * (1 + 4 * wob) }
      this.gph = g; this.gearNoise = wob
    }
    if (mAmp > 1e-4) {
      let m = this.mph
      for (let i = 0; i < N; i++) { m += mInc; if (m > 1) m -= 1; Y0[i] += MOTOR[(m * CYCLE) | 0] * mAmp }
      this.mph = m
    }
    if (this.starter > 0.01) {
      let t = this.sph
      this.valve.setBand(WHITE, H0, 0.05)
      for (let i = 0; i < N; i++) { t += starterInc; if (t > 1) t -= 1; const s = t * TAU; Y0[i] += this.starter * (0.05 * Math.sin(s) + 0.035 * Math.sin(2 * s + 1) + 0.02 * Math.sin(5.02 * s) + H0[i] * (1 + Math.sin(PH[i] * n * TAU))) }
      this.sph = t % 1
    }
    finish(Y0, oM, 3, 1, 1, 0)
    return true
  }
}
registerProcessor('engine', Engine)

/** Civilian traffic: same principle, one muffled pipe, plus its own tyre noise. About a fifth of the cost. */
class Traffic extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [kRate('rpm', 0, 0, 9000), kRate('load', 0, 0, 1), kRate('speed', 0, 0, 80), kRate('wet', 0, 0, 1), kRate('skid', 0, 0, 1), kRate('doppler', 1, 0.2, 2.5), kRate('active', 0, 0, 1)]
  }
  constructor(options) {
    super()
    this.rand = new Rand(options.processorOptions.seed ?? 1)
    this.buf = new Float32Array(RING); this.pipe = new Float32Array(RING)
    this.port.onmessage = (e) => this.configure(e.data.profile)
    this.configure(options.processorOptions.profile)
  }
  configure(p) {
    this.p = p
    const n = p.cyl
    this.last = new Float64Array(n).fill(1); this.amp = new Float64Array(n); this.hdr = new Int32Array(n)
    for (let i = 0; i < n; i++) this.hdr[i] = Math.round((p.headers[i] / 1000) * FS)
    this.buf.fill(0); this.pipe.fill(0)
    this.w = 0; this.phase = 0; this.r = 0; this.load = 0; this.v = 0; this.skid = 0; this.dop = 1; this.loss = 0; this.on = 0; this.dc = 0; this.dcx = 0; this.exc = 0; this.excWas = 0; this.sph = 0; this.fm = 0
    this.body = new SVF(p.formants[1][0], 1.1); this.tone = new SVF(600, 0.6)
    this.tyre = new SVF(850, 0.55); this.spray = new SVF(4200, 0.6); this.squeal = new SVF(900, 5)
    this.block = new Modes(3)
    ;(p.knock ? [[620, 0.008, 0.35], [1450, 0.004, 0.6], [2400, 0.003, 0.5]] : [[150, 0.014, 0.3], [640, 0.006, 0.1], [1700, 0.003, 0.05]]).forEach(([h, t, g], i) => this.block.set(i, h, t, g))
  }
  process(_, outputs, q) {
    const out = outputs[0][0], p = this.p, R = this.rand
    if (q.active[0] < 0.5) { this.on = 0; return true }
    const dt = N / FS, kb = (s) => 1 - Math.exp(-dt / s), on0 = this.on
    this.on = Math.min(1, this.on + dt / 0.05)
    this.load += (q.load[0] - this.load) * kb(0.08); this.v += (q.speed[0] - this.v) * kb(0.06); this.dop += (q.doppler[0] - this.dop) * kb(0.05); this.skid += (q.skid[0] - this.skid) * kb(0.03)
    const { load: L, v, dop } = this, rn = clamp(this.r / p.red, 0, 1), wet = q.wet[0]
    this.tone.set(lerp(p.tone[0], p.tone[1], 0.6 * L + 0.4 * rn) * dop, 0.6); this.body.set(p.formants[1][0] * dop, 1.1)
    this.tyre.set((650 + 9 * v) * dop, 0.55)
    const D = clamp(Math.round((p.pipe / 1000) * FS / dop), 8, RING - 200), kl = lpk(p.loss), kr = tc(0.02), n = p.cyl
    const roll = 0.5 * Math.pow(Math.min(1, v / 35), 1.5), hiss = roll * wet * 1.1, gain = p.gain * (0.45 + 0.55 * rn) * (0.6 + 0.4 * L)
    const target = q.rpm[0], kdc = 1 - TAU * 24 / FS, narrow = 1 + 1.6 * (1 - rn), bs = (narrow * TABLE) / BLOW_SPAN, be = Math.min(EXHAUST_LEN, BLOW_SPAN / narrow)
    const sInc = (620 + 5 * v) * dop / FS
    this.squeal.set(980 * dop, 2.5)
    const { buf, pipe, last, amp, hdr } = this
    for (let i = 0; i < N; i++) {
      this.r += (target - this.r) * kr
      let ph = this.phase + (this.r * dop) / (120 * FS); if (ph >= 1) ph -= 1
      this.phase = ph
      const w = this.w = (this.w + 1) & MASK
      for (let c = 0; c < n; c++) {
        let a = ph + c / n; if (a >= 1) a -= 1
        if (a < last[c]) { amp[c] = (0.25 + 0.75 * L) * (1 + p.irregular * 2 * R.bi()); if (this.r > 200) this.exc += (0.4 + 0.6 * L) * (1 + 0.3 * R.bi()) }
        last[c] = a
        if (a < be) buf[(w + hdr[c]) & MASK] += amp[c] * BLOW[(a * bs) | 0] + 0.12 * PUSH[(a * (TABLE / EXHAUST_LEN)) | 0]
      }
      const x = buf[w]; buf[w] = 0
      const d = pipe[(w - D) & MASK]
      this.loss += kl * (d - this.loss); pipe[w] = x - p.reflect * this.loss
      const white = R.bi()
      this.body.run(d)
      let y = this.tone.low(d * (1 + 0.35 * p.noise * white)) + 0.5 * this.body.bp
      this.exc *= 0.8; y += this.block.run(this.exc - this.excWas) * p.block; this.excWas = this.exc
      y *= gain
      y += this.tyre.band(white) * roll + this.spray.band(white) * hiss
      if (this.skid > 0.01) {
        this.fm += 0.004 * (R.bi() - this.fm)
        this.sph += sInc * (1 + 3 * this.fm); if (this.sph > 1) this.sph -= 1
        y += this.squeal.band((this.sph * 2 - 1) * 0.5 + 0.4 * white) * this.skid * 0.5
      }
      this.dc = y - this.dcx + kdc * this.dc; this.dcx = y
      out[i] = soft(this.dc) * (on0 + (this.on - on0) * (i / N))
    }
    return true
  }
}
registerProcessor('traffic', Traffic)
