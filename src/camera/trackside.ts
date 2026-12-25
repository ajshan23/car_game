import { Vector3 } from 'three'
import { clamp, mulberry32 } from '@/core/rng'
import { useGame } from '@/core/store'
import type { VehicleState } from '@/core/types'
import { physics } from '@/physics/index'
import { highwayAt, highwayHere, highwayPoint, highwayPos, highwayY, onHighway } from '@/world/highway/layout'
import { arena, circuitAt, projectToCircuit, roadSDF, surfaceHeight } from '@/world/layout'
import { aim, type Pose } from './pose'
import { POSTS, spanned, standClear } from './roadside'
import { Spring } from './spring'

/**
 * Broadcast cameras: each stands still beside the road ahead of the car, pans and zooms with it as it goes by,
 * then hands over to the next one. In the city positions are found on the fly so they work on any street.
 */
const eye = new Vector3(), dir = new Vector3(), want = new Vector3(), target = new Vector3()
const ax = new Spring(), ay = new Spring(), az = new Spring(), fov = new Spring(30)
let active = false, age = 0, hidden = 0, reach = 40
const rnd = mulberry32(11)
const HEIGHTS = [0.75, 1.7, 3.6, 6.5], OFFSETS = [2.6, 4.4, 7, -1.2]

const sees = (car: VehicleState, x: number, y: number, z: number) => {
  if (!physics.ready) return true
  dir.set(x - car.position.x, y - car.position.y - 0.9, z - car.position.z)
  const l = dir.length()
  const h = physics.raycast(car.position.x, car.position.y + 0.9, car.position.z, dir.x / l, dir.y / l, dir.z / l, l, car.id)
  return !h || !!h.vehicleId
}

const here = highwayHere(), road = highwayPoint(), spot = { x: 0, z: 0 }
/** On the ring road the places are known. They lie further ahead, or at 300 km/h there would be a new one every other second. */
function placeOnRing(car: VehicleState, v: number) {
  reach = clamp(v * 2.4, 24, 190)
  onHighway(car.position.x, car.position.z, here); highwayAt(here.s, road)
  const way = car.velocity.x * road.tx + car.velocity.z * road.tz < 0 ? -reach : reach, first = Math.floor(rnd() * POSTS.length)
  let bestScore = -1
  for (let i = 0; i < POSTS.length; i++) {
    const [lat, up] = POSTS[(first + i) % POSTS.length], s = standClear(here.s + way, lat), y = highwayY(s) + up
    highwayPos(s, lat, spot)
    const score = (sees(car, spot.x, y, spot.z) ? 2 : 0) + (up < 4 || !spanned(here.s, s) ? 1 : 0) - i * 0.05
    if (score > bestScore) { bestScore = score; eye.set(spot.x, y, spot.z) }
  }
}

function placeOnStreet(car: VehicleState, v: number) {
  reach = clamp(v * 1.9, 16, 95)
  let px: number, pz: number, tx: number, tz: number, k = 0
  const onTrack = useGame.getState().mode === 'race' ? projectToCircuit(car.position.x, car.position.z) : null
  if (onTrack && onTrack.dist < 14) {
    const p = circuitAt(onTrack.s + reach)
    px = p.x; pz = p.z; tx = p.tx; tz = p.tz; k = p.k
  } else {
    dir.copy(car.velocity); if (v < 2) dir.set(0, 0, 1).applyQuaternion(car.quaternion)
    dir.y = 0; dir.normalize()
    tx = dir.x; tz = dir.z; px = car.position.x + tx * reach; pz = car.position.z + tz * reach
  }
  // Outside of the bend first: the car comes towards the lens.
  const first = k ? (k > 0 ? 1 : -1) : rnd() < 0.5 ? 1 : -1
  let bestScore = -1
  for (let i = 0; i < 8; i++) {
    const side = i % 2 ? -first : first, off = 8 + OFFSETS[(i >> 1) % 4], h = HEIGHTS[Math.floor(rnd() * 4)]
    const x = px + tz * side * off, z = pz - tx * side * off, y = surfaceHeight(x, z) + h
    const clearRoad = roadSDF(x, z) > 0.6 || h > 5
    const score = (sees(car, x, y, z) ? 2 : 0) + (clearRoad ? 1 : 0) - i * 0.05
    if (score > bestScore) { bestScore = score; eye.set(x, y, z) }
  }
}

function place(car: VehicleState) {
  const v = Math.hypot(car.velocity.x, car.velocity.z)
  if (arena.highway) placeOnRing(car, v); else placeOnStreet(car, v)
  age = 0; hidden = 0; active = true
  ax.reset(car.position.x); ay.reset(car.position.y + 0.6); az.reset(car.position.z)
  fov.reset(clamp((2 * Math.atan(3.1 / Math.max(6, eye.distanceTo(car.position))) * 180) / Math.PI, 9, 48))
}

export const resetTrackside = () => { active = false }

export function trackside(out: Pose, car: VehicleState, dt: number) {
  if (!active) place(car)
  age += dt
  hidden = sees(car, eye.x, eye.y, eye.z) ? 0 : hidden + dt
  want.subVectors(car.position, eye)
  const gone = want.length()
  const leaving = want.dot(car.velocity) > 0
  if ((leaving && gone > Math.max(24, reach * 0.75)) || gone > reach * 1.6 + 25 || (hidden > 0.7 && age > 1) || age > 14) place(car)
  const v = car.velocity
  ax.step(car.position.x, 10, dt, v.x); ay.step(car.position.y + 0.6, 10, dt, v.y); az.step(car.position.z, 10, dt, v.z)
  const d = eye.distanceTo(car.position)
  fov.step(clamp((2 * Math.atan(3.1 / Math.max(4, d)) * 180) / Math.PI, 9, 50), 5, dt)
  out.pos.copy(eye); out.fov = fov.x; out.near = 0.2
  aim(out, target.set(ax.x, ay.x, az.x))
}
