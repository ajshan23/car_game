/**
 * CPU body language for pedestrians. Legs are solved with two-bone IK from a gait whose stance foot travels backwards
 * at exactly walking speed, so feet stay planted. Arms, torso and head chase per-activity targets with damping.
 * Angles follow the shader rig: arms are (flex, abduct, twist, elbow), zero hanging straight down.
 */
import { clamp, lerp, smoothstep } from '@/core/rng'
import { PED_TEXELS } from '../people/rig.glsl'

export interface Body { hipY: number; thigh: number; shin: number }
export type Arms = readonly [number, number, number, number]
export type Gesture = 'none' | 'phoneCall' | 'phoneRead' | 'film' | 'talkA' | 'talkB' | 'folded' | 'pockets' | 'shake' | 'fist' | 'hands' | 'gasp' | 'brace' | 'clap' | 'cheer' | 'wave' | 'umbrella' | 'dive' | 'limp' | 'push' | 'lap'

/** joints: armL 0-3, armR 4-7, lean 8, twist 9, side 10, headYaw 11, headPitch 12, headRoll 13 */
export const JOINTS = 14
const ANKLE = 0.075, TOE = 0.17, HEEL = 0.06

export interface PoseInput {
  t: number; seed: number; dt: number
  gesture: Gesture; umbrella: boolean
  /** signed speed along the heading, m/s, and turn rate */
  speed: number; turn: number
  /** gait cycles walked */
  phase: number
  /** look target relative to the heading; NaN when there is none */
  lookYaw: number; lookPitch: number
  hunch: number
  /** 0 standing .. 1 sitting */
  sit: number
  /** whole-body tilt: axis (unit, body frame) and angle; > 0 while falling, lying or getting up */
  tiltX: number; tiltZ: number; tilt: number
  /** pelvis height override while tilted */
  lift: number
  air: number
}
/** Metres covered by one full gait cycle (two steps). */
export const cycleLength = (v: number) => { v = Math.abs(v); return v < 2 ? 0.62 + 0.56 * v : 1.74 + 0.43 * (v - 2) }
export const runAmount = (v: number) => smoothstep(2.1, 3.4, Math.abs(v))

const G: Record<Gesture, { L: Arms; R: Arms } | null> = {
  none: null,
  phoneCall: { L: [0.02, 0.1, 0.1, 0.2], R: [0.75, 0.32, 0.55, 2.35] },
  phoneRead: { L: [0.02, 0.1, 0.1, 0.2], R: [0.55, 0.02, 0.35, 1.7] },
  film: { L: [1.28, -0.02, 0.32, 0.72], R: [1.28, -0.02, 0.32, 0.72] },
  talkA: { L: [0.35, 0.15, 0.35, 1.45], R: [0.55, 0.18, 0.2, 1.5] },
  talkB: { L: [0.05, 0.1, 0.1, 0.3], R: [0.45, 0.12, 0.3, 1.35] },
  folded: { L: [0.42, 0.06, 1.0, 1.75], R: [0.5, 0.05, 1.05, 1.7] },
  pockets: { L: [-0.12, 0.22, 0.25, 0.75], R: [-0.12, 0.22, 0.25, 0.75] },
  shake: { L: [0.9, 0.55, -0.2, 1.2], R: [1.9, 0.35, 0.1, 1.2] },
  fist: { L: [0.1, 0.25, 0.1, 0.6], R: [2.0, 0.3, 0.15, 1.35] },
  hands: { L: [0.75, 0.75, -0.25, 1.25], R: [0.75, 0.75, -0.25, 1.25] },
  gasp: { L: [1.5, 0.12, 0.62, 2.35], R: [1.5, 0.12, 0.62, 2.35] },
  brace: { L: [1.15, 0.2, 0.25, 0.9], R: [1.15, 0.2, 0.25, 0.9] },
  clap: { L: [0.95, 0.16, 0.8, 1.5], R: [0.95, 0.16, 0.8, 1.5] },
  cheer: { L: [2.75, 0.32, 0, 0.35], R: [2.75, 0.32, 0, 0.35] },
  wave: { L: [0.02, 0.1, 0.1, 0.25], R: [2.6, 0.42, 0, 0.35] },
  umbrella: null,
  dive: { L: [2.7, 0.15, 0, 0.2], R: [2.7, 0.15, 0, 0.2] },
  limp: { L: [0.5, 0.55, 0.2, 0.9], R: [0.4, 0.7, 0.1, 0.8] },
  push: { L: [1.25, 0.25, 0, 0.35], R: [1.25, 0.25, 0, 0.35] },
  lap: { L: [0.45, 0.08, 0.4, 0.75], R: [0.45, 0.08, 0.4, 0.75] },
}

