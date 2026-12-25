/** Where a camera may stand beside the ring road. Pure maths, so the tests can walk it round the whole ring. */
import { GANTRIES, OVERPASSES, deltaH, wrapH } from '@/world/highway/layout'

/**
 * Metres right of the median and above the road: behind the near barrier, low and high enough to see over it; up where the signs
 * hang; behind the far barrier, above the roofs of the oncoming traffic.
 */
export const POSTS: readonly (readonly [lat: number, up: number])[] = [[17.2, 2.3], [17.2, 3.6], [13.8, 6.9], [-17.2, 5.4]]
const AIR = 3, GANTRY = 4

/** The nearest place to s that is clear of bridges, their piers and the sign gantries. */
export function standClear(s: number, lat: number): number {
  for (const o of OVERPASSES) {
    const d = deltaH(o.s, s), room = o.hw / Math.cos(o.skew) + Math.abs(Math.tan(o.skew) * lat) + AIR
    if (Math.abs(d) < room) return wrapH(o.s + (d < 0 ? -room : room))
  }
  for (const g of GANTRIES) { const d = deltaH(g.s, s); if (Math.abs(d) < GANTRY) return wrapH(g.s + (d < 0 ? -GANTRY : GANTRY)) }
  return wrapH(s)
}
const between = (s: number, a: number, way: number) => { const d = deltaH(a, s); return way > 0 ? d > 0 && d < way : d < 0 && d > way }
/** Does anything span the road between a and b? A camera above the traffic would look straight into it. */
export function spanned(a: number, b: number): boolean {
  const way = deltaH(a, b)
  return OVERPASSES.some((o) => between(o.s, a, way)) || GANTRIES.some((g) => between(g.s, a, way))
}
