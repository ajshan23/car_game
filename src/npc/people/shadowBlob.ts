/** Soft contact shadow for standing spectators, stretched away from the sun. Far cheaper than casting 2,000 real ones. */
import * as THREE from 'three'
import { sharedUniforms } from '@/core/shared'

export function blobMaterial(uCrowd: THREE.IUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { uCrowd, uSunDir: sharedUniforms.uSunDir, uNight: sharedUniforms.uNight, uWetness: sharedUniforms.uWetness },
    vertexShader: /* glsl */ `
uniform highp sampler2D uCrowd; uniform vec3 uSunDir; attribute float aId; varying vec2 vUv2; varying float vFade; varying float vLen;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  int i = int(aId + 0.5) * 3; vec4 a = texelFetch(uCrowd, ivec2(i % 768, i / 768), 0);
  vec2 sun = length(uSunDir.xz) > 0.01 ? normalize(uSunDir.xz) : vec2(1.0, 0.0);
  float len = clamp(1.6 * length(uSunDir.xz) / max(uSunDir.y, 0.15), 0.0, 2.6);
  vec2 away = -sun, side = vec2(-sun.y, sun.x), p = position.xz; // x -1..1 across, z 0..1 along
  float along = mix(-0.34, len + 0.3, p.y);
  vec3 at = a.xyz + vec3(away.x * along + side.x * p.x * 0.4, 0.015, away.y * along + side.y * p.x * 0.4);
  vUv2 = vec2(p.x, along); vLen = len; vFade = uSunDir.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */ `
uniform float uNight, uWetness; varying vec2 vUv2; varying float vFade; varying float vLen;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float feet = exp(-dot(vec2(vUv2.x * 0.4, vUv2.y), vec2(vUv2.x * 0.4, vUv2.y)) * 22.0) * 0.5;
  float w = mix(0.62, 0.42, smoothstep(0.0, max(vLen, 0.1), vUv2.y));
  float body = (1.0 - smoothstep(w * 0.45, w, abs(vUv2.x))) * smoothstep(-0.3, 0.0, vUv2.y) * (1.0 - smoothstep(vLen * 0.8, vLen + 0.25, vUv2.y)) * 0.5 * smoothstep(0.02, 0.2, vFade) * (1.0 - uNight);
  gl_FragColor = vec4(0.012, 0.016, 0.026, max(feet, body) * (1.0 - 0.4 * uWetness));
}`,
  })
}
export const blobGeometry = () => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 0, 1, -1, 0, 1], 3)); g.setIndex([0, 2, 1, 0, 3, 2])
  return g
}
