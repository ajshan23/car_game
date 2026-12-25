import type { Quaternion, Vector3 } from 'three'

/* ───────────────────────── Conventions ─────────────────────────
 * Units: metres, kilograms, seconds, radians, newtons.
 * World: +X east, +Z south, +Y up. Map spans x,z ∈ [-500, 500].
 * Vehicle local frame: +Z forward, +X LEFT, +Y up. Origin = on the ground plane, midway between axles.
 * yaw ψ about +Y: forward = (sin ψ, 0, cos ψ).
 * Wheel order everywhere: 0 FL, 1 FR, 2 RL, 3 RR.
 */

export type SuperCarId = 'meridian' | 'fulgor' | 'stahl'
export type TrafficCarId = 'sedan' | 'suv' | 'taxi' | 'van' | 'bus'
export type CarId = SuperCarId | TrafficCarId
export type VehicleKind = 'player' | 'rival' | 'traffic'
export type WheelIndex = 0 | 1 | 2 | 3

export interface CarSpec {
  id: CarId
  name: string
  maker: string
  tagline: string
  /** kerb mass incl. fluids + driver */
  mass: number
  /** fraction of static weight on the front axle */
  frontWeight: number
  cgHeight: number
  dims: { length: number; width: number; height: number; wheelbase: number; trackF: number; trackR: number; frontOverhang: number; rideHeight: number }
  wheels: { radiusF: number; radiusR: number; widthF: number; widthR: number; inertiaF: number; inertiaR: number }
  engine: {
    layout: 'V8TT' | 'V12' | 'F6' | 'I4' | 'I6D'
    cylinders: number
    idle: number
    redline: number
    limiter: number
    inertia: number
    /** [rpm, Nm] at the crank, full throttle */
    torque: [number, number][]
    /** engine braking torque (Nm) at redline, closed throttle */
    braking: number
    /** turbo spool time constant in seconds; 0 = naturally aspirated */
    turboLag: number
  }
  /** optional electric assist */
  hybrid?: { frontPeakNm: number; rearPeakNm: number; peakKW: number }
  gearbox: { ratios: number[]; reverse: number; final: number; shiftTime: number; clutchMaxNm: number }
  drive: 'rwd' | 'awd'
  /** limited-slip preload Nm and locking fraction under power / coast */
  diff: { preload: number; power: number; coast: number }
  /** N per m deflection, N per (m/s) */
  suspension: { springF: number; springR: number; bumpF: number; bumpR: number; reboundF: number; reboundR: number; arbF: number; arbR: number; travel: number }
  /** total brake torque per wheel at full pedal */
  brakes: { frontNm: number; rearNm: number; handbrakeNm: number }
  /** peak tyre friction coefficient on dry asphalt at nominal load */
  tyre: { muF: number; muR: number; loadSensitivity: number }
  /** CdA m²; ClA m² (positive = downforce) */
  aero: { cdA: number; clAF: number; clAR: number }
  steering: { maxAngle: number; ratio: number }
  /** real-world figures the simulation is tuned and tested against */
  targets: { zeroTo100: number; topSpeedKmh: number; brake100to0m: number }
  paints: { name: string; color: string }[]
}

export type SurfaceType = 'asphalt' | 'kerb' | 'sidewalk' | 'paved' | 'grass' | 'gravel' | 'sand' | 'water'

export interface SurfaceSample {
  height: number
  nx: number; ny: number; nz: number
  type: SurfaceType
  /** signed distance to road edge: < 0 on the road */
  roadDist: number
}

export interface WheelState {
  /** suspension compression in metres from full droop */
  compression: number
  /** hub centre, vehicle-local Y */
  hubY: number
  steer: number
  camber: number
  /** accumulated rotation for rendering */
  spin: number
  omega: number
  load: number
  slipRatio: number
  slipAngle: number
  /** 0..1+, combined slip relative to grip peak; > 1 is sliding */
  slip: number
  onGround: boolean
  surface: SurfaceType
  /** world-space contact patch */
  cx: number; cy: number; cz: number
  /** °C */
  tyreTemp: number
  brakeTemp: number
}

export interface DamageState {
  /** 0..1 health; 1 = perfect. Written by src/damage, read by src/physics */
  engine: number
  gearbox: number
  radiator: number
  steering: number
  aero: number
  body: number
  /** per wheel: suspension bend (rad of toe error), blown tyre, detached */
  toe: [number, number, number, number]
  camber: [number, number, number, number]
  blown: [boolean, boolean, boolean, boolean]
  wheelOff: [boolean, boolean, boolean, boolean]
  /** node names of parts no longer attached */
  detached: string[]
  /** node names of broken glass */
  brokenGlass: string[]
  onFire: boolean
}

