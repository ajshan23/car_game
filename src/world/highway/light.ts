/** Light of the lamps on the median, worked out from the place on the road. src/sky/lighting.ts sets its strength, everything along the highway reads it. */
import { Vector4 } from 'three'
import { LAMP_ARM, LAMP_HEIGHT, LAMP_STEP } from './layout'

/** rgb: light arriving on the road under a lamp, 0 by day and in the city. w: running lamp number at the foot of the camera, whole at every lamp. */
export const wayLamp = { value: new Vector4() }

/** How far a lamp reaches along the ground. */
export const LAMP_REACH = 44
const f = (v: number) => v.toFixed(3)
/** `phase` is the running lamp number of the place, `lat` its distance from the median. */
export const WAY_POOL = /* glsl */ `
uniform vec4 uWayLamp;
float wayFall(float d2) {
  float q = ${f(LAMP_HEIGHT ** 2)} / (${f(LAMP_HEIGHT ** 2)} + d2), r = min(d2 / ${f(LAMP_REACH ** 2)}, 1.);
  return q * sqrt(q) * (1. - r * r);
}
float wayPool(float phase, float lat) {
  float f = phase - floor(phase + .5), a = (abs(lat) - ${f(LAMP_ARM)}), b = (abs(lat) + ${f(LAMP_ARM)});
  float d0 = f * ${f(LAMP_STEP)}, d1 = (1. - abs(f)) * ${f(LAMP_STEP)};
  a *= a; b *= b; d0 *= d0; d1 *= d1;
  // two heads on this post and two on the next one
  return .6 * (wayFall(d0 + a) + wayFall(d0 + b) + wayFall(d1 + a) + wayFall(d1 + b));
}
`
