import type { CarId } from '@/core/types'

/** What the engine worklet needs to know about an engine and its pipes. Times are one-way or round-trip travel times of sound in the gas, in ms. */
export interface EngineProfile {
  cyl: number
  idle: number
  red: number
  /** exhaust bank of each cylinder, in firing order */
  banks: number[]
  /** header travel time per firing slot; unequal lengths are what makes a V8 burble */
  headers: number[]
  /** spread of cylinder strength, fixed per engine */
  uneven: number
  /** cycle-to-cycle combustion variation */
  irregular: number
  /** bank pipe round trip, right bank relative to left */
  pipe: number
  detune: number
  reflect: number
  /** wall and open-end loss, Hz */
  loss: number
  /** X-pipe mix between the banks */
  cross: number
  /** wave steepening: crackle at high load */
  steep: number
  muffler: [number, number]
  mufflerGain: number
  /** body and tailpipe resonances: [Hz, Q, gain] */
  formants: [number, number, number][]
  /** muffler low-pass closed / open, Hz */
  tone: [number, number]
  noise: number
  drive: number
  gain: number
  pop: number
  popTau: number
  intake: { runner: number; hz: number; q: number; gain: number; bright: number; hiss: number }
  mech: number
  block: number
  turbo: number
  knock: boolean
  /** whine: teeth on the output gear, and level */
  gear: { teeth: number; level: number }
}

const EVEN = [0, 1]
export const PROFILES: Record<'v8tt' | 'v12' | 'f6' | 'i4' | 'i6d', EngineProfile> = {
  // Cross-plane grouping: each bank fires at uneven intervals, so half orders fill the gaps. Turbines take the edge off.
  v8tt: {
    cyl: 8, idle: 850, red: 8500, banks: [0, 1, 1, 0, 1, 0, 0, 1], headers: [0.9, 1.5, 1.05, 1.7, 0.95, 1.35, 1.75, 1.15], uneven: 0.2, irregular: 0.07,
    pipe: 6.6, detune: 1.05, reflect: 0.5, loss: 2600, cross: 0.22, steep: 5, muffler: [1.9, 2.73], mufflerGain: 0.34,
    formants: [[120, 1.1, 0.75], [430, 1.3, 0.55], [1250, 1.5, 0.45], [2700, 1.6, 0.3]], tone: [650, 4200], noise: 1.1, drive: 0.75, gain: 0.95, pop: 1, popTau: 0.0045,
    intake: { runner: 1.7, hz: 330, q: 1.4, gain: 0.3, bright: 2400, hiss: 0.5 }, mech: 0.5, block: 0.5, turbo: 1, knock: false, gear: { teeth: 31, level: 0.45 },
  },
  // Equal-length headers and even spacing: energy sits on the 3rd and 6th orders and sings.
  v12: {
    cyl: 12, idle: 950, red: 9700, banks: EVEN, headers: [0.8, 0.8, 0.84, 0.82, 0.8, 0.85, 0.82, 0.8, 0.83, 0.81, 0.8, 0.84], uneven: 0.07, irregular: 0.035,
    pipe: 4.7, detune: 1.03, reflect: 0.56, loss: 5200, cross: 0.16, steep: 9, muffler: [1.15, 1.62], mufflerGain: 0.3,
    formants: [[210, 1.0, 0.5], [880, 1.7, 0.75], [1750, 2.0, 0.6], [3300, 1.8, 0.42]], tone: [900, 6800], noise: 0.75, drive: 0.72, gain: 1, pop: 0.75, popTau: 0.0032,
    intake: { runner: 1.25, hz: 520, q: 1.8, gain: 0.3, bright: 4200, hiss: 0.55 }, mech: 0.55, block: 0.35, turbo: 0, knock: false, gear: { teeth: 34, level: 0.4 },
  },
  // Three cylinders a side through short pipes: a hollow, metallic rasp. Individual throttles make the intake honk.
  f6: {
    cyl: 6, idle: 900, red: 9000, banks: EVEN, headers: [0.75, 0.88, 0.8, 0.95, 0.78, 0.9], uneven: 0.1, irregular: 0.05,
    pipe: 3.9, detune: 1.04, reflect: 0.62, loss: 6800, cross: 0.1, steep: 12, muffler: [0.93, 1.41], mufflerGain: 0.42,
    formants: [[260, 1.2, 0.5], [760, 1.6, 0.6], [1900, 2.6, 0.75], [3900, 2.4, 0.5]], tone: [800, 6000], noise: 1.35, drive: 0.8, gain: 1, pop: 0.9, popTau: 0.0028,
    intake: { runner: 1.1, hz: 460, q: 2.4, gain: 0.55, bright: 5000, hiss: 0.8 }, mech: 0.95, block: 0.45, turbo: 0, knock: false, gear: { teeth: 29, level: 0.75 },
  },
  i4: {
    cyl: 4, idle: 800, red: 6500, banks: [0], headers: [1, 1.2, 1.1, 1.3], uneven: 0.1, irregular: 0.06,
    pipe: 11, detune: 1, reflect: 0.45, loss: 1200, cross: 1, steep: 0, muffler: [3.1, 4.3], mufflerGain: 0.4,
    formants: [[95, 1.2, 0.8], [260, 1.4, 0.4]], tone: [260, 900], noise: 0.5, drive: 0.5, gain: 0.6, pop: 0, popTau: 0.004,
    intake: { runner: 2.2, hz: 240, q: 1.2, gain: 0.2, bright: 1200, hiss: 0.2 }, mech: 0.35, block: 0.35, turbo: 0.25, knock: false, gear: { teeth: 27, level: 0.15 },
  },
  i6d: {
    cyl: 6, idle: 620, red: 2400, banks: [0], headers: [1.4, 1.6, 1.5, 1.7, 1.45, 1.65], uneven: 0.14, irregular: 0.08,
    pipe: 14, detune: 1, reflect: 0.4, loss: 700, cross: 1, steep: 0, muffler: [4.4, 6.1], mufflerGain: 0.35,
    formants: [[70, 1.2, 0.9], [170, 1.5, 0.5]], tone: [220, 700], noise: 0.7, drive: 0.6, gain: 0.8, pop: 0, popTau: 0.004,
    intake: { runner: 3, hz: 180, q: 1.2, gain: 0.25, bright: 900, hiss: 0.3 }, mech: 0.3, block: 1, turbo: 0.45, knock: true, gear: { teeth: 23, level: 0.3 },
  },
}

export const PROFILE_OF: Record<CarId, keyof typeof PROFILES> = {
  meridian: 'v8tt', fulgor: 'v12', stahl: 'f6', sedan: 'i4', suv: 'i4', taxi: 'i4', van: 'i6d', bus: 'i6d',
}
