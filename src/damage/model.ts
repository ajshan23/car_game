/**
 * Crash maths with no rendering in it: a contact with a physical impulse and energy goes in, structural, mechanical and
 * cosmetic consequences come out. Deterministic, so the same crash always breaks the same things.
 *
 * Crush depth follows the linear force-deflection law used in accident reconstruction, E = ½kx². With k ≈ 800 N/m per kg of
 * car, a 1.5 t car crushes ~0.55 m in a 56 km/h barrier test, which is what real cars do. Energy is remembered per zone, so a
 * second hit on crushed metal digs in less than the first.
 */
import { GLASS, LAMPS, PANELS, type GlassName, type LampName, type PanelName } from '@/cars/parts'
import type { CarSpec, DamageState, WheelIndex } from '@/core/types'

export interface Hit {
  /** contact point in vehicle space */
  x: number; y: number; z: number
  /** unit normal in vehicle space, pointing into the vehicle */
  nx: number; ny: number; nz: number
  /** N·s along the normal */
  impulse: number
  /** m/s along the normal */
  closing: number
  /** m/s along the surface */
  tangential: number
  /** J dissipated in the contact */
  energy: number
  /** what was hit; another car shares the energy, a pole concentrates it */
  other: 'vehicle' | 'static' | 'prop' | 'ground' | 'barrier'
  /** half width of the contact patch in metres, 0 when unknown */
  spread: number
}
export type ZoneName = 'front' | 'rear' | 'left' | 'right' | 'roof' | 'floor'
const ZONES: ZoneName[] = ['front', 'rear', 'left', 'right', 'roof', 'floor']

export const PANEL_OK = 0, PANEL_LOOSE = 1, PANEL_OFF = 2
/** Stress at which the hood's safety catch gives way. Until then a loosened hood sits ajar however hard the wind pulls. */
export const HOOD_CATCH = 0.65
/** metres of nose that fold before the hood itself is touched: bumper beam and crash boxes */
const CRUMPLE = 0.22
/** Per-vehicle crash history that DamageState has no room for. */
export interface CrashState {
  /** J/kg absorbed so far: 6 directions × 3 positions */
  zone: Float32Array
  /** 0..1+ load history of each panel's mounts */
  stress: Float32Array
  panel: Uint8Array
  /** 0..1+ per pane */
  crack: Float32Array
  glassGone: Uint8Array
  /** where each pane was struck, vehicle space */
  crackAt: Float32Array
  lampOut: Uint8Array
  /** ≥ 1 sets the car alight */
  fireRisk: number
  /** deepest crush so far in metres, by direction */
  crush: Float32Array
}
export const createCrash = (): CrashState => ({
  zone: new Float32Array(18), stress: new Float32Array(PANELS.length), panel: new Uint8Array(PANELS.length), crack: new Float32Array(4), glassGone: new Uint8Array(4),
  crackAt: new Float32Array(12), lampOut: new Uint8Array(LAMPS.length), fireRisk: 0, crush: new Float32Array(6),
})
export function resetCrash(c: CrashState) {
  for (const a of [c.zone, c.stress, c.panel, c.crack, c.glassGone, c.crackAt, c.lampOut, c.crush]) a.fill(0)
  c.fireRisk = 0
}
/** Repair in place: physics holds the same object. */
export function resetDamage(d: DamageState) {
  d.engine = d.gearbox = d.radiator = d.steering = d.aero = d.body = 1
  for (let i = 0; i < 4; i++) { d.toe[i] = d.camber[i] = 0; d.blown[i] = d.wheelOff[i] = false }
  d.detached.length = d.brokenGlass.length = 0; d.onFire = false
}