const goal = new Float32Array(JOINTS)
/** Damped joint targets for one person. `joints` is that person's persistent state. */
export function gestureJoints(p: PoseInput, joints: Float32Array, o: number): void {
  const v = p.speed, run = runAmount(v), walk = smoothstep(0.1, 1.1, Math.abs(v)), w = p.phase * Math.PI * 2, s = Math.sin(w) * Math.sign(v || 1)
  const swing = lerp(0.42, 0.95, run) * walk, bend = lerp(0.18 + 0.14 * walk, 1.55, run)
  const t = p.t + p.seed * 40, idle = Math.sin(t * 0.9) * 0.02
  // the left leg leads at sin > 0, so the left arm trails
  goal[0] = 0.03 - s * swing + 0.15 * run; goal[1] = 0.1 + 0.06 * run; goal[2] = 0.12 + 0.3 * run; goal[3] = bend + Math.max(0, -s) * 0.3 * walk
  goal[4] = 0.03 + s * swing + 0.15 * run; goal[5] = goal[1]; goal[6] = goal[2]; goal[7] = bend + Math.max(0, s) * 0.3 * walk
  goal[8] = 0.02 + 0.045 * walk + 0.17 * run + p.hunch * 0.16 + idle; goal[9] = s * (0.07 + 0.09 * run) * walk; goal[10] = Math.sin(t * 0.55) * 0.02 * (1 - walk); goal[11] = 0; goal[12] = p.hunch * 0.2 + 0.03; goal[13] = 0
  let speed = 9
  const g = G[p.gesture]
  if (g) {
    for (let i = 0; i < 4; i++) { goal[i] = g.L[i]; goal[4 + i] = g.R[i] }
    if ((p.gesture === 'phoneCall' || p.gesture === 'phoneRead' || p.gesture === 'talkB' || p.gesture === 'wave') && walk > 0.2) { goal[0] = 0.03 - s * swing; goal[3] = bend }
    switch (p.gesture) {
      case 'talkA': goal[0] += 0.25 * Math.sin(t * 2.3); goal[3] += 0.3 * Math.sin(t * 3.1 + 1); goal[4] += 0.3 * Math.sin(t * 2.9 + 2); goal[7] += 0.35 * Math.sin(t * 3.7); goal[13] = 0.08 * Math.sin(t * 1.3); goal[12] = 0.06 * Math.sin(t * 2.1); break
      case 'talkB': goal[12] = 0.1 * Math.max(0, Math.sin(t * 2.6)); goal[7] += 0.2 * Math.sin(t * 1.9); break
      case 'phoneRead': goal[12] = 0.48; break
      case 'phoneCall': goal[13] = -0.12; break
      case 'shake': goal[4] += 0.35 * Math.sin(t * 13); goal[7] += 0.55 * Math.sin(t * 13 + 1); goal[8] += 0.12; speed = 18; break
      case 'fist': goal[7] += 0.65 * Math.sin(t * 11); goal[8] += 0.14; speed = 18; break
      case 'hands': goal[3] += 0.2 * Math.sin(t * 5); goal[7] += 0.2 * Math.sin(t * 5 + 0.6); goal[8] += 0.05; break
      case 'gasp': goal[8] = -0.12; speed = 14; break
      case 'brace': goal[8] = -0.14; speed = 16; break
      case 'clap': { const c = 0.16 * Math.sin(t * 17); goal[2] += c; goal[6] += c; speed = 30; break }
      case 'cheer': goal[3] += 0.3 * Math.sin(t * 10); goal[7] += 0.3 * Math.sin(t * 10 + 0.7); speed = 14; break
      case 'wave': goal[5] += 0.38 * Math.sin(t * 7); speed = 14; break
      case 'dive': speed = 14; break
      case 'limp': goal[8] += 0.18; goal[13] = 0.1; break
      default: break
    }
  }
  if (p.umbrella && p.gesture !== 'dive' && p.gesture !== 'push') { goal[4] = 0.14; goal[5] = 0.12; goal[6] = 0.35; goal[7] = 2.05 }
  if (!Number.isNaN(p.lookYaw)) {
    const y = clamp(p.lookYaw, -1.7, 1.7)
    goal[9] += y * 0.3; goal[11] = y * 0.7; goal[12] = clamp(p.lookPitch, -0.5, 0.6)
  }
  const k = 1 - Math.exp(-speed * p.dt), kh = 1 - Math.exp(-7 * p.dt)
  for (let i = 0; i < JOINTS; i++) joints[o + i] += (goal[i] - joints[o + i]) * (i >= 11 ? kh : k)
}

