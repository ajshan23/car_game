import type { Vector3 } from 'three'
import type { CarId, Transmission, VehicleControls, VehicleKind, VehicleState, Assists } from '@/core/types'

export interface Pose { x: number; z: number; yaw: number; y?: number }
export interface SpawnOptions extends Pose {
  id: string; carId: CarId; kind: VehicleKind; paint?: string
  /** 'simple' for traffic: a rigid body that follows setTarget. Default 'full'. */
  fidelity?: 'full' | 'simple'
  transmission?: Transmission; assists?: Partial<Assists>; speed?: number
}
export interface RayHit { distance: number; x: number; y: number; z: number; nx: number; ny: number; nz: number; vehicleId?: string }

/** Implemented in src/physics/index.ts, exported as `physics`. Everyone else talks to the simulation only through this. */
export interface PhysicsApi {
  readonly ready: boolean
  init(): Promise<void>
  /** remove all vehicles and restore props */
  reset(): void
  spawnVehicle(o: SpawnOptions): VehicleState
  despawnVehicle(id: string): void
  teleport(id: string, pose: Pose, speed?: number): void
  repair(id: string): void
  setControls(id: string, c: Partial<VehicleControls>): void
  /** 'simple' vehicles only: desired forward speed (m/s) and path point to steer at */
  setTarget(id: string, speed: number, x: number, z: number): void
  setRaceBarriers(active: boolean): void
  /** put up the highway's barriers and ground, built on first use; the city's stay where they are, a kilometre away */
  buildHighway(): void
  /** freeze or release a vehicle on the grid: revs freely, does not move */
  setHold(id: string, held: boolean): void
  step(dt: number): void
  interpolate(alpha: number): void
  /** hits static geometry and vehicles, never the ignored vehicle */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, ignoreId?: string): RayHit | null
  applyImpulse(id: string, ix: number, iy: number, iz: number, at?: Vector3): void
}
