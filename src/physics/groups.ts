/** Rapier interaction groups: membership in the high 16 bits, filter in the low 16. */
export const GROUND = 1, STATIC = 2, VEHICLE = 4, PROP = 8
const g = (member: number, filter: number) => ((member << 16) | filter) >>> 0
export const MEMBER = {
  ground: g(GROUND, VEHICLE | PROP),
  static: g(STATIC, VEHICLE | PROP),
  vehicle: g(VEHICLE, GROUND | STATIC | VEHICLE | PROP),
  prop: g(PROP, GROUND | STATIC | VEHICLE | PROP),
  /** rays: anything solid that does not fall over when touched */
  ray: g(0xffff, GROUND | STATIC | VEHICLE),
}
