import { runtime } from '@/core/runtime'
import { physics } from '@/physics/index'

/** Could a person or car at (x, z) be on screen right now? Used to add and remove NPCs where nobody can catch it happening. */
export function onScreen(x: number, z: number, y = 1.2): boolean {
  const c = runtime.camera, dx = x - c.position.x, dy = y - c.position.y, dz = z - c.position.z
  const d = Math.hypot(dx, dy, dz)
  if (d < 14) return true
  if ((dx * c.forward.x + dy * c.forward.y + dz * c.forward.z) / d < 0.52) return false
  const hit = physics.raycast(c.position.x, c.position.y, c.position.z, dx / d, dy / d, dz / d, d - 1)
  return hit === null || hit.vehicleId !== undefined
}
