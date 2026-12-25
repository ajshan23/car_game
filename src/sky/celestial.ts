/** Where the sun, the moon and the stars are. Late April at 37° north; +X east, +Z south. */
import type { Matrix4, Vector3 } from 'three'

const RAD = Math.PI / 180
const LAT = 37 * RAD
const SUN_DECL = 12 * RAD
const MOON_DECL = 6 * RAD
const SOLAR_NOON = 12.5
/** How far the moon trails the sun. 207° is a waning gibbous that stands 28° up in the east at 22:30, over the start straight. */
const MOON_LAG = 207 * RAD

const hourAngle = (h: number) => (h - SOLAR_NOON) * 15 * RAD
function fromEquatorial(out: Vector3, ha: number, decl: number) {
  const cd = Math.cos(decl), sd = Math.sin(decl), cl = Math.cos(LAT), sl = Math.sin(LAT), ch = Math.cos(ha)
  return out.set(-cd * Math.sin(ha), sd * sl + cd * cl * ch, -(sd * cl - cd * sl * ch)).normalize()
}
export const sunDirection = (h: number, out: Vector3) => fromEquatorial(out, hourAngle(h), SUN_DECL)
export const moonDirection = (h: number, out: Vector3) => fromEquatorial(out, hourAngle(h) - MOON_LAG, MOON_DECL)
/** Rotates a world direction into the star catalogue's frame, turning about the celestial pole. */
export function starRotation(h: number, out: Matrix4) {
  const a = hourAngle(h), c = Math.cos(a), s = Math.sin(a), t = 1 - c
  const y = Math.sin(LAT), z = -Math.cos(LAT)
  return out.set(c, -s * z, s * y, 0, s * z, t * y * y + c, t * y * z, 0, -s * y, t * y * z, t * z * z + c, 0, 0, 0, 0, 1)
}