export interface VehicleControls {
  throttle: number
  brake: number
  /** -1 (right) .. +1 (left) */
  steer: number
  handbrake: number
  /** 0 released (engaged) .. 1 pressed */
  clutch: number
  /** requested by the driver this step; consumed by physics */
  shift: 0 | 1 | -1
  /** direct H-pattern gear request; null when unused */
  gearRequest: number | null
  horn: boolean
  headlights: boolean
  /** -1 right, 1 left, 2 hazards */
  indicator: -1 | 0 | 1 | 2
}

export type Transmission = 'auto' | 'sequential' | 'manual'

export interface Assists { abs: boolean; tc: boolean; stability: boolean; autoClutch: boolean }

export interface VehicleState {
  id: string
  carId: CarId
  kind: VehicleKind
  spec: CarSpec
  paint: string
  /** render-interpolated pose of the vehicle origin (ground plane, mid-wheelbase) */
  position: Vector3
  quaternion: Quaternion
  velocity: Vector3
  angularVelocity: Vector3
  /** signed forward speed m/s */
  speed: number
  /** body-frame acceleration in g */
  longG: number; latG: number; vertG: number
  controls: VehicleControls
  transmission: Transmission
  assists: Assists
  rpm: number
  /** -1 R, 0 N, 1.. */
  gear: number
  /** 0..1 progress of an ongoing shift; 0 = none */
  shifting: number
  /** effective clutch engagement 0 open .. 1 locked */
  clutchLock: number
  engineOn: boolean
  /** -1..1 normalised crank load, for audio */
  engineLoad: number
  boost: number
  limiter: boolean
  absActive: boolean
  tcActive: boolean
  coolantTemp: number
  steerAngle: number
  wheels: [WheelState, WheelState, WheelState, WheelState]
  damage: DamageState
  airborne: boolean
  upsideDown: boolean
  /** sim tier: 'full' = drivetrain + tyre model, 'simple' = traffic */
  fidelity: 'full' | 'simple'
}

export interface Env {
  /** hours 0..24 */
  time: number
  preset: WeatherPreset
  /** unit vector towards the sun (or moon at night) */
  sunDir: Vector3
  sunColor: [number, number, number]
  sunIntensity: number
  /** 0 day .. 1 night */
  night: number
  cloud: number
  rain: number
  fog: number
  /** road wetness, lags rain */
  wetness: number
  /** 0..1 depth of standing water */
  puddles: number
  /** m/s */
  windX: number; windZ: number
  /** 0..1 current lightning flash */
  flash: number
  temperature: number
}
export type WeatherPreset = 'clear' | 'golden' | 'overcast' | 'rain' | 'storm' | 'fog' | 'night'

export interface Obstacle {
  shape: 'box' | 'cylinder'
  x: number; y: number; z: number
  yaw: number
  /** box half extents; for cylinder hx = radius, hy = half height */
  hx: number; hy: number; hz: number
  material: 'concrete' | 'glass' | 'metal' | 'wood' | 'stone'
}

export type PropKind = 'lamp' | 'trafficlight' | 'cone' | 'bin' | 'bench' | 'hydrant' | 'bollard' | 'sign' | 'barrel' | 'tyrestack' | 'cafe_table' | 'mailbox'
export interface PropPlacement { id: number; kind: PropKind; x: number; z: number; yaw: number }
/** Physics writes, world renders. A prop is static until struck hard enough. */
export interface PropState { id: number; kind: PropKind; moved: boolean; x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number }

export type Phase = 'boot' | 'intro' | 'menu' | 'garage' | 'grid' | 'racing' | 'finished' | 'roaming'
export type GameMode = 'race' | 'freeroam' | 'highway'
export type CameraMode = 'chase' | 'chaseFar' | 'hood' | 'cockpit' | 'cinematic' | 'orbit' | 'free'
export type Difficulty = 'easy' | 'normal' | 'hard'
export type Quality = 'low' | 'medium' | 'high' | 'ultra'

export interface RaceEntry { id: string; name: string; carId: CarId; lap: number; s: number; progress: number; position: number; finished: boolean; lastLap: number; bestLap: number; totalTime: number; gap: number; /** seconds added for false starts */ penalty: number }
/** A run on the highway. Written by race/highway.ts, read by the display. */
export interface HighwayState {
  /** metres along the ring, metres right of the median; distance covered and seconds driven in this run */
  s: number; lat: number; distance: number; time: number
  /** m/s, this run's highest */
  topSpeed: number
  score: number
  /** multiplier for the next pass, 1 when there is no streak, and how much of its time is left, 0..1 */
  combo: number; comboLeft: number
  /** cars overtaken, and how many of them with hardly any room */
  passes: number; close: number
  /** best score so far, kept between visits; `record` once this run has beaten it */
  best: number; record: boolean
}
export interface RaceState {
  laps: number
  countdown: number
  time: number
  lapTime: number
  sector: number
  entries: RaceEntry[]
  wrongWay: boolean
}
