/** Things drawn over the resolved picture, after temporal anti-aliasing: rain, splashes, fog banks. They test depth themselves. */
import * as THREE from 'three'

export const overlay = {
  scene: new THREE.Scene(),
  uniforms: { uDepth: { value: null as THREE.Texture | null }, uRes: { value: new THREE.Vector2(1, 1) }, /** near plane, 1 − near/far */ uNF: { value: new THREE.Vector2(0.1, 1) } },
  get active() { return this.scene.children.some((c) => c.visible) },
}
export const OVERLAY_DEPTH_GLSL = /* glsl */ `
uniform sampler2D uDepth; uniform vec2 uRes; uniform vec2 uNF;
/** metres of clear space between this fragment and the scene behind it */
float clearance() { return uNF.x / (1.0 - texture(uDepth, gl_FragCoord.xy / uRes).r * uNF.y) - 1.0 / gl_FragCoord.w; }`