export interface HitResult {
  /** false = below the bumper's elastic limit: at most a scuff */
  plastic: boolean
  /** metres of new crush along the normal, and the radius it spreads over */
  depth: number
  radius: number
  /** J turned into bent metal */
  absorbed: number
  /** change of velocity, m/s */
  deltaV: number
  zone: ZoneName
  loosened: PanelName[]
  detached: PanelName[]
  cracked: GlassName[]
  shattered: GlassName[]
  lamps: LampName[]
  blown: WheelIndex[]
  wheelsOff: WheelIndex[]
  engineDied: boolean
  caughtFire: boolean
}
const result: HitResult = { plastic: false, depth: 0, radius: 0, absorbed: 0, deltaV: 0, zone: 'front', loosened: [], detached: [], cracked: [], shattered: [], lamps: [], blown: [], wheelsOff: [], engineDied: false, caughtFire: false }

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const ramp = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

/** N/m per kg of vehicle. Doors have little behind them but stop at the sill; roofs fold late. */
const STIFFNESS: Record<ZoneName, number> = { front: 800, rear: 900, left: 1500, right: 1500, roof: 1700, floor: 4000 }
/** no zone crushes past this many metres */
const MAX_CRUSH: Record<ZoneName, number> = { front: 0.78, rear: 0.7, left: 0.36, right: 0.36, roof: 0.3, floor: 0.08 }
/** J/kg soaked up elastically: a 2.2 m/s (8 km/h) nudge */
export const ELASTIC = 2.4

export interface Anchor { x: number; y: number; z: number; /** J/kg-ish strength of the mounts, 1 = bumper cover */ strength: number; /** which hit directions load it */ front: number; rear: number; side: number; top: number }
/** What goes with a part when it falls off. */
const CARRIES: Partial<Record<PanelName, PanelName>> = { Bumper_F: 'Splitter', Bumper_R: 'Diffuser', Door_L: 'Mirror_L', Door_R: 'Mirror_R' }
function drop(c: CrashState, d: DamageState, i: number, list: PanelName[]) {
  const n = PANELS[i], child = CARRIES[n]
  c.panel[i] = PANEL_OFF; list.push(n); d.detached.push(n)
  if (child && c.panel[PANELS.indexOf(child)] !== PANEL_OFF) drop(c, d, PANELS.indexOf(child), list)
}
const anchors = new Map<string, Anchor[]>()
/** Panel mount points from the car's dimensions, in PANELS order. */
export function panelAnchors(s: CarSpec): Anchor[] {
  let a = anchors.get(s.id)
  if (a) return a
  const { length: L, width: W, height: H, wheelbase: B, frontOverhang: F } = s.dims, zf = B / 2 + F, zr = zf - L, h = W / 2
  const m = (x: number, y: number, z: number, strength: number, front: number, rear: number, side: number, top: number): Anchor => ({ x, y, z, strength, front, rear, side, top })
  a = [
    m(0, H * 0.6, zf - 0.75, 1.5, 1, 0, 0.35, 0.8), m(0, H * 0.35, zf - 0.1, 0.95, 1, 0.05, 0.6, 0), m(0, H * 0.35, zr + 0.1, 0.95, 0.05, 1, 0.6, 0),
    m(h, H * 0.4, 0.05, 2.1, 0.1, 0.1, 1, 0.4), m(-h, H * 0.4, 0.05, 2.1, 0.1, 0.1, 1, 0.4),
    m(h + 0.08, H * 0.68, B * 0.24, 0.45, 0.22, 0.1, 1, 0.9), m(-h - 0.08, H * 0.68, B * 0.24, 0.45, 0.22, 0.1, 1, 0.9),
    m(0, H * 0.85, zr + 0.25, 1.25, 0.12, 1, 0.45, 1), m(0, H * 0.1, zf - 0.05, 0.6, 1, 0, 0.6, 0), m(0, H * 0.15, zr + 0.1, 0.75, 0, 1, 0.5, 0),
    m(h, H * 0.15, 0, 0.8, 0.1, 0.1, 1, 0), m(-h, H * 0.15, 0, 0.8, 0.1, 0.1, 1, 0),
  ]
  anchors.set(s.id, a)
  return a
}

/** J/kg this vehicle has to absorb: another car takes its half. */
const specificEnergy = (h: Hit, mass: number) => (h.energy * (h.other === 'vehicle' ? 0.5 : 1)) / mass
/** crush for an accumulated energy, metres */
const crushAt = (e: number, zone: ZoneName) => MAX_CRUSH[zone] * Math.tanh(Math.sqrt((2 * Math.max(0, e - ELASTIC)) / STIFFNESS[zone]) / MAX_CRUSH[zone])

