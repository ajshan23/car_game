import { Vector3 } from 'three'
import type { Env, HighwayState, PropState, RaceState, VehicleState } from './types'

/** Mutable per-frame state. Never put these in React state; read them inside loop systems. */
export const runtime = {
  vehicles: new Map<string, VehicleState>(),
  /** id of the player's vehicle, '' when none */
  playerId: '',
  get player(): VehicleState | undefined { return this.vehicles.get(this.playerId) },
  props: [] as PropState[],
  env: {
    time: 16.5, preset: 'clear', sunDir: new Vector3(0.45, 0.62, 0.5).normalize(), sunColor: [1, 0.95, 0.86], sunIntensity: 4,
    night: 0, cloud: 0.25, rain: 0, fog: 0.1, wetness: 0, puddles: 0, windX: 2, windZ: 1, flash: 0, temperature: 24,
  } as Env,
  race: { laps: 3, countdown: -1, time: 0, lapTime: 0, sector: 0, entries: [], wrongWay: false } as RaceState,
  highway: { s: 0, lat: 0, distance: 0, time: 0, topSpeed: 0, score: 0, combo: 1, comboLeft: 0, passes: 0, close: 0, best: 0, record: false } as HighwayState,
  /** pose of the active camera, refreshed every frame by the camera rig; audio and LOD read it */
  camera: { position: new Vector3(0, 5, 0), forward: new Vector3(0, 0, 1), velocity: new Vector3() },
}
export type Runtime = typeof runtime
