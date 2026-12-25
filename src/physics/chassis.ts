import RAPIER from '@dimforge/rapier3d-compat'
import type { CarSpec } from '@/core/types'
import { MEMBER } from './groups'

type Ring = [z: number, halfWidth: number, y0: number, y1: number]

/** Convex hull over a few cross-sections given front to back. */
function hull(rings: Ring[]): RAPIER.Shape {
  const pts: number[] = []
  for (const [z, w, y0, y1] of rings) {
    // sills tuck in a little, so a car leaning on a wall touches with its waist
    const ym = y0 + (y1 - y0) * 0.5
    pts.push(-w * 0.94, y0, z, w * 0.94, y0, z, -w, ym, z, w, ym, z, -w * 0.9, y1, z, w * 0.9, y1, z)
  }
  return RAPIER.ColliderDesc.convexHull(new Float32Array(pts))!.shape
}

/** Compound of convex hulls in the shape of the car. Vehicle-local frame, metres. */
export function chassisShapes(spec: CarSpec): RAPIER.Shape[] {
  const { length: L, width: W, height: H, wheelbase, frontOverhang, rideHeight: g } = spec.dims
  const front = wheelbase / 2 + frontOverhang, rear = front - L, w = W / 2
  if (spec.id === 'bus' || spec.id === 'van') {
    const snout = spec.id === 'van' ? 0.55 : 0.12
    return [hull([[front, w * 0.9, g + 0.12, H * 0.42], [front - snout, w, g, H * (spec.id === 'van' ? 0.62 : 0.96)], [front - snout - 0.7, w, g, H], [rear + 0.1, w, g, H], [rear, w * 0.95, g + 0.12, H * 0.95]])]
  }
  if (spec.cgHeight > 0.5) {
    const waist = H * 0.62, axle = wheelbase / 2
    return [
      hull([[front, w * 0.76, g + 0.1, H * 0.44], [front - 0.3, w * 0.95, g + 0.03, waist * 0.9], [axle, w, g, waist], [0, w, g, waist], [-axle, w, g, waist], [rear + 0.25, w * 0.96, g + 0.04, waist], [rear, w * 0.82, g + 0.14, waist * 0.92]]),
      hull([[axle * 0.45, w * 0.82, waist * 0.9, waist], [axle * 0.05, w * 0.76, waist * 0.9, H], [-axle * 0.8, w * 0.76, waist * 0.9, H], [rear + (spec.id === 'suv' ? 0.15 : 0.75), w * 0.8, waist * 0.9, waist]]),
    ]
  }
  // mid- and rear-engined wedge: low nose, shoulders over the rear wheels, teardrop cabin
  const axle = wheelbase / 2, lip = g + 0.035
  return [
    hull([[front, w * 0.62, lip, H * 0.36], [front - 0.22, w * 0.86, lip, H * 0.47], [axle, w * 0.985, g, H * 0.6], [axle * 0.2, w * 0.97, g, H * 0.66]]),
    hull([[axle * 0.3, w * 0.97, g, H * 0.64], [-axle * 0.6, w, g, H * 0.74], [-axle, w, g, H * 0.74], [rear + 0.3, w * 0.93, g + 0.05, H * 0.72], [rear, w * 0.76, g + 0.16, H * 0.66]]),
    hull([[axle * 0.72, w * 0.68, H * 0.5, H * 0.62], [axle * 0.12, w * 0.62, H * 0.5, H], [-axle * 0.32, w * 0.6, H * 0.5, H * 0.985], [-axle * 1.02, w * 0.52, H * 0.5, H * 0.76]]),
  ]
}

const ORIGIN = { x: 0, y: 0, z: 0 }, IDENTITY = { x: 0, y: 0, z: 0, w: 1 }

export interface MassProps { mass: number; comY: number; comZ: number; ix: number; iy: number; iz: number }
/** Box inertia scaled by how centralised the masses of a real car are. */
export function massProps(spec: CarSpec): MassProps {
  const { length: L, width: W, height: H, wheelbase } = spec.dims, m = spec.mass, k = spec.cgHeight > 0.5 ? 0.88 : 0.8
  return {
    mass: m, comY: spec.cgHeight, comZ: (spec.frontWeight - 0.5) * wheelbase,
    ix: (m / 12) * (L * L + H * H) * k, iy: (m / 12) * (L * L + W * W) * k, iz: (m / 12) * (W * W + H * H) * k * 1.05,
  }
}

export function createChassis(world: RAPIER.World, spec: CarSpec, canSleep: boolean): { body: RAPIER.RigidBody; collider: RAPIER.Collider; mass: MassProps } {
  const mass = massProps(spec)
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(canSleep)
    .setAdditionalMassProperties(mass.mass, { x: 0, y: mass.comY, z: mass.comZ }, { x: mass.ix, y: mass.iy, z: mass.iz }, IDENTITY))
  const shapes = chassisShapes(spec)
  const collider = world.createCollider(RAPIER.ColliderDesc.compound(shapes, shapes.map(() => ORIGIN), shapes.map(() => IDENTITY))
    .setDensity(0).setFriction(0.38).setRestitution(0.04).setCollisionGroups(MEMBER.vehicle)
    .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(mass.mass * 4), body)
  return { body, collider, mass }
}