export function zoneOf(h: Hit): ZoneName {
  const ax = Math.abs(h.nx), ay = Math.abs(h.ny), az = Math.abs(h.nz)
  // a corner hit counts as frontal: that is where the structure is
  if (ay > ax && ay > az) return h.ny < 0 ? 'roof' : 'floor'
  if (az * 1.15 >= ax) return h.nz < 0 ? 'front' : 'rear'
  return h.nx < 0 ? 'left' : 'right'
}

/** Apply one contact. The returned object is reused by the next call. */
export function applyHit(spec: CarSpec, d: DamageState, c: CrashState, h: Hit): HitResult {
  const r = result, m = spec.mass, W = spec.dims.width / 2, zf = spec.dims.wheelbase / 2 + spec.dims.frontOverhang, zr = zf - spec.dims.length
  r.loosened.length = r.detached.length = r.cracked.length = r.shattered.length = r.lamps.length = r.blown.length = r.wheelsOff.length = 0
  r.engineDied = r.caughtFire = false
  const zone = (r.zone = zoneOf(h)), zi = ZONES.indexOf(zone), dv = (r.deltaV = h.impulse / m), e = specificEnergy(h, m)
  const along = zi < 2 ? h.x / W : zi < 4 ? (h.z - (zf + zr) / 2) / (spec.dims.length / 2) : h.z / (spec.dims.length / 2)
  const slot = zi * 3 + (along > 0.33 ? 2 : along < -0.33 ? 0 : 1)
  // the narrower the object, the deeper it cuts for the same energy
  const narrow = h.other === 'prop' ? 1 : h.spread > 0 ? 1 - ramp(0.15, 0.6, h.spread) : 0.3
  r.radius = clamp(0.42 + Math.sqrt(e) * 0.045 + h.spread * 0.8 - narrow * 0.18, 0.32, 1.35)
  // low contacts (kerbs, landings) are the suspension's business
  const before = crushAt(c.zone[slot], zone)
  // the elastic share is taken from every separate blow, so a hundred nudges never add up to a wreck
  const plasticE = Math.max(0, e - ELASTIC)
  r.absorbed = plasticE * m
  r.plastic = plasticE > 0 && zone !== 'floor'
  if (plasticE <= 0) { r.depth = 0; return r }
  c.zone[slot] += plasticE + (c.zone[slot] === 0 ? ELASTIC : 0)
  const total = crushAt(c.zone[slot], zone) * (1 + 0.18 * narrow)
  const depth = (r.depth = Math.max(0, total - before * (1 + 0.18 * narrow)))
  c.crush[zi] = Math.max(c.crush[zi], total)

  const wf = h.nz < 0 ? h.nz * h.nz : 0, wr = h.nz > 0 ? h.nz * h.nz : 0, ws = h.nx * h.nx, wt = h.ny < 0 ? h.ny * h.ny : 0
  const off = Math.abs(h.x) / W

  // ── mechanical ──
  // front and rear radiators sit right behind the bumper; mid-engined cars also have them ahead of the rear wheels
  const front = spec.engine.layout === 'I4' || spec.engine.layout === 'I6D', rearmost = spec.engine.layout === 'F6'
  d.radiator = Math.max(0, d.radiator - wf * ramp(0.09, 0.5, depth) * (1.05 - 0.3 * off) - (rearmost ? 0 : wr * 0.35 * ramp(0.2, 0.6, depth)))
  const shock = ramp(15, 34, dv)
  const engineBefore = d.engine
  d.engine = Math.max(0, d.engine - shock * 1.02 - (front ? wf * ramp(0.42, 0.8, depth) * 0.6 : wr * ramp(rearmost ? 0.12 : 0.3, rearmost ? 0.6 : 0.75, depth) * 0.85) - wt * 0.15 * ramp(0.1, 0.3, depth))
  d.gearbox = Math.max(0, d.gearbox - 0.55 * shock - (front ? wf * 0.25 : wr * 0.5) * ramp(0.25, 0.7, depth))
  const nearAxle = Math.exp(-(((h.z - spec.dims.wheelbase / 2) / 0.9) ** 2))
  d.steering = Math.max(0, d.steering - ramp(0.1, 0.5, depth) * (wf * (0.25 + 0.5 * off) + ws * nearAxle * 0.9))

  // ── suspension: whatever wheel is close to the blow takes it ──
  for (let i = 0 as WheelIndex; i < 4; i++) {
    const s = i % 2 ? -1 : 1, hx = (s * (i < 2 ? spec.dims.trackF : spec.dims.trackR)) / 2, hz = (i < 2 ? 1 : -1) * spec.dims.wheelbase / 2, hy = i < 2 ? spec.wheels.radiusF : spec.wheels.radiusR
    const dx = (h.x - hx) * (zi < 2 ? 1 : 0.35), dz = (h.z - hz) * (zi < 2 ? 0.55 : 1), dy = (h.y - hy) * 0.5
    // a side blow reaches the far wheels only through the whole chassis
    if (zi >= 2 && zi < 4 && h.x * s < 0) continue
    const near = Math.exp(-(dx * dx + dy * dy + dz * dz) / (0.42 + h.spread * 0.4))
    const load = depth * near * (ws + 0.42 * (wf + wr) * ramp(0.12, 0.3, depth))
    if (load < 0.012) continue
    // pushed in ahead of the hub the wheel toes in, behind it toes out
    const lever = zi < 2 ? 1 : clamp((h.z - hz) / 0.25, -1, 1) || 1
    d.toe[i] = clamp(d.toe[i] - s * lever * load * 0.42, -0.38, 0.38)
    d.camber[i] = clamp(d.camber[i] - load * 0.75, -0.42, 0.42)
    if (load > 0.17 && !d.blown[i]) { d.blown[i] = true; r.blown.push(i) }
    if ((load > 0.27 || (load > 0.12 && Math.abs(d.camber[i]) > 0.3)) && !d.wheelOff[i]) { d.wheelOff[i] = true; r.wheelsOff.push(i) }
  }

  // ── panels ──
  const reached = Math.max(0, total - CRUMPLE) - Math.max(0, before * (1 + 0.18 * narrow) - CRUMPLE)
  const an = panelAnchors(spec), reach = r.radius + 0.35
  for (let i = 0; i < an.length; i++) {
    if (c.panel[i] === PANEL_OFF) continue
    const a = an[i], dist = Math.hypot((h.x - a.x) * (zi < 2 ? 0.55 : 1), (h.y - a.y) * 0.6, h.z - a.z)
    const facing = wf * a.front + wr * a.rear + ws * a.side * (a.x === 0 || a.x * h.x > 0 ? 1 : 0.1) + wt * a.top
    const load = ((PANELS[i] === 'Hood' && zone === 'front' ? reached : depth) / 0.3) * facing * Math.exp(-Math.max(0, dist - 0.25) / reach) + ramp(14, 40, dv) * 0.55
    c.stress[i] += load / a.strength
    if (c.stress[i] >= 1) drop(c, d, i, r.detached)
    else if (c.stress[i] >= 0.42 && c.panel[i] === PANEL_OK) { c.panel[i] = PANEL_LOOSE; r.loosened.push(PANELS[i]) }
  }

  // ── glass ──
  const jolt = ramp(6, 30, dv)
  const side = (s: number) => (h.x * s > 0 ? 1 : 0.15) * ws
  const pane = [wf * (0.35 * jolt + ramp(0.25, 0.85, depth) * 0.9) + wt * ramp(0.05, 0.2, depth) * 0.9 + ws * 0.15 * jolt, wr * (0.4 * jolt + ramp(0.2, 0.7, depth)) + wt * 0.6 * ramp(0.05, 0.25, depth),
    side(1) * (0.3 * jolt + ramp(0.07, 0.24, depth) * 1.1) + 0.35 * wt * jolt, side(-1) * (0.3 * jolt + ramp(0.07, 0.24, depth) * 1.1) + 0.35 * wt * jolt]
  for (let i = 0; i < 4; i++) {
    if (c.glassGone[i] || pane[i] < 0.03) continue
    const was = c.crack[i], now = (c.crack[i] = was + pane[i])
    if (was < 0.06 && now >= 0.06) {
      const base = i * 3
      c.crackAt[base] = i < 2 ? clamp(h.x, -W * 0.5, W * 0.5) : (i === 2 ? 1 : -1) * W * 0.8
      c.crackAt[base + 1] = spec.dims.height * (i < 2 ? 0.72 : 0.78); c.crackAt[base + 2] = i === 0 ? spec.dims.wheelbase * 0.27 : i === 1 ? -spec.dims.wheelbase * 0.4 : clamp(h.z, -0.4, 0.5)
      r.cracked.push(GLASS[i])
    }
    // tempered side and rear glass lets go at once, laminated windscreens hang on
    if (now >= (i === 0 ? 0.98 : i === 1 ? 0.7 : 0.5)) { c.glassGone[i] = 1; r.shattered.push(GLASS[i]); d.brokenGlass.push(GLASS[i]) }
  }

  // ── lamps: a front lamp breaks if the blow lands near its corner ──
  if (depth > 0.045) for (let i = 0; i < LAMPS.length; i++) {
    if (c.lampOut[i]) continue
    const n = LAMPS[i], isF = n.startsWith('Light_Head') || n.includes('_F'), s = n.endsWith('L') ? 1 : -1
    const lx = s * W * 0.68, lz = isF ? zf - 0.25 : zr + 0.1, dist = Math.hypot(h.x - lx, (h.z - lz) * (zi < 2 ? 0.3 : 1))
    const face = isF ? wf + 0.6 * ws : wr + 0.6 * ws
    if (face * depth * Math.exp(-((dist / (0.45 + r.radius * 0.35)) ** 2)) > 0.035) { c.lampOut[i] = 1; r.lamps.push(n) }
  }

  // ── overall ──
  const off5 = d.detached
  let lost = 0; for (const p of off5) lost += p === 'Wing' ? 0.4 : p === 'Splitter' || p === 'Diffuser' ? 0.18 : p === 'Bumper_F' || p === 'Bumper_R' ? 0.12 : 0.05
  d.aero = clamp(Math.min(d.aero, 1 - lost) - depth * 0.35, 0.1, 1)
  d.body = clamp(d.body - depth * 0.85, 0, 1)
  c.fireRisk += (d.engine < 0.25 ? 1 : 0) * ramp(250, 700, e) * 1.08 + (front ? wf : wr) * ramp(0.45, 0.7, depth) * 0.75
  if (d.engine < 0.02 && engineBefore >= 0.02) { d.engine = 0; r.engineDied = true }
  if (c.fireRisk >= 1 && !d.onFire) { d.onFire = true; r.caughtFire = true }
  return r
}

/** Slow consequences: a holed radiator cooks the engine, a loose panel works itself free in the wind. Returns panels torn off this step. */
export function wear(d: DamageState, c: CrashState, dt: number, speed: number, coolantTemp: number, running: boolean, off: PanelName[]): void {
  off.length = 0
  if (running && d.engine > 0) {
    if (coolantTemp > 122) d.engine = Math.max(0, d.engine - dt * (coolantTemp - 122) * 0.0009)
    if (d.onFire) d.engine = Math.max(0, d.engine - dt * 0.05)
  }
  const q = Math.max(0, speed * speed - 300) / 1600
  if (q > 0) for (let i = 0; i < PANELS.length; i++) if (c.panel[i] === PANEL_LOOSE && !(PANELS[i] === 'Hood' && c.stress[i] < HOOD_CATCH)) {
    c.stress[i] += dt * q * 0.022 * (PANELS[i] === 'Hood' ? 2 : 1)
    if (c.stress[i] >= 1) drop(c, d, i, off)
  }
}
