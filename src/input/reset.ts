import { events } from '@/core/events'
import { runtime } from '@/core/runtime'
import { useGame } from '@/core/store'
import { physics } from '@/physics/index'
import { LANES, highwayHere, highwayPos, highwayYaw, onHighway } from '@/world/highway/layout'
import { ROADS, arena, circuitAt, projectToCircuit, roadAt } from '@/world/layout'

/** The race director knows laps and gaps, so it may take over what the reset key does. Return true when handled. */
export const resetHook: { run: (() => boolean) | null } = { run: null }

let last = -10
/** Put the player back on the road where it left it, facing the way it was going. */
export function resetPlayer() {
  const car = runtime.player
  if (!car || resetHook.run?.()) return
  const now = performance.now() / 1000
  if (now - last < 1) return
  last = now
  const { x, z } = car.position, q = car.quaternion
  const facing = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y))
  let px = 0, pz = 0, yaw = 0
  if (arena.highway) {
    // the nearest lane of the player's own carriageway, also from the wrong side of the median
    const { s, lat } = onHighway(x, z, highwayHere()), p = highwayPos(s, LANES.reduce<number>((a, b) => (Math.abs(b - lat) < Math.abs(a - lat) ? b : a), LANES[2]), { x: 0, z: 0 })
    px = p.x; pz = p.z; yaw = highwayYaw(s)
  } else if (useGame.getState().mode === 'race') {
    const p = circuitAt(projectToCircuit(x, z).s)
    px = p.x; pz = p.z; yaw = Math.atan2(p.tx, p.tz)
  } else {
    let best = Infinity
    for (const r of ROADS) for (let s = 2; s < r.length; s += 2) {
      const p = roadAt(r, s), d = (p.x - x) ** 2 + (p.z - z) ** 2
      if (d >= best) continue
      best = d
      const along = Math.atan2(p.tx, p.tz), fwd = Math.cos(along - facing) >= 0 ? 1 : -1
      // keep right, like the traffic
      px = p.x - p.tz * fwd * r.hw * 0.45; pz = p.z + p.tx * fwd * r.hw * 0.45; yaw = fwd > 0 ? along : along + Math.PI
    }
  }
  const d = car.damage
  if (d.engine < 0.25 || d.steering < 0.3 || d.gearbox < 0.2 || d.wheelOff.includes(true) || d.blown.includes(true)) physics.repair(car.id)
  physics.teleport(car.id, { x: px, z: pz, yaw }, 0)
  events.emit('vehicle:reset', { vehicleId: car.id })
}
