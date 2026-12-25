import { Vector2, Vector3 } from 'three'
import { registerSystem, clock } from './loop'
import { runtime } from './runtime'
/** Uniform objects to spread into any shader: `Object.assign(shader.uniforms, sharedUniforms)`. Updated once a frame. */
export const sharedUniforms = {
  uTime: { value: 0 }, uWetness: { value: 0 }, uPuddles: { value: 0 }, uRain: { value: 0 }, uNight: { value: 0 }, uFlash: { value: 0 },
  uWind: { value: new Vector2() }, uSunDir: { value: new Vector3(0, 1, 0) },
}
/** Runs in the env phase; the sky also calls it when settings change behind the pause menu. */
export function syncShared() {
  const e = runtime.env, u = sharedUniforms
  u.uTime.value = clock.time; u.uWetness.value = e.wetness; u.uPuddles.value = e.puddles; u.uRain.value = e.rain; u.uNight.value = e.night; u.uFlash.value = e.flash
  u.uWind.value.set(e.windX, e.windZ); u.uSunDir.value.copy(e.sunDir)
}
registerSystem('env', syncShared, 100)