const leg = { hip: 0, knee: 0 }
/** Ankle at (z forward, y up) seen from a hip at height h. */
function ik(z: number, y: number, h: number, l1: number, l2: number) {
  const dy = h - y, d = clamp(Math.hypot(z, dy), 0.12, (l1 + l2) * 0.9985)
  const knee = Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1))
  leg.knee = Math.PI - knee
  leg.hip = Math.atan2(z, dy) + Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1))
}
/** Sole on the ground: heel or toe lifts the ankle as the shin tips, because foot and shin are one rigid part. */
function plant(z: number, up: number, h: number, l1: number, l2: number) {
  let y = ANKLE + up
  ik(z, y, h, l1, l2)
  for (let i = 0; i < 2; i++) {
    const tip = leg.knee - leg.hip // shin forward tilt; positive lowers the toe
    y = up + ANKLE * Math.cos(tip) + (tip > 0 ? TOE : HEEL) * Math.sin(Math.abs(tip))
    ik(z, y, h, l1, l2)
  }
}

const foot = { z: 0, up: 0, stance: false }
function gait(u: number, len: number, duty: number, lift: number) {
  u -= Math.floor(u)
  const reach = (len * duty) / 2
  if (u < duty) { foot.z = reach - u * len; foot.up = 0; foot.stance = true; return }
  const k = (u - duty) / (1 - duty), e = k * k * (3 - 2 * k)
  foot.z = -reach + 2 * reach * e; foot.up = lift * Math.sin(Math.PI * Math.pow(k, 0.8)); foot.stance = false
}
export const legSample = { zL: 0, zR: 0, stanceL: false, stanceR: false, pelvis: 0 }

