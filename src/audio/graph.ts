import { budget } from '@/core/budget'
import { mulberry32 } from '@/core/rng'
import { impulseResponse } from './acoustics'

const WORKLETS = ['engine', 'tyres', 'fx', 'ambience', 'music', 'master']

/** An AudioParam that glides, and stays untouched while its target does not change. */
export class Glide {
  private last: number
  private p: AudioParam
  private ctx: BaseAudioContext
  private tau: number
  private eps: number
  constructor(ctx: BaseAudioContext, p: AudioParam, tau = 0.03, eps = 1e-3) { this.ctx = ctx; this.p = p; this.tau = tau; this.eps = eps; this.last = p.value }
  to(v: number) {
    // written so that NaN is ignored too: an AudioParam would throw on it
    if (!(Math.abs(v - this.last) > this.eps * (1 + Math.abs(v)))) return
    this.last = v
    this.p.setTargetAtTime(v, this.ctx.currentTime, this.tau)
  }
  /** jump, for a node that is silent at the moment */
  at(v: number) { this.last = v; this.p.cancelScheduledValues(0); this.p.value = v }
}

/** The k-rate parameters of a worklet node by name. The synths smooth them internally, so plain writes are enough. */
export class Params<K extends string> {
  private p: Record<string, AudioParam> = {}
  private v: Record<string, number> = {}
  constructor(node: AudioWorkletNode) { node.parameters.forEach((p, k) => { this.p[k] = p; this.v[k] = p.value }) }
  set(k: K, v: number) {
    const o = this.v[k]
    if (!(Math.abs(v - o) > 1e-4 * (1 + Math.abs(v)))) return
    this.v[k] = v; this.p[k].value = v
  }
}

/** Connects a chain to the mix only while it is needed: what is not connected is not rendered, so parked voices are free. */
export class Tap {
  private node: AudioNode
  private to: AudioNode
  private live = false
  constructor(node: AudioNode, to: AudioNode, on = false) { this.node = node; this.to = to; this.set(on) }
  set(on: boolean) { if (on !== this.live) { this.live = on; if (on) this.node.connect(this.to); else this.node.disconnect(this.to) } }
}

export interface Bus { in: GainNode; gain: Glide; tone: Glide }

/** Buses, reverb and limiter. Works on an OfflineAudioContext too, which is how the mix is measured. */
export class Graph {
  readonly ctx: BaseAudioContext
  engine!: Bus
  effects!: Bus
  ambience!: Bus
  music!: Bus
  ui!: Bus
  /** same buses, but behind the windscreen when the camera sits in the car */
  outside!: { engine: GainNode; effects: GainNode; ambience: GainNode; cutoff: Glide[]; gain: Glide[] }
  street!: Glide
  open!: Glide
  master!: AudioWorkletNode
  volume!: Glide
  private constructor(ctx: BaseAudioContext) { this.ctx = ctx }

  static async create(ctx: BaseAudioContext): Promise<Graph> {
    await Promise.all(WORKLETS.map((n) => ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}worklets/${n}.js`)))
    const g = new Graph(ctx)
    g.build()
    return g
  }

  gain(v = 1, to?: AudioNode) { const n = this.ctx.createGain(); n.gain.value = v; if (to) n.connect(to); return n }
  lowpass(hz = 20000, to?: AudioNode) { const n = this.ctx.createBiquadFilter(); n.type = 'lowpass'; n.Q.value = -3; n.frequency.value = hz; n.frequency.automationRate = 'k-rate'; if (to) n.connect(to); return n }
  glide(p: AudioParam, tau?: number, eps?: number) { return new Glide(this.ctx, p, tau, eps) }

  private build() {
    const { ctx } = this
    this.master = new AudioWorkletNode(ctx, 'master', { numberOfInputs: 6, numberOfOutputs: 1, outputChannelCount: [2] })
    const vol = this.gain(0, ctx.destination); this.master.connect(vol); this.volume = this.glide(vol.gain, 0.03)

    const bus = (input: number): Bus => {
      const tone = this.lowpass(), out = this.gain(0, tone); tone.connect(this.master, 0, input)
      return { in: out, gain: this.glide(out.gain, 0.04), tone: this.glide(tone.frequency, 0.06, 0.01) }
    }
    this.effects = bus(0); this.engine = bus(1); this.ambience = bus(2); this.music = bus(3); this.ui = bus(4)

    const filters = [this.engine, this.effects, this.ambience].map((b) => { const f = this.lowpass(20000, b.in), g = this.gain(1, f); return { g, f } })
    this.outside = { engine: filters[0].g, effects: filters[1].g, ambience: filters[2].g, cutoff: filters.map((x) => this.glide(x.f.frequency, 0.06, 0.01)), gain: filters.map((x) => this.glide(x.g.gain, 0.06)) }

    const rand = mulberry32(5)
    const reverb = (kind: 'street' | 'open', seconds: number) => {
      const buf = ctx.createBuffer(2, Math.round(seconds * ctx.sampleRate), ctx.sampleRate)
      impulseResponse(buf.getChannelData(0), buf.getChannelData(1), ctx.sampleRate, kind, rand)
      const c = ctx.createConvolver(); c.normalize = false; c.buffer = buf; c.connect(this.master, 0, 5)
      const send = this.gain(0, c); this.engine.in.connect(send); this.effects.in.connect(send)
      return this.glide(send.gain, 0.25)
    }
    this.street = reverb('street', 1.5 * budget().reverb); this.open = reverb('open', 1.6 * budget().reverb)
  }

  worklet(name: string, outputs: number[], processorOptions: object = {}) {
    return new AudioWorkletNode(this.ctx, name, { numberOfInputs: 0, numberOfOutputs: outputs.length, outputChannelCount: outputs, processorOptions })
  }
}