/** Writes one person into the pose texture row. (x, y, z) is the ground point under the pelvis. */
export function writePose(out: Float32Array, row: number, p: PoseInput, joints: Float32Array, jo: number, body: Body, scale: number, x: number, y: number, z: number, yaw: number, flags: number, seedVariant: number, colors: ArrayLike<number>, co: number) {
  const o = row * PED_TEXELS * 4
  const l1 = body.thigh, l2 = body.shin - ANKLE, full = l1 + l2 + ANKLE
  // everything below is at scale 1; walking speed is divided by scale so taller people do not skate
  const v = p.speed / scale, av = Math.abs(v), run = runAmount(v), amp = Math.max(smoothstep(0.02, 0.4, av), smoothstep(0.5, 2, Math.abs(p.turn)) * 0.25)
  const len = Math.max(cycleLength(v), 0.4) * Math.sign(v || 1) * (av < 0.05 ? 0.3 : 1), duty = lerp(0.62, 0.36, run), lift = lerp(0.055, 0.2, run) * amp
  gait(p.phase, len, duty, lift); const zL = foot.z * amp + (1 - amp) * 0.02, uL = foot.up; legSample.stanceL = foot.stance
  gait(p.phase + 0.5, len, duty, lift); const zR = foot.z * amp - (1 - amp) * 0.03, uR = foot.up; legSample.stanceR = foot.stance
  legSample.zL = zL * scale; legSample.zR = zR * scale
  const bounce = Math.cos(p.phase * Math.PI * 4 + 0.6)
  let h = full * lerp(lerp(0.998, 0.988, amp), 0.93, run) - 0.012 * amp * (1 - run) * bounce + 0.03 * run * bounce
  if (!run) h = Math.min(h, Math.sqrt(Math.max(0.2, ((l1 + l2) * 0.995) ** 2 - (Math.max(zL, zR) * 0.97) ** 2)) + ANKLE + 0.03)
  let hipL: number, kneeL: number, hipR: number, kneeR: number, pz = 0
  const sit = p.sit
  if (sit > 0) h = lerp(h, body.shin + 0.02, sit)
  const grounded = p.tilt < 0.5 && p.air < 0.02
  if (sit > 0.01) {
    const a = 1.5 * sit; hipL = hipR = a; kneeL = kneeR = a; h = l1 * Math.cos(a) + body.shin; pz = -l1 * Math.sin(a) + 0.12 * sit
  } else if (grounded) {
    if (p.lift > 0) h = Math.min(h, p.lift)
    plant(zL, uL, h, l1, l2); hipL = leg.hip; kneeL = leg.knee
    plant(zR, uR, h, l1, l2); hipR = leg.hip; kneeR = leg.knee
  } else {
    // limp body: legs trail loosely, knees softly bent
    const f = Math.sin(p.t * 9 + p.seed * 6) * p.air
    hipL = 0.35 + 0.35 * f; hipR = 0.1 - 0.35 * f; kneeL = 0.65 + 0.3 * f; kneeR = 0.45 - 0.25 * f
    h = p.lift
  }
  legSample.pelvis = h * scale
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2)
  // root = yaw * tilt
  const st = Math.sin(p.tilt / 2), ct = Math.cos(p.tilt / 2), tx = p.tiltX * st, tz = p.tiltZ * st
  const s = Math.sin(yaw), c = Math.cos(yaw), sway = Math.sin(p.phase * Math.PI * 2) * 0.012 * amp * (1 - run)
  out[o] = x + (s * pz + c * sway) * scale; out[o + 1] = y + h * scale; out[o + 2] = z + (c * pz - s * sway) * scale; out[o + 3] = scale
  out[o + 4] = cy * tx + sy * tz; out[o + 5] = sy * ct; out[o + 6] = cy * tz - sy * tx; out[o + 7] = cy * ct
  const lean = joints[jo + 8], twist = joints[jo + 9], side = joints[jo + 10]
  quatYXZ(out, o + 8, twist, lean, side)
  quatYXZ(out, o + 12, joints[jo + 11], joints[jo + 12] - lean * 0.7, joints[jo + 13] - side * 0.5)
  for (let i = 0; i < 8; i++) out[o + 16 + i] = joints[jo + i]
  out[o + 24] = hipL; out[o + 25] = 0.035; out[o + 26] = hipR; out[o + 27] = 0.035
  out[o + 28] = kneeL; out[o + 29] = kneeR; out[o + 30] = flags; out[o + 31] = seedVariant
  out[o + 32] = colors[co]; out[o + 33] = colors[co + 1]; out[o + 34] = colors[co + 2]; out[o + 35] = colors[co + 3]
}
function quatYXZ(out: Float32Array, o: number, y: number, x: number, z: number) {
  const cy = Math.cos(y / 2), sy = Math.sin(y / 2), cx = Math.cos(x / 2), sx = Math.sin(x / 2), cz = Math.cos(z / 2), sz = Math.sin(z / 2)
  out[o] = cy * sx * cz + sy * cx * sz; out[o + 1] = sy * cx * cz - cy * sx * sz; out[o + 2] = cy * cx * sz - sy * sx * cz; out[o + 3] = cy * cx * cz + sy * sx * sz
}
